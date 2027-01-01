import {
  newId,
  sortTitle,
  stableId,
  type CreditKind,
  type FilterRules,
  type ImageKind,
  type ItemType,
  type LibraryKind,
  type Rating,
} from '@sonovavi/core';
import type { Sqlite } from './connection.js';
import type {
  CreditRow,
  ImageRow,
  ItemRow,
  Library,
  ListedItem,
  PersonRow,
  TagKind,
  TagRow,
} from './rows.js';

export type SortKey =
  | 'title'
  | 'added'
  | 'released'
  | 'year'
  | 'score'
  | 'critics'
  | 'runtime'
  | 'played'
  | 'random'
  | 'number'
  | 'light'
  | 'tempo'
  | 'hue'
  | 'playCount'
  | 'position';

/** Wer schaut: bestimmt sichtbare Bibliotheken und Altersgrenze. */
export interface Viewer {
  userId: string;
  maxAge: number | null;
  libraryIds: string[] | null;
  /** Genres und Schlagworte, deren Titel verborgen bleiben. */
  blockedTagIds?: readonly string[];
  /** Titel ohne Altersfreigabe verbergen; mit Altersgrenze immer. */
  hideUnrated?: boolean;
}

/** Ob für diese Person irgendetwas ausgeblendet wird. */
export const isRestricted = (viewer: Viewer): boolean =>
  viewer.maxAge !== null ||
  viewer.libraryIds !== null ||
  Boolean(viewer.blockedTagIds?.length) ||
  Boolean(viewer.hideUnrated);

type Bind = (value: unknown) => string;

/** Freigabe von Folgen und Staffeln erbt von der Serie. */
const ratingOf = (i: string, s: string) =>
  `(CASE WHEN ${i}.type IN ('season', 'episode') AND ${i}.rating_age IS NULL THEN ${s}.rating_age ELSE ${i}.rating_age END)`;

/**
 * Sperren nach Schlagwort und fehlender Freigabe. Extras und Folgen erben vom
 * Film oder der Serie dahinter.
 */
function blockRules(viewer: Viewer, bind: Bind, i: string, s: string) {
  const rules: string[] = [];
  if (viewer.hideUnrated && viewer.maxAge === null) {
    rules.push(`(CASE WHEN ${i}.type = 'extra'
      THEN (SELECT COALESCE(hp.rating_age, hs.rating_age) FROM items hp
        LEFT JOIN items hs ON hs.id = hp.series_id WHERE hp.id = ${i}.parent_id)
      ELSE ${ratingOf(i, s)} END) IS NOT NULL`);
  }
  if (viewer.blockedTagIds?.length) {
    rules.push(`NOT EXISTS (SELECT 1 FROM item_tags bt
      WHERE bt.item_id IN (${i}.id, ${i}.series_id, ${i}.parent_id,
          (SELECT bp.series_id FROM items bp WHERE bp.id = ${i}.parent_id))
        AND bt.tag_id IN (SELECT value FROM json_each(${bind(JSON.stringify(viewer.blockedTagIds))})))`);
  }
  return rules;
}

/**
 * Was diese Person an einem einzelnen Titel sehen darf (ohne Bibliothek).
 * Ohne Freigabe bleibt er für Konten mit Altersgrenze unsichtbar.
 */
export function ratingRules(
  viewer: Viewer,
  bind: Bind,
  i = 'i',
  s = 's',
): string[] {
  return [
    ...(viewer.maxAge === null
      ? []
      : [`${ratingOf(i, s)} <= ${bind(viewer.maxAge)}`]),
    ...blockRules(viewer, bind, i, s),
  ];
}

export interface ItemQuery {
  types?: readonly ItemType[];
  ids?: readonly string[];
  excludeIds?: readonly string[];
  libraryId?: string;
  parentId?: string;
  seriesId?: string;
  seasonNumber?: number;
  collectionId?: string;
  search?: string;
  genreIds?: readonly string[];
  tagIds?: readonly string[];
  personIds?: readonly string[];
  years?: readonly number[];
  yearFrom?: number;
  yearTo?: number;
  ratingLabels?: readonly string[];
  minScore?: number;
  maxRuntimeMs?: number;
  played?: boolean;
  favorite?: boolean;
  resumable?: boolean;
  is4k?: boolean;
  isHdr?: boolean;
  /** Anders als `played`/`resumable`: die drei Stände der Bibliotheksfilter. */
  status?: FilterRules['status'];
  resolution?: FilterRules['resolution'];
  audioLanguage?: string;
  titleFrom?: string;
  titleTo?: string;
  titlePrefix?: string;
  addedAfter?: number;
  matchState?: string;
  sort?: readonly { key: SortKey; desc?: boolean }[];
  limit?: number;
  offset?: number;
  /** Leere Staffeln und Serien ausblenden (Standard: ja). */
  includeEmpty?: boolean;
}

/** Übersetzt gespeicherte Regeln in eine Abfrage. */
export function rulesQuery(rules: FilterRules): ItemQuery {
  return {
    ...(rules.library && { libraryId: rules.library }),
    ...(rules.status && { status: rules.status }),
    ...(rules.favorite !== undefined && { favorite: rules.favorite }),
    ...(rules.genres?.length && { genreIds: rules.genres }),
    ...(rules.studios?.length && { tagIds: rules.studios }),
    ...(rules.person && { personIds: [rules.person] }),
    ...(rules.decade !== undefined && {
      yearFrom: rules.decade,
      yearTo: rules.decade + 9,
    }),
    ...(rules.resolution && { resolution: rules.resolution }),
    ...(rules.hdr !== undefined && { isHdr: rules.hdr }),
    ...(rules.audio && { audioLanguage: rules.audio }),
  };
}

