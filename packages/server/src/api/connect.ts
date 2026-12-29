/** „Verbindungen“: kürzester Weg über gemeinsame Besetzungen. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError, type ConnectionPath } from '@sonovavi/core';
import type { Viewer } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { cardsById } from './cards.js';
import { idSchema, parse, personVisible } from './http.js';

const MAX_STEPS = 8;
const CACHE_MS = 5 * 60_000;

type Graph = Map<string, string[]>;

/** Knoten heißen „i…“ für Titel und „p…“ für Menschen. */
function createGraphCache(ctx: AppContext) {
  let cached: { graph: Graph; at: number } | undefined;
  ctx.events.on((event) => {
    if (event.type === 'library') cached = undefined;
  });
  return (): Graph => {
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.graph;
    const graph: Graph = new Map();
    const link = (from: string, to: string) => {
      const list = graph.get(from);
      if (list) list.push(to);
      else graph.set(from, [to]);
    };
    for (const edge of ctx.store.items.creditEdges()) {
      link(`i${edge.item_id}`, `p${edge.person_id}`);
      link(`p${edge.person_id}`, `i${edge.item_id}`);
    }
    cached = { graph, at: Date.now() };
    return graph;
  };
}

function shortestPath(
  graph: Graph,
  from: string,
  to: string,
  allowed: (node: string) => boolean,
): string[] | undefined {
  const parent = new Map<string, string>([[from, '']]);
  let frontier = [from];
  for (let step = 0; step <= MAX_STEPS && frontier.length; step += 1) {
    if (parent.has(to)) {
      const path = [to];
      let node = parent.get(to);
      while (node) {
        path.unshift(node);
        node = parent.get(node);
      }
      return path;
    }
    const next: string[] = [];
    for (const node of frontier) {
      for (const neighbour of graph.get(node) ?? []) {
        if (parent.has(neighbour) || !allowed(neighbour)) continue;
        parent.set(neighbour, node);
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return undefined;
}

export function connectRoutes(app: FastifyInstance, ctx: AppContext): void {
  const graphOf = createGraphCache(ctx);

  const nodeOf = (id: string, viewer: Viewer): string => {
    if (ctx.store.items.getPerson(id)) {
      if (!personVisible(ctx, id, viewer)) throw new NotFoundError();
      return `p${id}`;
    }
    const item = ctx.store.items.getListed(id, viewer);
    if (!item) throw new NotFoundError();
    return `i${item.series_id ?? item.id}`;
  };

  app.get('/api/connect', (request): ConnectionPath => {
    const { viewer } = ctx.auth.requireUser(request);
    const input = parse(
      z.object({ from: idSchema, to: idSchema }),
      request.query,
    );
    const visible = new Set(
      ctx.store.items
        .list({ types: ['movie', 'series'] }, viewer)
        .map((item) => `i${item.id}`),
    );
    const path = shortestPath(
      graphOf(),
      nodeOf(input.from, viewer),
      nodeOf(input.to, viewer),
      (node) => node.startsWith('p') || visible.has(node),
    );
    if (!path)
      throw new NotFoundError('Zwischen den beiden gibt es keinen Weg.');
    const cards = new Map(
      cardsById(
        ctx,
        path.filter((n) => n.startsWith('i')).map((n) => n.slice(1)),
        viewer,
      ).map((card) => [card.id, card]),
    );
    return {
      steps: path.map((node) => {
        const id = node.slice(1);
        if (node.startsWith('i')) {
          const item = cards.get(id);
          if (!item) throw new NotFoundError();
          return { kind: 'item', item };
        }
        const person = ctx.store.items.getPerson(id);
        if (!person) throw new NotFoundError();
        return {
          kind: 'person',
          id,
          name: person.name,
          ...((person.image_url ?? person.image_path) && {
            image: `/api/people/${id}/image`,
          }),
        };
      }),
    };
  });
}
