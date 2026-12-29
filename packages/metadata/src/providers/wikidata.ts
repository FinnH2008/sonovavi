import type { ItemFacts, Money, Rating } from '@sonovavi/core';
import { translateGenre } from '@sonovavi/core';
import { requestJson, withQuery } from '../http.js';
import { rankHits } from '../score.js';
import type {
  FoundCredit,
  LookupInput,
  MetadataProvider,
  ProviderContext,
  SearchHit,
  TitleDetails,
} from '../types.js';
import {
  compact,
  list,
  num,
  obj,
  str,
  strings,
  uniqueBy,
  yearOf,
  type Json,
} from '../util.js';

const API = 'https://www.wikidata.org/w/api.php';

/** Unterklassen kennt die Suche nicht, darum jede gängige Art einzeln. */
const CLASSES = {
  movie: [
    'Q11424', // Film
    'Q202866', // Animationsfilm
    'Q29168811', // abendfüllender Animationsfilm
    'Q20650540', // Anime-Film
    'Q506240', // Fernsehfilm
    'Q24862', // Kurzfilm
    'Q93204', // Dokumentarfilm
  ],
  series: [
    'Q5398426', // Fernsehserie
    'Q581714', // Zeichentrickserie
    'Q117467246', // Animationsserie
    'Q63952888', // Anime-Fernsehserie
    'Q1259759', // Miniserie
  ],
};
const ANIMATED = new Set([
  'Q202866',
  'Q29168811',
  'Q20650540',
  'Q581714',
  'Q117467246',
  'Q63952888',
]);

async function api(
  ctx: ProviderContext,
  params: Record<string, string | number>,
): Promise<Json> {
  const url = withQuery(API, { ...params, format: 'json' });
  return obj(await requestJson(ctx, 'wikidata', url));
}

async function searchIds(
  ctx: ProviderContext,
  query: string,
): Promise<string[]> {
  const body = await api(ctx, {
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: 8,
  });
  return strings(list(obj(body['query'])['search']).map((r) => r['title']));
}

async function entities(
  ctx: ProviderContext,
  ids: string[],
  props: string,
): Promise<Map<string, Json>> {
  const found = new Map<string, Json>();
  // Die Schnittstelle erlaubt höchstens 50 Einträge je Aufruf.
  for (let start = 0; start < ids.length; start += 50) {
    const body = await api(ctx, {
      action: 'wbgetentities',
      ids: ids.slice(start, start + 50).join('|'),
      props,
      languages: [...new Set([ctx.language, 'en'])].join('|'),
      sitefilter: [...new Set([`${ctx.language}wiki`, 'enwiki'])].join('|'),
    });
    for (const [id, entity] of Object.entries(obj(body['entities']))) {
      found.set(id, obj(entity));
    }
  }
  return found;
}

function label(
  entity: Json | undefined,
  language: string,
  field = 'labels',
): string | undefined {
  const values = obj(entity?.[field]);
  return str(obj(values[language] ?? values['en'])['value']);
}

/** Gültige Aussagen, bevorzugte zuerst. */
function claims(entity: Json, property: string): Json[] {
  const rank = (claim: Json) => (claim['rank'] === 'preferred' ? 0 : 1);
  return list(obj(entity['claims'])[property])
    .filter((claim) => claim['rank'] !== 'deprecated')
    .filter((claim) => obj(claim['mainsnak'])['snaktype'] === 'value')
    .sort((a, b) => rank(a) - rank(b));
}

const value = (snak: unknown) => obj(obj(snak)['datavalue'])['value'];
const main = (claim: Json) => value(claim['mainsnak']);
const entityIds = (entity: Json, property: string) =>
  strings(claims(entity, property).map((claim) => obj(main(claim))['id']));
const texts = (entity: Json, property: string) =>
  strings(claims(entity, property).map(main));

function dates(entity: Json, property: string): string[] {
  return claims(entity, property)
    .flatMap((claim) => {
      const time = obj(main(claim));
      const match = /^\+(\d{4}-\d{2}-\d{2})/.exec(str(time['time']) ?? '')?.[1];
      // Genauigkeit 11 ist taggenau, darunter stehen Nullen für Monat und Tag.
      if (!match || (num(time['precision']) ?? 0) < 9) return [];
      return [match.replace(/-00/g, '-01')];
    })
    .sort();
}

