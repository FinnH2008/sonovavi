import {
  FILTER_RESOLUTIONS,
  type FilterRules,
  type ItemsQuery,
} from '@sonovavi/core/browser';

/** So heißen die Filter in der Adresse. */
const STATUS = {
  ungesehen: 'unwatched',
  angefangen: 'inprogress',
  gesehen: 'watched',
} as const;

const list = (value: string | null) => value?.split(',').filter(Boolean) ?? [];

export function rulesFromParams(params: URLSearchParams): FilterRules {
  const status = Object.entries(STATUS).find(
    ([name]) => name === params.get('status'),
  )?.[1];
  const resolution = FILTER_RESOLUTIONS.find(
    (value) => value === params.get('aufloesung'),
  );
  const genres = list(params.get('genre'));
  const studios = list(params.get('studio'));
  const decade = Number(params.get('jahrzehnt'));
  const person = params.get('person');
  const audio = params.get('ton');
  const library = params.get('library');
  return {
    ...(status && { status }),
    ...(params.get('merkliste') && { favorite: true }),
    ...(genres.length && { genres }),
    ...(decade && { decade }),
    ...(studios.length && { studios }),
    ...(person && { person }),
    ...(resolution && { resolution }),
    ...(params.get('hdr') && { hdr: true }),
    ...(audio && { audio }),
    ...(library && { library }),
  };
}

/** Setzt die Filter in die Adresse; Sortierung und Übriges bleiben. */
export function paramsFromRules(
  rules: FilterRules,
  keep?: URLSearchParams,
): URLSearchParams {
  const params = new URLSearchParams(keep);
  const values: Record<string, string | undefined> = {
    status: Object.entries(STATUS).find(([, v]) => v === rules.status)?.[0],
    merkliste: rules.favorite ? '1' : undefined,
    genre: rules.genres?.join(','),
    jahrzehnt: rules.decade ? String(rules.decade) : undefined,
    studio: rules.studios?.join(','),
    person: rules.person,
    aufloesung: rules.resolution,
    hdr: rules.hdr ? '1' : undefined,
    ton: rules.audio,
    library: rules.library,
  };
  for (const [name, value] of Object.entries(values)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  return params;
}

export function itemsFromRules({
  genres,
  studios,
  type,
  ...rest
}: FilterRules): ItemsQuery {
  return {
    ...rest,
    ...(type && { type }),
    ...(genres?.length && { genre: genres.join(',') }),
    ...(studios?.length && { studio: studios.join(',') }),
  };
}

/** Die Bibliothek allein ist der Ort, kein Filter. */
export const isFiltered = (rules: FilterRules): boolean =>
  Object.keys(rules).some((key) => key !== 'library' && key !== 'type');
