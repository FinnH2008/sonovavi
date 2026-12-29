/**
 * Die Anfragen, wie Swiftfin (tvOS) sie über jellyfin-sdk-swift stellt. Swift verwirft
 * bei einem einzigen unlesbaren Feld die ganze Antwort, deshalb wird jede streng gegen
 * den Typ gehalten und jedes Datum gegen die Formate, die das SDK versteht.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schemaErrors } from '../../../jellyfin/src/__tests__/sdk-schema.js';
import {
  jellyfinServer,
  PASSWORD,
  type JellyfinServer,
} from './jellyfin-helpers.js';

let server: JellyfinServer;
let token = '';
let userId = '';

// Werte im Kopf kodiert das SDK mit Prozentzeichen.
const authorization = () =>
  `MediaBrowser DeviceId="ATV%2D1", Client="Swiftfin%20tvOS", Device="Apple%20TV", Version="1.3"${
    token ? `, Token="${token}"` : ''
  }`;

/** Die Formate aus JellyfinDateCoding.swift. */
const SWIFT_DATE =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d(:?\d\d)?)?$/;
const DATE_KEY = /(Date|DateUtc|DatePlayed|^DateCreated|DateTime)$/;

function badDates(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, i) => badDates(entry, `${path}[${i}]`));
  }
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, entry]) =>
    DATE_KEY.test(key) && typeof entry === 'string' && !SWIFT_DATE.test(entry)
      ? [`${path}.${key}: ${entry}`]
      : badDates(entry, `${path}.${key}`),
  );
}

type Method = 'GET' | 'POST' | 'DELETE';

async function send(method: Method, url: string, body?: object) {
  const response = await server.app.inject({
    method,
    url,
    headers: { authorization: authorization() },
    ...(body && { payload: body }),
  });
  expect(response.statusCode, `${method} ${url} ${response.body}`).toBeLessThan(
    300,
  );
  return response;
}

/** `T[]` steht für eine Liste von T. */
async function swift<T>(
  type: string,
  url: string,
  method: Method = 'GET',
  body?: object,
): Promise<T> {
  const json = (await send(method, url, body)).json<T>();
  expect(schemaErrors(type, json), url).toEqual([]);
  expect(badDates(json), url).toEqual([]);
  return json;
}

interface Result {
  Items: { Id: string; Type: string }[];
}
const list = (url: string) => swift<Result>('BaseItemDtoQueryResult', url);

const FIELDS = 'fields=MediaStreams&fields=Genres&fields=Studios';

beforeAll(async () => {
  server = await jellyfinServer();
});
afterAll(async () => {
  await server.close();
});

describe('Swiftfin: Verbinden und Anmelden', () => {
  it('erkennt den Server und meldet mit Passwort an', async () => {
    await swift('PublicSystemInfo', '/System/Info/Public');
    await swift('UserDto[]', '/Users/Public');
    await swift('BrandingOptionsDto', '/Branding/Configuration');
    const enabled = await send('GET', '/QuickConnect/Enabled');
    expect(enabled.json()).toBe(true);
    const signed = await swift<{ AccessToken: string; User: { Id: string } }>(
      'AuthenticationResult',
      '/Users/AuthenticateByName',
      'POST',
      { Username: 'Chefin', Pw: PASSWORD },
    );
    token = signed.AccessToken;
    userId = signed.User.Id;
    await swift('UserDto', '/Users/Me');
    await swift('UserDto', `/Users/${userId}`);
    await swift('SystemInfo', '/System/Info');
  });

  it('führt Quick Connect durch', async () => {
    const started = await swift<{ Code: string; Secret: string }>(
      'QuickConnectResult',
      '/QuickConnect/Initiate',
      'POST',
    );
    await send('POST', `/QuickConnect/Authorize?code=${started.Code}`);
    await swift(
      'QuickConnectResult',
      `/QuickConnect/Connect?secret=${started.Secret}`,
    );
    const signed = await swift<{ AccessToken: string }>(
      'AuthenticationResult',
      '/Users/AuthenticateWithQuickConnect',
      'POST',
      { Secret: started.Secret },
    );
    // Je Gerät gilt nur die jüngste Anmeldung.
    token = signed.AccessToken;
  });
});

