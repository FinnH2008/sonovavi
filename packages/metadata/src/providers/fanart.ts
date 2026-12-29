import { requestJson, withQuery } from '../http.js';
import type {
  FoundImage,
  LookupInput,
  MetadataProvider,
  ProviderContext,
  TitleDetails,
} from '../types.js';
import { compact, list, num, obj, str } from '../util.js';

const FIELDS: Record<LookupInput['kind'], [string, FoundImage['kind']][]> = {
  movie: [
    ['hdmovielogo', 'logo'],
    ['movielogo', 'logo'],
    ['moviebackground', 'backdrop'],
    ['movieposter', 'poster'],
    ['moviebanner', 'banner'],
    ['moviethumb', 'thumb'],
  ],
  series: [
    ['hdtvlogo', 'logo'],
    ['clearlogo', 'logo'],
    ['showbackground', 'backdrop'],
    ['tvposter', 'poster'],
    ['tvbanner', 'banner'],
    ['tvthumb', 'thumb'],
  ],
};

async function get(ctx: ProviderContext, route: string): Promise<unknown> {
  const url = withQuery(`https://webservice.fanart.tv/v3/${route}`, {
    api_key: ctx.keys['fanart'],
  });
  return requestJson(ctx, 'fanart', url);
}

/** „00“ und leer heißen: Bild ohne Schrift. */
function languageOf(entry: Record<string, unknown>): string | undefined {
  const lang = str(entry['lang']);
  return lang === '00' ? undefined : lang;
}

async function fetchImages(
  input: LookupInput,
  ctx: ProviderContext,
): Promise<TitleDetails | undefined> {
  const movie = input.kind === 'movie';
  const id = movie
    ? (input.ids['tmdb'] ?? input.ids['imdb'])
    : input.ids['tvdb'];
  if (!id) return undefined;
  const body = await get(
    ctx,
    `${movie ? 'movies' : 'tv'}/${encodeURIComponent(id)}`,
  );
  if (body === undefined) return undefined;

  const images = FIELDS[input.kind].flatMap(([field, kind]) => {
    const rank = (entry: Record<string, unknown>) => {
      const language = languageOf(entry);
      // Hintergründe am liebsten ohne Schrift, alles andere in der Sprache.
      const order =
        kind === 'backdrop'
          ? [undefined, ctx.language, 'en']
          : [ctx.language, 'en', undefined];
      const index = order.indexOf(language);
      return index < 0 ? order.length : index;
    };
    return list(obj(body)[field])
      .sort(
        (a, b) =>
          rank(a) - rank(b) || (num(b['likes']) ?? 0) - (num(a['likes']) ?? 0),
      )
      .flatMap((entry): FoundImage[] => {
        const url = str(entry['url'])?.replace(/^http:/, 'https:');
        if (!url) return [];
        return [
          compact<FoundImage>({
            kind,
            url,
            previewUrl: url.replace('/fanart/', '/preview/'),
            language: languageOf(entry),
            score: num(entry['likes']),
          }),
        ];
      });
  });
  return images.length > 0 ? { images } : undefined;
}

export const fanart: MetadataProvider = {
  id: 'fanart',
  name: 'fanart.tv',
  description: 'Logos, Hintergründe, Plakate und Banner von Fans.',
  needsKey: true,
  kinds: ['movie', 'series'],
  provides: ['Bilder'],
  signupUrl: 'https://fanart.tv/get-an-api-key/',
  attribution: 'Bilder von fanart.tv',
  fetch: fetchImages,
};

/** Antwortet der Dienst überhaupt, ist der Schlüssel angenommen. */
export async function pingFanart(ctx: ProviderContext): Promise<boolean> {
  return (await get(ctx, 'movies/603')) !== undefined;
}