/** Inhalt einer schlauen Sammlung: nie andere Sammlungen. */
const contentQuery = (rules: string): ItemQuery => {
  const parsed = JSON.parse(rules) as FilterRules;
  return {
    ...rulesQuery(parsed),
    types: parsed.type ? [parsed.type] : ['movie', 'series', 'video'],
  };
};

/** Breite oder Höhe, damit Breitwand und 4:3 gleich zählen. */
const UHD = '(f.width >= 3000 OR f.height >= 1700)';
const FHD = '(f.width >= 1800 OR f.height >= 1000)';
const HD = '(f.width >= 1200 OR f.height >= 700)';
const RESOLUTIONS = {
  uhd: UHD,
  fhd: `${FHD} AND NOT ${UHD}`,
  hd: `${HD} AND NOT ${FHD}`,
  sd: `f.width IS NOT NULL AND NOT ${HD}`,
} as const;

/** Bei Serien und Staffeln zählen die Dateien ihrer Folgen. */
const hasFile = (condition: string) => {
  const usable = `f.missing_since IS NULL AND f.trashed_at IS NULL AND (${condition})`;
  return `(CASE WHEN i.type IN ('series', 'season') THEN EXISTS (
      SELECT 1 FROM items e JOIN files f ON f.item_id = e.id
      WHERE e.type = 'episode' AND (e.series_id = i.id OR e.parent_id = i.id) AND ${usable})
    ELSE EXISTS (SELECT 1 FROM files f WHERE f.item_id = i.id AND ${usable}) END)`;
};

const episodeWith = (condition: string) =>
  `EXISTS (SELECT 1 FROM items e LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = @userId
    WHERE e.type = 'episode' AND (e.series_id = i.id OR e.parent_id = i.id) AND ${condition})`;

const LIST_COLUMNS = `i.*, COALESCE(ud.position_ms, 0) AS position_ms,
  COALESCE(ud.played, 0) AS played, COALESCE(ud.play_count, 0) AS play_count,
  ud.last_played_at, COALESCE(ud.favorite, 0) AS favorite, ud.stars,
  s.title AS series_title,
  CASE WHEN i.type = 'series' THEN (SELECT COUNT(*) FROM items e
      LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = @userId
      WHERE e.series_id = i.id AND e.type = 'episode' AND e.season_number > 0
        AND COALESCE(eu.played, 0) = 0)
    WHEN i.type = 'season' THEN (SELECT COUNT(*) FROM items e
      LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = @userId
      WHERE e.parent_id = i.id AND e.type = 'episode' AND COALESCE(eu.played, 0) = 0)
  END AS unplayed_count,
  CASE WHEN i.type = 'series' THEN (SELECT COUNT(*) FROM items c WHERE c.parent_id = i.id AND c.type = 'season')
    WHEN i.type = 'season' THEN (SELECT COUNT(*) FROM items c WHERE c.parent_id = i.id AND c.type = 'episode')
    WHEN i.type = 'collection' THEN (SELECT COUNT(*) FROM collection_items c WHERE c.collection_id = i.id)
  END AS child_count`;

const FROM = `FROM items i
  LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = @userId
  LEFT JOIN items s ON s.id = i.series_id`;

const LIGHT_VALUE = (column: string) =>
  `(SELECT l.${column} FROM files f JOIN light l ON l.file_id = f.id WHERE f.item_id = i.id ORDER BY f.position LIMIT 1)`;

const SORTS: Record<SortKey, string> = {
  title: 'i.sort_title',
  added: `CASE WHEN i.type IN ('series', 'season') THEN COALESCE((SELECT MAX(e.added_at) FROM items e WHERE e.type = 'episode' AND (e.series_id = i.id OR e.parent_id = i.id)), i.added_at) ELSE i.added_at END`,
  released: `COALESCE(i.premiere_date, CAST(i.year AS TEXT) || '-00-00')`,
  year: 'i.year',
  score: 'i.score',
  critics: 'i.critic_score',
  runtime: 'i.runtime_ms',
  played: `COALESCE(ud.last_played_at, (SELECT MAX(eu.last_played_at) FROM items e JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = @userId WHERE e.series_id = i.id))`,
  random: 'RANDOM()',
  number: 'i.season_number, i.number',
  light: LIGHT_VALUE('brightness'),
  tempo: LIGHT_VALUE('tempo'),
  hue: LIGHT_VALUE('hue'),
  playCount: 'COALESCE(ud.play_count, 0)',
  position: 'ci.position',
};

const PATCHABLE = [
  'title',
  'sort_title',
  'original_title',
  'tagline',
  'overview',
  'year',
  'premiere_date',
  'end_date',
  'status',
  'runtime_ms',
  'number',
  'number_end',
  'season_number',
  'rating_label',
  'rating_age',
  'score',
  'critic_score',
  'language',
  'country',
  'awards',
  'facts',
  'homepage',
  'trailer_url',
  'extra_kind',
  'colors',
  'match_state',
  'match_score',
  'locked',
  'sources',
  'refreshed_at',
  'parent_id',
  'series_id',
  'scan_key',
  'added_at',
  'rules',
] as const;
export type ItemPatch = Partial<Pick<ItemRow, (typeof PATCHABLE)[number]>>;

/** Baut aus freier Eingabe eine sichere FTS5-Anfrage mit Wortanfängen. */
export function ftsQuery(input: string): string | undefined {
  const words = input.match(/[\p{L}\p{N}]+/gu);
  if (!words?.length) return undefined;
  return words
    .slice(0, 12)
    .map((word, index, all) =>
      index === all.length - 1 ? `"${word}"*` : `"${word}"`,
    )
    .join(' ');
}