describe('Swiftfin: Stöbern', () => {
  it('lädt Start, Bibliotheken, Filter und Suche', async () => {
    const { movies, shows } = server.ids;
    const views = await list(`/UserViews?userId=${userId}`);
    expect(views.Items.length).toBeGreaterThan(1);
    await list(
      `/UserItems/Resume?enableUserData=true&${FIELDS}&limit=20&mediaTypes=Video&startIndex=0&userId=${userId}`,
    );
    await list(
      `/Shows/NextUp?enableRewatching=false&enableUserData=true&${FIELDS}&limit=20&startIndex=0&nextUpDateCutoff=2020-01-01T00%3A00%3A00Z&userId=${userId}`,
    );
    for (const library of [movies.id, shows.id]) {
      await swift(
        'BaseItemDto[]',
        `/Items/Latest?enableUserData=true&${FIELDS}&limit=20&parentId=${library}&userId=${userId}`,
      );
      await list(
        `/Items?parentId=${library}&recursive=true&sortBy=Name&sortOrder=Ascending&${FIELDS}&limit=100&startIndex=0&userId=${userId}&enableUserData=true`,
      );
      await list(
        `/Items?parentId=${library}&recursive=true&includeItemTypes=Movie&includeItemTypes=Series&filters=IsFavorite&sortBy=Random&limit=3&userId=${userId}`,
      );
      await swift(
        'QueryFiltersLegacy',
        `/Items/Filters?parentId=${library}&userId=${userId}`,
      );
      await swift(
        'QueryFilters',
        `/Items/Filters2?parentId=${library}&userId=${userId}`,
      );
      await list(`/Genres?parentId=${library}&userId=${userId}`);
      await list(`/Studios?parentId=${library}&userId=${userId}`);
    }
    for (const type of ['Movie', 'Series', 'Episode', 'BoxSet']) {
      await list(
        `/Items?searchTerm=a&recursive=true&includeItemTypes=${type}&limit=20&userId=${userId}&${FIELDS}`,
      );
    }
    await list(`/Persons?searchTerm=Ben&limit=20&userId=${userId}`);
  });

  it('lädt Detailseiten von Film und Serie', async () => {
    const { film, series, season, episodes, collection } = server.ids;
    for (const item of [film, series, season, episodes[0], collection]) {
      const id = item?.id ?? '';
      await swift('BaseItemDto', `/Items/${id}?userId=${userId}`);
      await list(`/Items/${id}/Similar?userId=${userId}&limit=20&${FIELDS}`);
      await swift(
        'BaseItemDto[]',
        `/Items/${id}/LocalTrailers?userId=${userId}`,
      );
      await swift(
        'BaseItemDto[]',
        `/Items/${id}/SpecialFeatures?userId=${userId}`,
      );
      await list(`/Items/${id}/Collections?userId=${userId}`);
    }
    await list(`/Videos/${film.id}/AdditionalParts?userId=${userId}`);
    await list(
      `/Shows/${series.id}/Seasons?${FIELDS}&isMissing=false&userId=${userId}`,
    );
    const found = await list(
      `/Shows/${series.id}/Episodes?enableUserData=true&${FIELDS}&fields=Overview&isMissing=false&seasonId=${season.id}&userId=${userId}`,
    );
    expect(found.Items).toHaveLength(2);
  });

  it('merkt Gesehen und Favorit', async () => {
    const id = server.ids.kidsFilm.id;
    for (const url of ['/UserPlayedItems', '/UserFavoriteItems']) {
      for (const method of ['POST', 'DELETE'] as const) {
        await swift('UserItemDataDto', `${url}/${id}?userId=${userId}`, method);
      }
    }
  });
});

describe('Swiftfin: Abspielen', () => {
  it('handelt die Quelle aus, meldet Fortschritt und liefert Marken', async () => {
    const id = server.ids.film.id;
    const video = (container: string) => ({
      Type: 'Video',
      Container: container,
      VideoCodec: 'h264,hevc',
      AudioCodec: 'aac,ac3,eac3',
    });
    const info = await swift<{
      PlaySessionId: string;
      MediaSources: {
        Id: string;
        SupportsDirectPlay: boolean;
        HasSegments: boolean;
      }[];
    }>('PlaybackInfoResponse', `/Items/${id}/PlaybackInfo`, 'POST', {
      UserId: userId,
      IsAutoOpenLiveStream: true,
      MaxStreamingBitrate: 120_000_000,
      DeviceProfile: {
        MaxStreamingBitrate: 120_000_000,
        DirectPlayProfiles: [video('mp4,m4v,mov')],
        TranscodingProfiles: [
          {
            ...video('mp4'),
            Protocol: 'hls',
            Context: 'Streaming',
            MaxAudioChannels: '8',
            MinSegments: 2,
          },
        ],
        SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }],
        CodecProfiles: [],
      },
    });
    const source = info.MediaSources[0];
    expect(source).toMatchObject({
      SupportsDirectPlay: true,
      // Sonst fragt die Weboberfläche Intro und Abspann nicht ab.
      HasSegments: true,
    });

    for (const url of ['', '/Progress', '/Stopped']) {
      await send('POST', `/Sessions/Playing${url}`, {
        ItemId: id,
        MediaSourceId: source?.Id,
        PlaySessionId: info.PlaySessionId,
        PositionTicks: 40_000_000,
        PlayMethod: 'DirectPlay',
        IsPaused: false,
        CanSeek: true,
      });
    }

    const segments = await swift<{ Items: unknown[] }>(
      'MediaSegmentDtoQueryResult',
      `/MediaSegments/${id}`,
    );
    expect(segments.Items).toHaveLength(1);

    const item = await swift<{
      Trickplay: Record<string, Record<string, unknown>>;
    }>('BaseItemDto', `/Items/${id}?userId=${userId}`);
    const width = Object.keys(Object.values(item.Trickplay)[0] ?? {})[0];
    const tile = await send(
      'GET',
      `/Videos/${id}/Trickplay/${width}/0.jpg?mediaSourceId=${source?.Id}`,
    );
    expect(tile.headers['content-type']).toBe('image/jpeg');
  });
});
