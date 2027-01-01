/**
 * Webhooks: je Ziel eine Warteschlange, damit die Reihenfolge stimmt und ein
 * lahmes Ziel die anderen nicht aufhält. Ziele im Heimnetz sind ausdrücklich
 * erlaubt; von der Antwort wird nur der Status gelesen.
 */
import { createHmac } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { newId, type WebhookEvent, type WebhookResult } from '@sonovavi/core';
import type { Store, WebhookRow } from '@sonovavi/db';
import type { WebhookService } from '../context.js';

const TIMEOUT_MS = 5000;
const RETRY_MS = [2000, 15_000];
/** Mehr wartet je Ziel nicht; das Älteste fällt weg. */
const MAX_WAITING = 50;

export const signature = (secret: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

export interface WebhookOptions {
  timeoutMs?: number;
  /** Pausen vor den weiteren Versuchen. */
  retryMs?: readonly number[];
}

interface Message {
  event: WebhookEvent | 'test';
  body: string;
}

interface Attempt extends WebhookResult {
  /** Ein weiterer Versuch könnte helfen. */
  retry: boolean;
}

export function createWebhooks(
  deps: {
    store: Store;
    log: FastifyBaseLogger;
    server: { id: string; name: string };
  },
  options: WebhookOptions = {},
): WebhookService {
  const { store, log, server } = deps;
  const { timeoutMs = TIMEOUT_MS, retryMs = RETRY_MS } = options;
  const abort = new AbortController();
  const waiting = new Map<string, Message[]>();
  const workers = new Map<string, Promise<void>>();

  const message = (
    event: Message['event'],
    data: Record<string, unknown>,
  ): Message => ({
    event,
    body: JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      server,
      ...data,
    }),
  });

  async function send(
    hook: WebhookRow,
    { event, body }: Message,
    delivery: string,
  ): Promise<Attempt> {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(hook.url, {
        method: 'POST',
        // Eine Weiterleitung führte woandershin, als eingetragen ist.
        redirect: 'manual',
        signal: AbortSignal.any([abort.signal, timeout]),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Sonovavi',
          'x-sonovavi-event': event,
          'x-sonovavi-delivery': delivery,
          ...(hook.secret && {
            'x-sonovavi-signature': signature(hook.secret, body),
          }),
        },
        body,
      });
      await response.body?.cancel().catch(() => undefined);
      const { status } = response;
      return {
        ok: response.ok,
        message: `HTTP ${String(status)}`,
        retry: status >= 500 || status === 429 || status === 408,
      };
    } catch {
      return {
        ok: false,
        message: timeout.aborted ? 'Zeitüberschreitung' : 'Nicht erreichbar',
        retry: true,
      };
    }
  }

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        abort.signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref();
      abort.signal.addEventListener('abort', done);
    });

  async function deliver(id: string, next: Message): Promise<void> {
    const delivery = newId();
    for (let attempt = 0; ; attempt += 1) {
      // Vor jedem Versuch neu lesen: Gelöschtes bekommt nichts mehr.
      const hook = store.webhooks.get(id);
      if (!hook?.enabled) return;
      const result = await send(hook, next, delivery);
      if (abort.signal.aborted) return;
      const delay = retryMs[attempt];
      if (result.ok || !result.retry || delay === undefined) {
        store.webhooks.record(id, result.ok, result.message);
        if (!result.ok) {
          // Ohne Adresse: Darin steckt oft ein Zugangsschlüssel.
          log.warn(
            { webhook: hook.name, event: next.event },
            `Webhook nicht zugestellt: ${result.message}`,
          );
        }
        return;
      }
      await pause(delay);
      if (abort.signal.aborted) return;
    }
  }

  async function drain(id: string): Promise<void> {
    const queue = waiting.get(id) ?? [];
    // Erst im nächsten Takt: Der Aufrufer soll nichts davon merken.
    await Promise.resolve();
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (abort.signal.aborted) break;
      await deliver(id, next);
    }
    waiting.delete(id);
    workers.delete(id);
  }

  return {
    emit(event, data) {
      if (abort.signal.aborted) return;
      try {
        const targets = store.webhooks
          .list()
          .filter((hook) => hook.enabled && hook.events.includes(event));
        if (!targets.length) return;
        const next = message(event, data);
        for (const { id } of targets) {
          const queue = waiting.get(id) ?? [];
          waiting.set(id, queue);
          queue.push(next);
          if (queue.length > MAX_WAITING) queue.shift();
          if (!workers.has(id)) {
            workers.set(
              id,
              drain(id).catch((error: unknown) => {
                workers.delete(id);
                log.warn({ err: error }, 'Webhook nicht zugestellt');
              }),
            );
          }
        }
      } catch (error) {
        log.warn({ err: error }, 'Webhook nicht vorbereitet');
      }
    },
    async test(hook) {
      const { ok, message: text } = await send(
        hook,
        message('test', {}),
        newId(),
      );
      store.webhooks.record(hook.id, ok, text);
      return { ok, message: text };
    },
    async idle() {
      while (workers.size) await Promise.all(workers.values());
    },
    stop() {
      abort.abort();
    },
  };
}