export interface CatalogItem {
  id: string;
  type: ItemType;
  title: string;
  original_title: string | null;
  year: number | null;
  series_id: string | null;
  season_number: number | null;
  number: number | null;
  number_end: number | null;
  duration_ms: number | null;
  ids: Record<string, string>;
}

export function createItemRepo(db: Sqlite) {
  const get = db.prepare<[string], ItemRow>('SELECT * FROM items WHERE id = ?');

  const byScanKey = db.prepare<[string, string, string], ItemRow>(
    'SELECT * FROM items WHERE library_id = ? AND type = ? AND scan_key = ?',
  );

  const smartCollections = db.prepare<[], { id: string; rules: string }>(
    `SELECT id, rules FROM items WHERE type = 'collection' AND rules IS NOT NULL`,
  );
  const rulesOf = db
    .prepare<[string], string | null>('SELECT rules FROM items WHERE id = ?')
    .pluck();

  /** Schlaue Sammlungen, in denen diese Person (dort) etwas findet. */
  function smartVisible(viewer: Viewer, libraryId?: string): string[] {
    return smartCollections.all().flatMap(({ id, rules }) => {
      const content = contentQuery(rules);
      // Liegt die Regel fest auf einer anderen Bibliothek, bleibt nichts übrig.
      if (libraryId && content.libraryId && content.libraryId !== libraryId) {
        return [];
      }
      const { sql, params } = where(
        { ...content, ...(libraryId && { libraryId }) },
        viewer,
      );
      const found = db
        .prepare<[Record<string, unknown>]>(`SELECT 1 ${FROM} ${sql} LIMIT 1`)
        .get(params);
      return found ? [id] : [];
    });
  }

  function where(query: ItemQuery, viewer: Viewer) {
    const clauses: string[] = [];
    const params: Record<string, unknown> = { userId: viewer.userId };
    let counter = 0;
    const bind = (value: unknown) => {
      const name = `p${(counter += 1)}`;
      params[name] = value;
      return `@${name}`;
    };
    const inList = (values: readonly unknown[]) =>
      `(SELECT value FROM json_each(${bind(JSON.stringify(values))}))`;

    /** Sichtbarkeit und gewählte Bibliothek. */
    const access: string[] = [];
    if (viewer.libraryIds) {
      const allowed = inList(viewer.libraryIds);
      access.push(`(i.library_id IN ${allowed} OR (i.library_id IS NULL AND EXISTS (
        SELECT 1 FROM collection_items vc JOIN items vi ON vi.id = vc.item_id
        WHERE vc.collection_id = i.id AND vi.library_id IN ${allowed})))`);
    }
    // Ohne Freigabe bleibt ein Titel für Kinderkonten unsichtbar.
    if (viewer.maxAge !== null) {
      access.push(`${ratingOf('i', 's')} <= ${bind(viewer.maxAge)}`);
    }
    const blocked = blockRules(viewer, bind, 'i', 's');
    if (blocked.length) {
      // Eine Sammlung braucht mindestens einen Titel, der übrig bleibt.
      const member = [
        ...ratingRules(viewer, bind, 'm', 'ms'),
        ...(viewer.libraryIds
          ? [`m.library_id IN ${inList(viewer.libraryIds)}`]
          : []),
      ];
      access.push(`(CASE WHEN i.type = 'collection' THEN i.rules IS NULL AND EXISTS (
        SELECT 1 FROM collection_items rc JOIN items m ON m.id = rc.item_id
        LEFT JOIN items ms ON ms.id = m.series_id
        WHERE rc.collection_id = i.id AND ${member.join(' AND ')})
        ELSE ${blocked.join(' AND ')} END)`);
    }
    if (query.libraryId) {
      const library = bind(query.libraryId);
      access.push(`(i.library_id = ${library} OR EXISTS (
        SELECT 1 FROM collection_items lc JOIN items li ON li.id = lc.item_id
        WHERE lc.collection_id = i.id AND li.library_id = ${library}))`);
    }
    // Schlaue Sammlungen haben selbst weder Freigabe noch Bibliothek.
    const smart =
      access.length &&
      (!query.types?.length || query.types.includes('collection'))
        ? smartVisible(viewer, query.libraryId)
        : [];
    if (smart.length) {
      clauses.push(`((${access.join(' AND ')}) OR i.id IN ${inList(smart)})`);
    } else clauses.push(...access);

    const rules = query.collectionId
      ? rulesOf.get(query.collectionId)
      : undefined;
    const stored = Boolean(query.collectionId) && !rules;
    if (stored) {
      clauses.push(`ci.collection_id = ${bind(query.collectionId)}`);
    }
    /** Alles, was Titel auswählt; auch für die Regeln einer Sammlung. */
    const match = (query: ItemQuery) => {
      if (query !== outer && query.libraryId) {
        clauses.push(`i.library_id = ${bind(query.libraryId)}`);
      }
      if (query.types?.length) clauses.push(`i.type IN ${inList(query.types)}`);
      if (query.ids) clauses.push(`i.id IN ${inList(query.ids)}`);
      if (query.excludeIds?.length) {
        clauses.push(`i.id NOT IN ${inList(query.excludeIds)}`);
      }
      if (query.parentId) clauses.push(`i.parent_id = ${bind(query.parentId)}`);
      if (query.seriesId) clauses.push(`i.series_id = ${bind(query.seriesId)}`);
      if (query.seasonNumber !== undefined) {
        clauses.push(`i.season_number = ${bind(query.seasonNumber)}`);
      }
      if (query.search) {
        const fts = ftsQuery(query.search);
        clauses.push(
          fts
            ? `i.rowid IN (SELECT rowid FROM items_fts WHERE items_fts MATCH ${bind(fts)})`
            : '0',
        );
      }
      if (query.status === 'watched' || query.status === 'unwatched') {
        match({ played: query.status === 'watched', includeEmpty: true });
      } else if (query.status === 'inprogress') {
        clauses.push(`(CASE WHEN i.type IN ('series', 'season')
        THEN ${episodeWith('eu.position_ms > 0')}
          OR (${episodeWith('eu.played = 1')} AND ${episodeWith('COALESCE(eu.played, 0) = 0')})
        ELSE COALESCE(ud.position_ms, 0) > 0 END)`);
      }
      if (query.resolution) {
        clauses.push(hasFile(RESOLUTIONS[query.resolution]));
      }
      if (query.audioLanguage) {
        clauses.push(
          hasFile(
            `f.id IN (SELECT file_id FROM file_audio WHERE language = ${bind(query.audioLanguage)})`,
          ),
        );
      }
      for (const ids of [query.genreIds, query.tagIds]) {
        if (!ids?.length) continue;
        clauses.push(
          `EXISTS (SELECT 1 FROM item_tags t WHERE t.item_id = i.id AND t.tag_id IN ${inList(ids)})`,
        );
      }
      if (query.personIds?.length) {
        clauses.push(
          `EXISTS (SELECT 1 FROM credits c WHERE c.item_id = i.id AND c.person_id IN ${inList(query.personIds)})`,
        );
      }
      if (query.years?.length) clauses.push(`i.year IN ${inList(query.years)}`);
      if (query.yearFrom) clauses.push(`i.year >= ${bind(query.yearFrom)}`);
      if (query.yearTo) clauses.push(`i.year <= ${bind(query.yearTo)}`);
      if (query.ratingLabels?.length) {
        clauses.push(`i.rating_label IN ${inList(query.ratingLabels)}`);
      }
      if (query.minScore) clauses.push(`i.score >= ${bind(query.minScore)}`);
      if (query.maxRuntimeMs) {
        clauses.push(`i.runtime_ms <= ${bind(query.maxRuntimeMs)}`);
      }
      if (query.titleFrom)
        clauses.push(`i.sort_title >= ${bind(query.titleFrom)}`);
      if (query.titleTo) clauses.push(`i.sort_title < ${bind(query.titleTo)}`);
      if (query.titlePrefix) {
        clauses.push(
          `substr(i.sort_title, 1, ${bind(query.titlePrefix.length)}) = ${bind(query.titlePrefix.toLowerCase())}`,
        );
      }
      if (query.addedAfter)
        clauses.push(`i.added_at > ${bind(query.addedAfter)}`);
      if (query.matchState)
        clauses.push(`i.match_state = ${bind(query.matchState)}`);
      if (query.favorite !== undefined) {
        clauses.push(`COALESCE(ud.favorite, 0) = ${query.favorite ? 1 : 0}`);
      }
      if (query.resumable)
        clauses.push('ud.position_ms > 0 AND ud.continue_hidden = 0');
      if (query.played !== undefined) {
        const open = `EXISTS (SELECT 1 FROM items e LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = @userId
        WHERE e.type = 'episode' AND (e.series_id = i.id OR e.parent_id = i.id) AND COALESCE(eu.played, 0) = 0)`;
        clauses.push(
          `(CASE WHEN i.type IN ('series', 'season') THEN NOT ${open} ELSE COALESCE(ud.played, 0) END) = ${query.played ? 1 : 0}`,
        );
      }
      if (query.is4k !== undefined) {
        clauses.push(
          `${query.is4k ? '' : 'NOT '}${hasFile('f.width >= 3000')}`,
        );
      }
      if (query.isHdr !== undefined) {
        clauses.push(
          `${query.isHdr ? '' : 'NOT '}${hasFile("f.dynamic_range <> 'SDR'")}`,
        );
      }
      if (!query.includeEmpty) {
        clauses.push(`(i.type NOT IN ('movie', 'video', 'episode', 'extra') OR EXISTS (
        SELECT 1 FROM files f WHERE f.item_id = i.id AND f.missing_since IS NULL))`);
        clauses.push(`(i.type NOT IN ('series', 'season') OR EXISTS (
        SELECT 1 FROM items e JOIN files f ON f.item_id = e.id
        WHERE e.type = 'episode' AND (e.series_id = i.id OR e.parent_id = i.id) AND f.missing_since IS NULL))`);
      }
    };
    const outer = query;
    match(query);
    if (rules) match(contentQuery(rules));
    return {
      sql: clauses.length ? `WHERE ${clauses.join('\n AND ')}` : '',
      params,
      join: stored ? 'JOIN collection_items ci ON ci.item_id = i.id' : '',
    };
  }

  return {
    get: (id: string) => get.get(id),

    list(query: ItemQuery, viewer: Viewer): ListedItem[] {
      const { sql, params, join } = where(query, viewer);
      const order = (query.sort ?? [{ key: 'title' as const }])
        .filter((entry) => entry.key !== 'position' || join)
        .flatMap((entry) =>
          entry.key === 'number'
            ? SORTS.number
                .split(', ')
                .map((column) => `${column}${entry.desc ? ' DESC' : ''}`)
            : [
                `${SORTS[entry.key]}${entry.desc ? ' DESC NULLS LAST' : ' NULLS LAST'}`,
              ],
        );
      order.push('i.sort_title', 'i.id');
      const rows = db
        .prepare<[Record<string, unknown>], ListedItem>(
          `SELECT ${LIST_COLUMNS} ${FROM} ${join} ${sql}
           ORDER BY ${order.join(', ')} LIMIT @limit OFFSET @offset`,
        )
        .all({
          ...params,
          limit: query.limit ?? -1,
          offset: query.offset ?? 0,
        });
      for (const row of rows) {
        // Auch die Anzahl darf nichts Verborgenes mitzählen.
        if (row.type === 'collection' && (row.rules || isRestricted(viewer))) {
          row.child_count = this.count({ collectionId: row.id }, viewer);
        }
      }
      return rows;
    },

    count(query: ItemQuery, viewer: Viewer): number {
      const { sql, params, join } = where(query, viewer);
      return (
        db
          .prepare<[Record<string, unknown>], number>(
            `SELECT COUNT(*) ${FROM} ${join} ${sql}`,
          )
          .pluck()
          .get(params) ?? 0
      );
    },

    /** Einzelner Eintrag, sofern die Person ihn sehen darf. */
    getListed(id: string, viewer: Viewer): ListedItem | undefined {
      return this.list({ ids: [id], includeEmpty: true, limit: 1 }, viewer)[0];
    },

    /** Reihenfolge der Kennungen bleibt erhalten. */
    getMany(ids: readonly string[], viewer: Viewer): ListedItem[] {
      const found = new Map(
        this.list({ ids }, viewer).map((item) => [item.id, item]),
      );
      return ids.flatMap((id) => found.get(id) ?? []);
    },

    findByScanKey: (
      libraryId: string,
      type: ItemType,
      key: string,
    ): ItemRow | undefined => byScanKey.get(libraryId, type, key),

    create(
      input: Pick<ItemRow, 'type' | 'title'> &
        Partial<Omit<ItemRow, 'id' | 'type' | 'title'>>,
    ): ItemRow {
      const now = Date.now();
      const row = {
        id: newId(),
        library_id: null,
        parent_id: null,
        series_id: null,
        scan_key: null,
        year: null,
        number: null,
        number_end: null,
        season_number: null,
        extra_kind: null,
        premiere_date: null,
        match_state: 'pending',
        ...input,
        sort_title: input.sort_title ?? sortTitle(input.title),
        added_at: input.added_at ?? now,
        updated_at: now,
      };
      db.prepare(
        `INSERT INTO items (id, library_id, type, parent_id, series_id, scan_key, title,
           sort_title, year, number, number_end, season_number, extra_kind, premiere_date,
           match_state, added_at, updated_at)
         VALUES (@id, @library_id, @type, @parent_id, @series_id, @scan_key, @title,
           @sort_title, @year, @number, @number_end, @season_number, @extra_kind,
           @premiere_date, @match_state, @added_at, @updated_at)`,
      ).run(row);
      const { id, ...rest } = row;
      this.patch(id, rest as ItemPatch);
      return get.get(id) as ItemRow;
    },

    patch(id: string, patch: ItemPatch) {
      const keys = PATCHABLE.filter((key) => patch[key] !== undefined);
      if (keys.length === 0) return;
      db.prepare(
        `UPDATE items SET ${keys.map((key) => `${key} = @${key}`).join(', ')}, updated_at = @now WHERE id = @id`,
      ).run({ ...patch, id, now: Date.now() });
    },

    remove: (id: string) =>
      db.prepare('DELETE FROM items WHERE id = ?').run(id).changes > 0,

    children: (parentId: string, type?: ItemType): ItemRow[] =>
      db
        .prepare<[Record<string, unknown>], ItemRow>(
          'SELECT * FROM items WHERE parent_id = @parentId AND (@type IS NULL OR type = @type) ORDER BY number, sort_title',
        )
        .all({ parentId, type: type ?? null }),

    pendingMatches: (limit: number): ItemRow[] =>
      db
        .prepare<[number], ItemRow>(
          `SELECT * FROM items WHERE match_state = 'pending' AND type IN ('movie', 'series', 'video')
           ORDER BY added_at LIMIT ?`,
        )
        .all(limit),

    /** Serien, Staffeln und Sammlungen ohne Inhalt entfernen. */
    pruneEmpty(): number {
      return db.transaction(() => {
        let removed = 0;
        for (const sql of [
          `DELETE FROM items WHERE type IN ('movie', 'video', 'episode', 'extra') AND NOT EXISTS (SELECT 1 FROM files f WHERE f.item_id = items.id)`,
          `DELETE FROM items WHERE type = 'season' AND NOT EXISTS (SELECT 1 FROM items e WHERE e.parent_id = items.id)`,
          `DELETE FROM items WHERE type = 'series' AND NOT EXISTS (SELECT 1 FROM items e WHERE e.series_id = items.id)`,
          `DELETE FROM items WHERE type = 'collection' AND match_state <> 'manual' AND NOT EXISTS (SELECT 1 FROM collection_items c WHERE c.collection_id = items.id)`,
        ]) {
          removed += db.prepare(sql).run().changes;
        }
        db.prepare(
          'DELETE FROM people WHERE NOT EXISTS (SELECT 1 FROM credits c WHERE c.person_id = people.id)',
        ).run();
        db.prepare(
          'DELETE FROM cues WHERE file_id NOT IN (SELECT id FROM files)',
        ).run();
        return removed;
      })();
    },

    /** Alles, dem sich ein fremder Stand zuordnen lässt, samt Kennungen. */
    catalog(): CatalogItem[] {
      const items = db
        .prepare<[], Omit<CatalogItem, 'ids'>>(
          `SELECT i.id, i.type, i.title, i.original_title, i.year, i.series_id,
             i.season_number, i.number, i.number_end,
             (SELECT MAX(f.duration_ms) FROM files f WHERE f.item_id = i.id) AS duration_ms
           FROM items i WHERE i.type IN ('movie', 'video', 'series', 'episode')
           ORDER BY i.added_at, i.id`,
        )
        .all();
      const ids = new Map<string, Record<string, string>>();
      for (const [itemId, provider, value] of db
        .prepare<[], [string, string, string]>(
          'SELECT item_id, provider, value FROM provider_ids',
        )
        .raw()
        .all()) {
        const entry = ids.get(itemId) ?? {};
        entry[provider] = value;
        ids.set(itemId, entry);
      }
      return items.map((item) => ({ ...item, ids: ids.get(item.id) ?? {} }));
    },

    // Kennungen, Wertungen, Schlagworte -----------------------------------
    providerIds(itemId: string): Record<string, string> {
      return Object.fromEntries(
        db
          .prepare<[string], [string, string]>(
            'SELECT provider, value FROM provider_ids WHERE item_id = ?',
          )
          .raw()
          .all(itemId),
      );
    },
    setProviderIds(itemId: string, ids: Record<string, string | undefined>) {
      const insert = db.prepare(
        'INSERT INTO provider_ids VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value',
      );
      for (const [provider, value] of Object.entries(ids)) {
        if (value) insert.run(itemId, provider, value);
      }
    },
    clearProviderIds: (itemId: string) =>
      db.prepare('DELETE FROM provider_ids WHERE item_id = ?').run(itemId),
    findByProviderId: (
      provider: string,
      value: string,
      type: ItemType,
    ): ItemRow | undefined =>
      db
        .prepare<[string, string, string], ItemRow>(
          `SELECT i.* FROM provider_ids p JOIN items i ON i.id = p.item_id
           WHERE p.provider = ? AND p.value = ? AND i.type = ?`,
        )
        .get(provider, value, type),

    ratings: (itemId: string): Rating[] =>
      db
        .prepare<
          [string],
          {
            source: string;
            value: number;
            max: number;
            votes: number | null;
            provider: string | null;
          }
        >(
          'SELECT source, value, max, votes, provider FROM ratings WHERE item_id = ?',
        )
        .all(itemId)
        .map(({ votes, provider, ...rest }) => ({
          ...rest,
          ...(votes !== null && { votes }),
          ...(provider !== null && { provider }),
        })),
    setRatings(itemId: string, ratings: readonly Rating[]) {
      const insert = db.prepare(
        `INSERT INTO ratings (item_id, source, value, max, votes, provider)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET value = excluded.value, max = excluded.max,
           votes = excluded.votes, provider = excluded.provider`,
      );
      for (const rating of ratings) {
        insert.run(
          itemId,
          rating.source,
          rating.value,
          rating.max,
          rating.votes ?? null,
          rating.provider ?? null,
        );
      }
    },
    /** Nach einer Neuzuordnung gehören Wertungen und Fakten zum alten Titel. */
    clearRatingsAndFacts(itemId: string) {
      db.prepare('DELETE FROM ratings WHERE item_id = ?').run(itemId);
      db.prepare('UPDATE items SET facts = NULL WHERE id = ?').run(itemId);
    },

    setTags(itemId: string, kind: TagKind, names: readonly string[]) {
      db.transaction(() => {
        db.prepare(
          'DELETE FROM item_tags WHERE item_id = ? AND tag_id IN (SELECT id FROM tags WHERE kind = ?)',
        ).run(itemId, kind);
        [...new Set(names.map((name) => name.trim()).filter(Boolean))].forEach(
          (name, index) => {
            const id = stableId(kind, name.toLowerCase());
            db.prepare(
              'INSERT INTO tags VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
            ).run(id, kind, name);
            db.prepare(
              'INSERT INTO item_tags VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
            ).run(itemId, id, index);
          },
        );
      })();
    },
    tagsOf: (itemId: string): TagRow[] =>
      db
        .prepare<[string], TagRow>(
          `SELECT t.* FROM item_tags it JOIN tags t ON t.id = it.tag_id
           WHERE it.item_id = ? ORDER BY it.position`,
        )
        .all(itemId),
    tagsFor(itemIds: readonly string[]): Map<string, TagRow[]> {
      const map = new Map<string, TagRow[]>();
      const rows = db
        .prepare<[string], TagRow & { item_id: string }>(
          `SELECT t.*, it.item_id FROM item_tags it JOIN tags t ON t.id = it.tag_id
           WHERE it.item_id IN (SELECT value FROM json_each(?)) ORDER BY it.position`,
        )
        .all(JSON.stringify(itemIds));
      for (const { item_id, ...tag } of rows) {
        const list = map.get(item_id);
        if (list) list.push(tag);
        else map.set(item_id, [tag]);
      }
      return map;
    },
    /** Verwandte Filme und Serien, gewichtet nach Menschen und Schlagworten. */
    similarIds: (itemId: string, limit: number): string[] =>
      db
        .prepare<[{ itemId: string; limit: number }], string>(
          `SELECT m.id FROM (
             SELECT b.item_id AS id,
               CASE t.kind WHEN 'keyword' THEN 1.5 WHEN 'genre' THEN 1.0 ELSE 0.3 END AS weight
             FROM item_tags a JOIN item_tags b ON b.tag_id = a.tag_id
             JOIN tags t ON t.id = a.tag_id WHERE a.item_id = @itemId
             UNION ALL
             SELECT b.item_id,
               CASE a.kind WHEN 'director' THEN 3.0 WHEN 'creator' THEN 3.0 ELSE 1.2 END
             FROM credits a JOIN credits b ON b.person_id = a.person_id AND b.kind = a.kind
             WHERE a.item_id = @itemId AND a.position < 20
           ) m JOIN items i ON i.id = m.id AND i.type IN ('movie', 'series') AND i.id <> @itemId
           GROUP BY m.id ORDER BY SUM(m.weight) DESC, i.score DESC LIMIT @limit`,
        )
        .pluck()
        .all({ itemId, limit }),
    getTag: (id: string) =>
      db.prepare<[string], TagRow>('SELECT * FROM tags WHERE id = ?').get(id),
    findTagByName: (kind: TagKind, name: string) =>
      db
        .prepare<[string, string], TagRow>(
          'SELECT * FROM tags WHERE kind = ? AND name = ? COLLATE NOCASE',
        )
        .get(kind, name),
    listTags(
      kinds: readonly TagKind[],
      viewer: Viewer,
      libraryId?: string,
      types: readonly ItemType[] = ['movie', 'series', 'video'],
    ): (TagRow & { count: number })[] {
      const scope = where(
        {
          types,
          ...(libraryId && { libraryId }),
        },
        viewer,
      );
      return db
        .prepare<[Record<string, unknown>], TagRow & { count: number }>(
          `SELECT t.*, COUNT(*) AS count FROM tags t
           JOIN item_tags it ON it.tag_id = t.id
           JOIN (SELECT i.id ${FROM} ${scope.sql}) v ON v.id = it.item_id
           WHERE t.kind IN (SELECT value FROM json_each(@kinds))
           GROUP BY t.id ORDER BY count DESC, t.name`,
        )
        .all({ ...scope.params, kinds: JSON.stringify(kinds) });
    },
    listYears(
      viewer: Viewer,
      libraryId?: string,
      types: readonly ItemType[] = ['movie', 'series', 'video'],
    ): number[] {
      const scope = where(
        {
          types,
          ...(libraryId && { libraryId }),
        },
        viewer,
      );
      return db
        .prepare<[Record<string, unknown>], number>(
          `SELECT DISTINCT i.year ${FROM} ${scope.sql} AND i.year IS NOT NULL ORDER BY i.year DESC`,
        )
        .pluck()
        .all(scope.params);
    },
    listAudioLanguages(
      viewer: Viewer,
      libraryId?: string,
      types: readonly ItemType[] = ['movie', 'series', 'video'],
    ): string[] {
      const scope = where({ types, ...(libraryId && { libraryId }) }, viewer);
      return db
        .prepare<[Record<string, unknown>], string>(
          `SELECT DISTINCT a.language FROM file_audio a
           JOIN files f ON f.id = a.file_id JOIN items x ON x.id = f.item_id
           WHERE COALESCE(x.series_id, x.id) IN (SELECT i.id ${FROM} ${scope.sql})
           ORDER BY a.language`,
        )
        .pluck()
        .all(scope.params);
    },
    listRatingLabels: (): string[] =>
      db
        .prepare<[], string>(
          'SELECT DISTINCT rating_label FROM items WHERE rating_label IS NOT NULL ORDER BY rating_age, rating_label',
        )
        .pluck()
        .all(),

    // Menschen ------------------------------------------------------------
    setCredits(
      itemId: string,
      credits: readonly {
        name: string;
        kind: CreditKind;
        role?: string;
        imageUrl?: string;
        tmdbId?: string;
      }[],
    ) {
      db.transaction(() => {
        db.prepare('DELETE FROM credits WHERE item_id = ?').run(itemId);
        credits.forEach((credit, index) => {
          const name = credit.name.trim();
          if (!name) return;
          const id = stableId('person', name.toLowerCase());
          db.prepare(
            `INSERT INTO people (id, name, image_url, tmdb_id) VALUES (?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               image_url = COALESCE(excluded.image_url, image_url),
               tmdb_id = COALESCE(excluded.tmdb_id, tmdb_id)`,
          ).run(id, name, credit.imageUrl ?? null, credit.tmdbId ?? null);
          db.prepare(
            'INSERT INTO credits VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
          ).run(itemId, id, credit.kind, credit.role ?? '', index);
        });
      })();
    },
    creditsOf: (itemId: string): CreditRow[] =>
      db
        .prepare<[string], CreditRow>(
          `SELECT c.person_id, p.name, c.kind, c.role, c.position, p.image_url, p.image_path
           FROM credits c JOIN people p ON p.id = c.person_id
           WHERE c.item_id = ? ORDER BY c.position`,
        )
        .all(itemId),
    creditsOfPerson: (
      personId: string,
    ): { item_id: string; kind: CreditKind; role: string }[] =>
      db
        .prepare<[string], { item_id: string; kind: CreditKind; role: string }>(
          'SELECT item_id, kind, role FROM credits WHERE person_id = ? ORDER BY position',
        )
        .all(personId),
    getPerson: (id: string) =>
      db
        .prepare<[string], PersonRow>('SELECT * FROM people WHERE id = ?')
        .get(id),
    findPersonByName: (name: string) =>
      db
        .prepare<[string], PersonRow>(
          'SELECT * FROM people WHERE name = ? COLLATE NOCASE',
        )
        .get(name),
    patchPerson(id: string, patch: Partial<Omit<PersonRow, 'id'>>) {
      const keys = Object.keys(patch);
      if (!keys.length) return;
      db.prepare(
        `UPDATE people SET ${keys.map((key) => `${key} = @${key}`).join(', ')} WHERE id = @id`,
      ).run({ ...patch, id });
    },
    searchPeople: (
      search: string,
      limit: number,
      offset = 0,
    ): (PersonRow & { count: number })[] =>
      db
        .prepare<[string, number, number], PersonRow & { count: number }>(
          `SELECT p.*, COUNT(DISTINCT c.item_id) AS count FROM people p
           JOIN credits c ON c.person_id = p.id
           WHERE p.name LIKE '%' || ? || '%' GROUP BY p.id
           ORDER BY count DESC, p.name LIMIT ? OFFSET ?`,
        )
        .all(search.replace(/[%_]/g, ''), limit, offset),

    /** Kanten für „Verbindungen“: alle Besetzungen als Paare. */
    creditEdges: (): {
      item_id: string;
      person_id: string;
      position: number;
    }[] =>
      db
        .prepare<[], { item_id: string; person_id: string; position: number }>(
          `SELECT c.item_id, c.person_id, MIN(c.position) AS position FROM credits c
           JOIN items i ON i.id = c.item_id AND i.type IN ('movie', 'series')
           GROUP BY c.item_id, c.person_id ORDER BY position`,
        )
        .all(),

    // Bilder --------------------------------------------------------------
    images: (itemId: string): ImageRow[] =>
      db
        .prepare<[string], ImageRow>(
          'SELECT * FROM images WHERE item_id = ? ORDER BY kind, position',
        )
        .all(itemId),
    imagesFor(itemIds: readonly string[]): Map<string, ImageRow[]> {
      const map = new Map<string, ImageRow[]>();
      const rows = db
        .prepare<[string], ImageRow>(
          `SELECT * FROM images WHERE item_id IN (SELECT value FROM json_each(?))
           ORDER BY kind, position`,
        )
        .all(JSON.stringify(itemIds));
      for (const row of rows) {
        const list = map.get(row.item_id);
        if (list) list.push(row);
        else map.set(row.item_id, [row]);
      }
      return map;
    },
    image: (itemId: string, kind: ImageKind, position = 0) =>
      db
        .prepare<[string, string, number], ImageRow>(
          'SELECT * FROM images WHERE item_id = ? AND kind = ? AND position = ?',
        )
        .get(itemId, kind, position),
    setImage(row: Omit<ImageRow, 'id'>) {
      db.prepare(
        `INSERT INTO images VALUES (@id, @item_id, @kind, @position, @source, @path, @width, @height, @blurhash, @tag)
         ON CONFLICT(item_id, kind, position) DO UPDATE SET source = excluded.source, path = excluded.path,
           width = excluded.width, height = excluded.height, blurhash = excluded.blurhash, tag = excluded.tag`,
      ).run({ ...row, id: newId() });
      db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(
        Date.now(),
        row.item_id,
      );
    },
    removeImage: (itemId: string, kind: ImageKind, position?: number) =>
      db
        .prepare(
          'DELETE FROM images WHERE item_id = @itemId AND kind = @kind AND (@position IS NULL OR position = @position)',
        )
        .run({ itemId, kind, position: position ?? null }),

    // Sammlungen ----------------------------------------------------------
    addToCollection(collectionId: string, itemIds: readonly string[]) {
      const next =
        db
          .prepare<[string], number>(
            'SELECT COALESCE(MAX(position), -1) + 1 FROM collection_items WHERE collection_id = ?',
          )
          .pluck()
          .get(collectionId) ?? 0;
      const insert = db.prepare(
        'INSERT INTO collection_items VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      );
      itemIds.forEach((id, index) =>
        insert.run(collectionId, id, next + index),
      );
    },
    removeFromCollection(collectionId: string, itemIds: readonly string[]) {
      const drop = db.prepare(
        'DELETE FROM collection_items WHERE collection_id = ? AND item_id = ?',
      );
      for (const id of itemIds) drop.run(collectionId, id);
    },
    collectionsOf: (itemId: string): string[] =>
      db
        .prepare<[string], string>(
          'SELECT collection_id FROM collection_items WHERE item_id = ?',
        )
        .pluck()
        .all(itemId),
  };
}

interface LibraryRow {
  id: string;
  name: string;
  kind: LibraryKind;
  paths: string;
  position: number;
  metadata_language: string | null;
  created_at: number;
  scanned_at: number | null;
}

export function createLibraryRepo(db: Sqlite) {
  const map = (row: LibraryRow): Library => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    paths: JSON.parse(row.paths) as string[],
    position: row.position,
    metadataLanguage: row.metadata_language,
    createdAt: row.created_at,
    scannedAt: row.scanned_at,
  });
  const get = (id: string): Library | undefined => {
    const row = db
      .prepare<[string], LibraryRow>('SELECT * FROM libraries WHERE id = ?')
      .get(id);
    return row && map(row);
  };
  return {
    get,
    list: (): Library[] =>
      db
        .prepare<[], LibraryRow>(
          'SELECT * FROM libraries ORDER BY position, created_at',
        )
        .all()
        .map(map),
    create(input: {
      name: string;
      kind: LibraryKind;
      paths: string[];
      metadataLanguage?: string | null;
    }): Library {
      const id = newId();
      db.prepare(
        `INSERT INTO libraries (id, name, kind, paths, metadata_language, position, created_at)
         VALUES (?, ?, ?, ?, ?, (SELECT COUNT(*) FROM libraries), ?)`,
      ).run(
        id,
        input.name,
        input.kind,
        JSON.stringify(input.paths),
        input.metadataLanguage ?? null,
        Date.now(),
      );
      return get(id) as Library;
    },
    update(
      id: string,
      patch: {
        name?: string;
        paths?: string[];
        metadataLanguage?: string | null;
      },
    ) {
      db.prepare(
        `UPDATE libraries SET name = COALESCE(?, name), paths = COALESCE(?, paths),
           metadata_language = CASE WHEN ? THEN ? ELSE metadata_language END
         WHERE id = ?`,
      ).run(
        patch.name ?? null,
        patch.paths ? JSON.stringify(patch.paths) : null,
        patch.metadataLanguage === undefined ? 0 : 1,
        patch.metadataLanguage ?? null,
        id,
      );
    },
    markScanned: (id: string) =>
      db
        .prepare('UPDATE libraries SET scanned_at = ? WHERE id = ?')
        .run(Date.now(), id),
    remove: (id: string) =>
      db.prepare('DELETE FROM libraries WHERE id = ?').run(id).changes > 0,
  };
}