const firstDate = (entity: Json, kind: LookupInput['kind']) =>
  dates(entity, kind === 'movie' ? 'P577' : 'P580')[0] ??
  dates(entity, 'P577')[0];

async function search(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<SearchHit[]> {
  // Anführungszeichen, Doppelpunkt und führendes Minus sind Suchbefehle.
  const title = input.title
    .replace(/["\\:]/g, ' ')
    .replace(/(^|\s)-+/g, '$1')
    .trim();
  const filter = CLASSES[input.kind].map((id) => `P31=${id}`).join('|');
  const ids = await searchIds(ctx, `${title} haswbstatement:${filter}`);
  const found = await entities(ctx, ids, 'labels|descriptions|claims');
  return rankHits(
    input,
    ids.flatMap((id) => {
      const entity = found.get(id);
      const name = label(entity, ctx.language);
      if (!entity || !name) return [];
      const originalTitle = str(
        obj(claims(entity, 'P1476').map(main)[0])['text'],
      );
      return [
        compact({
          provider: 'wikidata',
          id,
          title: name,
          originalTitle: originalTitle ?? label(entity, 'en'),
          year: yearOf(firstDate(entity, input.kind)),
          overview: label(entity, ctx.language, 'descriptions'),
        }),
      ];
    }),
  );
}

async function resolveId(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<string | undefined> {
  if (input.ids['wikidata']) return input.ids['wikidata'];
  const properties: [string, string | undefined][] = [
    ['P345', input.ids['imdb']],
    [input.kind === 'movie' ? 'P4947' : 'P4983', input.ids['tmdb']],
  ];
  for (const [property, id] of properties) {
    if (!id || !/^[\w-]+$/.test(id)) continue;
    const found = await searchIds(ctx, `haswbstatement:${property}=${id}`);
    if (found[0]) return found[0];
  }
  return undefined;
}

const COUNTRIES: Record<string, string> = {
  Q30: 'US',
  Q183: 'DE',
  Q145: 'GB',
  Q142: 'FR',
  Q38: 'IT',
  Q29: 'ES',
  Q40: 'AT',
  Q39: 'CH',
  Q17: 'JP',
  Q884: 'KR',
  Q148: 'CN',
  Q668: 'IN',
  Q16: 'CA',
  Q408: 'AU',
  Q35: 'DK',
  Q34: 'SE',
  Q20: 'NO',
  Q55: 'NL',
  Q31: 'BE',
  Q36: 'PL',
};
const LANGUAGES: Record<string, string> = {
  Q1860: 'en',
  Q188: 'de',
  Q150: 'fr',
  Q1321: 'es',
  Q652: 'it',
  Q5287: 'ja',
  Q9176: 'ko',
  Q7850: 'zh',
  Q9035: 'da',
  Q9027: 'sv',
};

/** Nur bekannte Genres; Wikidata führt sonst viele sehr spezielle. */
function genre(name: string): string | undefined {
  const bare = name
    .toLowerCase()
    .replace(/\s+(?:film|television series|series|anime)$/, '')
    .trim();
  const translated = translateGenre(bare);
  return translated === bare ? undefined : translated;
}

/** Rotten Tomatoes als Prozent, Metacritic als Punkte von 100. */
function reviews(entity: Json): Rating[] {
  const found = claims(entity, 'P444').flatMap((claim): Rating[] => {
    const text = str(main(claim)) ?? '';
    const reviewer = list(obj(claim['qualifiers'])['P447']).map((snak) =>
      str(obj(value(snak))['id']),
    )[0];
    const source =
      reviewer === 'Q105584'
        ? 'Rotten Tomatoes'
        : reviewer === 'Q150248'
          ? 'Metacritic'
          : undefined;
    // „8,2/10“ bei Rotten Tomatoes ist der Schnitt, nicht der Tomatometer.
    const match =
      source === 'Metacritic'
        ? /^(\d{1,3})(?:\/100)?$/.exec(text)
        : /^(\d{1,3})\s?%$/.exec(text);
    return source && match
      ? [{ source, value: Number(match[1]), max: 100 }]
      : [];
  });
  return uniqueBy(found, (rating) => rating.source);
}

/** Oscars sind an ihrem Namen sicher zählbar, alles andere nur insgesamt. */
function awards(entity: Json, names: Map<string, Json>): string | undefined {
  const won = claims(entity, 'P166').map((claim) =>
    str(obj(main(claim))['id']),
  );
  if (won.length === 0) return undefined;
  const oscars = won.filter((id) =>
    label(names.get(id ?? ''), 'en')?.startsWith('Academy Award for'),
  ).length;
  if (oscars > 0) return oscars === 1 ? '1 Oscar' : `${oscars} Oscars`;
  return won.length === 1 ? '1 Auszeichnung' : `${won.length} Auszeichnungen`;
}

const CURRENCIES: Record<string, string> = {
  Q4917: 'USD',
  Q4916: 'EUR',
  Q25224: 'GBP',
  Q8146: 'JPY',
  Q202040: 'KRW',
  Q39099: 'CNY',
  Q80524: 'INR',
  Q1104069: 'CAD',
  Q259502: 'AUD',
  Q25344: 'CHF',
  Q122922: 'SEK',
  Q25417: 'DKK',
  Q132643: 'NOK',
};
const WORLDWIDE = 'Q13780930';

/**
 * Budget oder Einspielergebnis. Angaben nur für ein einzelnes Land führten in
 * die Irre, darum zählen nur weltweite und solche ohne Gebiet.
 */
function money(entity: Json, property: string): Money | undefined {
  const all = claims(entity, property).filter((claim) =>
    list(obj(claim['qualifiers'])['P3005']).every(
      (snak) => obj(value(snak))['id'] === WORLDWIDE,
    ),
  );
  const preferred = all.filter((claim) => claim['rank'] === 'preferred');
  const found = (preferred.length > 0 ? preferred : all).flatMap(
    (claim): Money[] => {
      const quantity = obj(main(claim));
      const amount = num(quantity['amount']);
      const unit = str(quantity['unit'])?.split('/').pop() ?? '';
      const currency = CURRENCIES[unit];
      return amount && amount > 0 && currency ? [{ amount, currency }] : [];
    },
  );
  // Stände werden fortgeschrieben, der höchste ist der neueste.
  return found.sort((a, b) => b.amount - a.amount)[0];
}

const MAX_LOCATIONS = 8;
const MAX_AWARDS = 30;

function facts(
  entity: Json,
  namesOf: (property: string) => string[],
): ItemFacts {
  const nominations = new Set(entityIds(entity, 'P1411')).size;
  return {
    filmingLocations: namesOf('P915').slice(0, MAX_LOCATIONS),
    basedOn: namesOf('P144'),
    budget: money(entity, 'P2130'),
    boxOffice: money(entity, 'P2142'),
    awardList: namesOf('P166').slice(0, MAX_AWARDS),
    nominations: nominations || undefined,
  };
}

function minutes(entity: Json): number | undefined {
  const quantity = obj(claims(entity, 'P2047').map(main)[0]);
  const amount = num(quantity['amount']);
  if (amount === undefined) return undefined;
  const unit = str(quantity['unit'])?.split('/').pop();
  const factor = unit === 'Q11574' ? 1 / 60 : unit === 'Q25235' ? 60 : 1;
  return amount * factor;
}

async function summary(
  entity: Json,
  ctx: ProviderContext,
): Promise<string | undefined> {
  for (const language of new Set([ctx.language, 'en'])) {
    const page = str(obj(obj(entity['sitelinks'])[`${language}wiki`])['title']);
    if (!page || !/^[a-z-]{2,10}$/.test(language)) continue;
    const title = encodeURIComponent(page.replace(/ /g, '_'));
    const body = obj(
      await requestJson(
        ctx,
        'wikipedia',
        `https://${language}.wikipedia.org/api/rest_v1/page/summary/${title}`,
      ),
    );
    const extract = str(body['extract']);
    if (extract && body['type'] !== 'disambiguation') return extract;
  }
  return undefined;
}

const CREW: [string, FoundCredit['kind']][] = [
  ['P170', 'creator'],
  ['P57', 'director'],
  ['P58', 'writer'],
  ['P86', 'composer'],
  ['P344', 'camera'],
];

async function fetchDetails(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const id = await resolveId(input, ctx);
  if (!id) return undefined;
  const entity = (await entities(ctx, [id], 'labels|claims|sitelinks')).get(id);
  if (!entity?.['claims']) return undefined;

  const cast = claims(entity, 'P161')
    .slice(0, 30)
    .map((claim) => {
      const qualifiers = obj(claim['qualifiers']);
      return {
        id: str(obj(main(claim))['id']),
        roleId: str(obj(value(list(qualifiers['P453'])[0]))['id']),
        roleText: str(value(list(qualifiers['P4633'])[0])),
      };
    });
  const referenced = strings([
    ...CREW.flatMap(([property]) => entityIds(entity, property)),
    ...cast.flatMap((entry) => [entry.id, entry.roleId]),
    ...[
      'P136',
      'P272',
      'P449',
      'P166',
      'P179',
      'P1981',
      'P915',
      'P144',
    ].flatMap((property) => entityIds(entity, property)),
  ]);
  const names = await entities(ctx, referenced, 'labels');
  const name = (ref: string | undefined) =>
    ref ? label(names.get(ref), ctx.language) : undefined;
  const namesOf = (property: string) =>
    strings(entityIds(entity, property).map(name));

  const credits: FoundCredit[] = [
    ...CREW.flatMap(([property, kind]) =>
      namesOf(property).map((person) => ({ name: person, kind })),
    ),
    ...cast.flatMap((entry): FoundCredit[] => {
      const person = name(entry.id);
      return person
        ? [
            compact({
              name: person,
              kind: 'actor' as const,
              role: name(entry.roleId) ?? entry.roleText,
            }),
          ]
        : [];
    }),
  ];

  const genres = strings(
    entityIds(entity, 'P136').map((ref) =>
      genre(label(names.get(ref), 'en') ?? ''),
    ),
  );
  if (entityIds(entity, 'P31').some((type) => ANIMATED.has(type))) {
    genres.push('Animation');
  }

  const ratings = reviews(entity);
  const ids: Record<string, string> = { wikidata: id };
  for (const [key, property] of [
    ['imdb', 'P345'],
    ['tmdb', input.kind === 'movie' ? 'P4947' : 'P4983'],
    ['tvdb', 'P4835'],
  ] as const) {
    const found = texts(entity, property)[0];
    if (found) ids[key] = found;
  }

  const premiereDate = firstDate(entity, input.kind);
  const endDate =
    input.kind === 'series' ? dates(entity, 'P582')[0] : undefined;
  const country = entityIds(entity, 'P495')[0];
  const language = entityIds(entity, 'P364')[0];
  const part = entityIds(entity, 'P179')[0];
  const partName = name(part);
  const fsk = namesOf('P1981').find((text) => /^FSK \d+$/.test(text));
  const runtime = minutes(entity);

  return compact<TitleDetails>({
    ids,
    title: label(entity, ctx.language),
    originalTitle: str(obj(claims(entity, 'P1476').map(main)[0])['text']),
    overview: await summary(entity, ctx),
    year: yearOf(premiereDate),
    premiereDate,
    endDate,
    status: endDate ? 'ended' : undefined,
    runtimeMs: runtime ? Math.round(runtime * 60_000) : undefined,
    ratingLabel: ctx.country === 'DE' ? fsk : undefined,
    criticScore: ratings.find((r) => r.source === 'Rotten Tomatoes')?.value,
    country: country ? COUNTRIES[country] : undefined,
    language: language ? LANGUAGES[language] : undefined,
    awards: awards(entity, names),
    ...facts(entity, namesOf),
    homepage: texts(entity, 'P856')[0],
    genres,
    studios: namesOf('P272'),
    networks: namesOf('P449'),
    credits: uniqueBy(credits, (c) => `${c.kind}:${c.name}`),
    ratings,
    collection:
      input.kind === 'movie' && part && partName
        ? { id: `wikidata:${part}`, name: partName }
        : undefined,
  });
}

export const wikidata: MetadataProvider = {
  id: 'wikidata',
  name: 'Wikidata und Wikipedia',
  description:
    'Filme und Serien ohne Schlüssel: Stab, Besetzung, Auszeichnungen und Handlung.',
  needsKey: false,
  kinds: ['movie', 'series'],
  provides: [
    'Beschreibung',
    'Besetzung',
    'Bewertungen',
    'Auszeichnungen',
    'Entstehung',
  ],
  attribution: 'Wikipedia (CC BY-SA)',
  search,
  fetch: fetchDetails,
};

export async function pingWikidata(ctx: ProviderContext): Promise<boolean> {
  const body = await api(ctx, {
    action: 'wbgetentities',
    ids: 'Q42',
    props: 'labels',
    languages: 'en',
  });
  return body['entities'] !== undefined;
}
