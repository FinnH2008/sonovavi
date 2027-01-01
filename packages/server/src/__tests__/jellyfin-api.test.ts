import { stableId } from '@sonovavi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashSecret } from '../auth.js';
import { schemaErrors } from '../../../jellyfin/src/__tests__/sdk-schema.js';
import {
  jellyfinServer,
  PASSWORD,
  type JellyfinServer,
} from './jellyfin-helpers.js';

let server: JellyfinServer;
let token: string;
let kidToken: string;

const INTRO = stableId('sonovavi', 'intro');

async function call(
  method: 'GET' | 'POST' | 'DELETE' | 'HEAD' | 'OPTIONS',
  url: string,
  options: {
    body?: object | string;
    token?: string | null;
    headers?: Record<string, string>;
  } = {},
) {
  const used = options.token === undefined ? token : options.token;
  return server.app.inject({
    method,
    url,
    headers: { ...(used && { 'x-emby-token': used }), ...options.headers },
    ...(options.body !== undefined && { payload: options.body }),
  });
}

/** Antwort holen, Status prüfen und streng gegen den SDK-Typ halten. */
async function typed<T = Record<string, unknown>>(
  type: string,
  url: string,
  options: Parameters<typeof call>[2] & {
    method?: 'GET' | 'POST' | 'DELETE';
  } = {},
): Promise<T> {
  const response = await call(options.method ?? 'GET', url, options);
  expect(response.statusCode, `${url} ${response.body}`).toBe(200);
  const body = response.json<T>();
  expect(schemaErrors(type, body), url).toEqual([]);
  return body;
}

interface Items {
  Items: { Id: string; Name: string; Type: string }[];
  TotalRecordCount: number;
}
const items = (url: string, options?: Parameters<typeof call>[2]) =>
  typed<Items>('BaseItemDtoQueryResult', url, options);
const names = (result: Items) => result.Items.map((item) => item.Name);

beforeAll(async () => {
  server = await jellyfinServer();
  token = await server.login('Chefin');
  kidToken = await server.login('Kind', 'geraet-kind');
}, 120_000);
afterAll(() => server.close());

describe('Anmeldung und System', () => {
  it('meldet sich ohne Anmeldung als Jellyfin-Server', async () => {
    const info = await typed('PublicSystemInfo', '/System/Info/Public', {
      token: null,
    });
    expect(info.ProductName).toBe('Jellyfin Server');
    await typed('SystemInfo', '/system/info');
    await typed('UserDto[]', '/Users/Public', { token: null });
    await typed('BrandingOptionsDto', '/Branding/Configuration', {
      token: null,
    });
    await typed('EndPointInfo', '/System/Endpoint');
    expect((await call('POST', '/System/Ping')).body).toBe('"Jellyfin Server"');
  });

  it('gibt bei der Anmeldung Konto, Sitzung und Schlüssel zurück', async () => {
    await typed('AuthenticationResult', '/Users/AuthenticateByName', {
      method: 'POST',
      token: null,
      body: { Username: 'Chefin', Pw: 'geheim-genug-123' },
      headers: {
        authorization:
          'MediaBrowser Client="Swiftfin%20tvOS", Device="Apple TV", DeviceId="abc", Version="1.0"',
      },
    });
    const wrong = await call('POST', '/Users/AuthenticateByName', {
      token: null,
      body: { Username: 'Chefin', Pw: 'falsch' },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it('nimmt den Schlüssel in jeder gebräuchlichen Schreibweise', async () => {
    const variants: [string, Record<string, string>][] = [
      ['/Users/Me', { authorization: `MediaBrowser Token="${token}"` }],
      ['/Users/Me', { authorization: `Emby Token=${token}, Client=x` }],
      [
        '/Users/Me',
        { 'x-emby-authorization': `MediaBrowser Token="${token}"` },
      ],
      ['/Users/Me', { 'x-mediabrowser-token': token }],
      ['/Users/Me', { 'x-emby-token': token }],
      [`/Users/Me?api_key=${token}`, {}],
      [`/users/me?ApiKey=${token}`, {}],
      [`/emby/Users/Me?api_key=${token}`, {}],
    ];
    for (const [url, headers] of variants) {
      const response = await call('GET', url, { token: null, headers });
      expect(response.statusCode, `${url} ${JSON.stringify(headers)}`).toBe(
        200,
      );
    }
    const none = await call('GET', '/Users/Me', { token: null });
    expect(none.statusCode).toBe(401);
  });

  it('führt Quick Connect von Anfang bis Ende', async () => {
    const headers = {
      authorization:
        'MediaBrowser Client="Android TV", Device="Fernseher", DeviceId="tv-1", Version="0.18"',
    };
    const enabled = await call('GET', '/QuickConnect/Enabled', { token: null });
    expect(enabled.json()).toBe(true);
    const started = await typed<{ Secret: string; Code: string }>(
      'QuickConnectResult',
      '/QuickConnect/Initiate',
      { method: 'POST', token: null, headers },
    );
    const early = await call('POST', '/Users/AuthenticateWithQuickConnect', {
      token: null,
      body: { Secret: started.Secret },
    });
    expect(early.statusCode).toBe(401);
    const authorize = await call(
      'POST',
      `/QuickConnect/Authorize?code=${started.Code}`,
    );
    expect(authorize.json()).toBe(true);
    const state = await typed<{ Authenticated: boolean }>(
      'QuickConnectResult',
      `/QuickConnect/Connect?secret=${started.Secret}`,
      { token: null },
    );
    expect(state.Authenticated).toBe(true);
    const signed = await typed<{ AccessToken: string; User: { Name: string } }>(
      'AuthenticationResult',
      '/Users/AuthenticateWithQuickConnect',
      { method: 'POST', token: null, body: { Secret: started.Secret } },
    );
    expect(signed.User.Name).toBe('Chefin');
    const me = await call('GET', '/Users/Me', { token: signed.AccessToken });
    expect(me.statusCode).toBe(200);
  });

  it('meldet auch die PIN eines Kontos ohne Passwort als Passwort', async () => {
    const { users } = server.store;
    const only = users.create({ name: 'NurPin', passwordHash: null });
    users.update(only.id, { pin_hash: await hashSecret('4711') });
    const user = await typed<{
      HasPassword: boolean;
      HasConfiguredPassword: boolean;
    }>('UserDto', `/Users/${only.id}`);
    expect(user).toMatchObject({
      HasPassword: true,
      HasConfiguredPassword: true,
    });
    users.remove(only.id);
  });

  it('lässt fremde Konten nur Verwaltende sehen', async () => {
    await typed('UserDto', `/Users/${server.kid.id}`);
    const other = await call('GET', `/Users/${server.admin.id}`, {
      token: kidToken,
    });
    expect(other.statusCode).toBe(403);
    const views = await call('GET', `/Users/${server.admin.id}/Items`, {
      token: kidToken,
    });
    expect(views.statusCode).toBe(403);
  });
});

describe('Stöbern', () => {
  it('zeigt Ansichten unter beiden Pfaden', async () => {
    const views = await items('/UserViews');
    expect(names(views)).toEqual(['Filme', 'Serien', 'Sammlungen']);
    await items(`/Users/${server.admin.id}/Views`);
    await items('/Library/MediaFolders');
    await typed('VirtualFolderInfo[]', '/Library/VirtualFolders');
  });

  it('filtert, sortiert und blättert', async () => {
    const { movies, film } = server.ids;
    const all = await items(
      `/Items?ParentId=${movies.id}&IncludeItemTypes=Movie&Recursive=true&SortBy=SortName&SortOrder=Ascending&Fields=PrimaryImageAspectRatio,MediaSources,Overview,Genres,People`,
    );
    expect(names(all)).toEqual(['Der Anfang', 'Kinderstunde', 'Nachtstück']);
    const second = await items(
      `/items?parentid=${movies.id}&includeItemTypes=Movie&recursive=true&startIndex=1&limit=1&sortBy=SortName`,
    );
    expect(second.TotalRecordCount).toBe(3);
    expect(names(second)).toEqual(['Kinderstunde']);
    expect(
      names(await items('/Items?Recursive=true&SearchTerm=nacht')),
    ).toContain('Nachtstück');
    expect(
      names(await items('/Items?Recursive=true&Genres=Drama&Years=2020')),
    ).toEqual(['Der Anfang']);
    expect(
      (await items('/Items?Recursive=true&Genres=Gibtesnicht'))
        .TotalRecordCount,
    ).toBe(0);
    expect(names(await items(`/Items?Ids=${film.id}`))).toEqual(['Der Anfang']);
    expect(
      names(
        await items(
          `/Users/${server.admin.id}/Items?IncludeItemTypes=BoxSet&Recursive=true`,
        ),
      ),
    ).toEqual(['Reihe']);
    await items('/Items?Recursive=true&Filters=IsResumable');
    await items('/Items?IncludeItemTypes=Person&SearchTerm=Ben');
    await items('/Items?IncludeItemTypes=Audio&Recursive=true');
  });

  it('liefert jeden Titel vollständig', async () => {
    const { film, series, season, episodes, collection, movies, trailer } =
      server.ids;
    const full = await typed<{
      UserData: { Key: string };
      ProviderIds: Record<string, string>;
      Chapters: unknown[];
      Trickplay: Record<string, unknown>;
      MediaSources: { Id: string }[];
    }>('BaseItemDto', `/Items/${film.id}`);
    expect(full.UserData.Key).toBeTruthy();
    expect(full.ProviderIds).toMatchObject({ Tmdb: '42', Imdb: 'tt0042' });
    expect(full.MediaSources[0]?.Id).toBe(film.id);
    expect(Object.keys(full.Trickplay)).toEqual([film.id]);
    for (const id of [
      series.id,
      season.id,
      episodes[0]?.id,
      collection.id,
      movies.id,
      trailer.id,
      stableId('person', 'ben spiel'),
    ]) {
      await typed('BaseItemDto', `/Users/${server.admin.id}/Items/${id}`);
    }
    // Kennungen mit Bindestrichen gelten auch.
    const dashed = film.id.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
    await typed('BaseItemDto', `/Items/${dashed}`);
    expect((await call('GET', `/Items/${'0'.repeat(32)}`)).statusCode).toBe(
      404,
    );
  });

  it('beantwortet die Nebenfragen der Detailseite', async () => {
    const { film, adult, series } = server.ids;
    await items(`/Items/${film.id}/Similar?Limit=5`);
    await items(`/Items/${film.id}/Collections`);
    await typed('BaseItemDto[]', `/Items/${adult.id}/LocalTrailers`);
    await typed('BaseItemDto[]', `/Items/${film.id}/SpecialFeatures`);
    await typed('BaseItemDto[]', `/Items/${film.id}/Ancestors`);
    await typed('AllThemeMediaResult', `/Items/${film.id}/ThemeMedia`);
    await typed('ThemeMediaResult', `/Items/${film.id}/ThemeSongs`);
    await items(`/Items/${film.id}/CriticReviews`);
    await items(`/Videos/${film.id}/AdditionalParts`);
    await typed('QueryFiltersLegacy', '/Items/Filters');
    await typed('QueryFilters', '/Items/Filters2');
    await typed('ItemCounts', '/Items/Counts');
    await typed('BaseItemDto', '/Items/Root');
    await items('/Items/Suggestions');
    await items(`/Shows/${series.id}/Similar`);
  });

  it('führt durch Serien', async () => {
    const { series, season, episodes } = server.ids;
    await items(`/Shows/${series.id}/Seasons?userId=${server.admin.id}`);
    const all = await items(
      `/Shows/${series.id}/Episodes?seasonId=${season.id}&Fields=Overview,MediaSources`,
    );
    expect(names(all)).toEqual(['Folge 1', 'Folge 2']);
    const around = await items(
      `/Shows/${series.id}/Episodes?adjacentTo=${episodes[1]?.id}`,
    );
    expect(names(around)).toEqual(['Folge 1', 'Folge 2']);
    const next = await items(`/Shows/NextUp?seriesId=${series.id}`);
    expect(names(next)).toEqual(['Folge 1']);
    await items('/Shows/Upcoming');
    await typed(
      'BaseItemDto[]',
      `/Items/Latest?ParentId=${server.ids.shows.id}`,
    );
    await typed('BaseItemDto[]', `/Users/${server.admin.id}/Items/Latest`);
  });

  it('kennt Namen, Suche und Empfehlungen', async () => {
    await items('/Genres');
    await items('/Studios');
    await items('/Persons?SearchTerm=a');
    await items('/Years');
    await items('/Artists');
    await typed('BaseItemDto', '/Persons/Ben%20Spiel');
    await typed('BaseItemDto', '/persons/ada%20regie');
    await typed('BaseItemDto', '/Genres/Drama');
    await typed('SearchHintResult', '/Search/Hints?searchTerm=a');
    await typed('RecommendationDto[]', '/Movies/Recommendations');
  });

  it('merkt Gesehen, Favorit, Wertung und Stelle', async () => {
    const { film } = server.ids;
    const played = await typed<{ Played: boolean }>(
      'UserItemDataDto',
      `/UserPlayedItems/${film.id}`,
      { method: 'POST' },
    );
    expect(played.Played).toBe(true);
    await typed('RecommendationDto[]', '/Movies/Recommendations');
    await typed(
      'UserItemDataDto',
      `/Users/${server.admin.id}/PlayedItems/${film.id}`,
      { method: 'DELETE' },
    );
    const favorite = await typed<{ IsFavorite: boolean }>(
      'UserItemDataDto',
      `/UserFavoriteItems/${film.id}`,
      { method: 'POST' },
    );
    expect(favorite.IsFavorite).toBe(true);
    expect(
      names(await items('/Items?Recursive=true&Filters=IsFavorite')),
    ).toEqual(['Der Anfang']);
    await typed('UserItemDataDto', `/UserItems/${film.id}/Rating?likes=true`, {
      method: 'POST',
    });
    await typed('UserItemDataDto', `/UserItems/${film.id}/UserData`, {
      method: 'POST',
      body: { PlaybackPositionTicks: 60_000_000 },
    });
    await typed('UserItemDataDto', `/UserItems/${film.id}/UserData`);
    await items('/UserItems/Resume?MediaTypes=Video');
    await items(`/Users/${server.admin.id}/Items/Resume`);
  });

  it('lässt Entferntes aus Fortsetzen und Nächstes weg', async () => {
    const { film, series, episodes } = server.ids;
    const [first, second] = episodes;
    if (!first || !second) throw new Error('Folgen fehlen');
    const { watching } = server.ctx.store;
    watching.saveProgress({
      userId: server.admin.id,
      itemId: film.id,
      positionMs: 600_000,
      durationMs: 3_000_000,
      final: true,
    });
    watching.setPlayed(server.admin.id, first.id, true);
    expect(names(await items('/UserItems/Resume'))).toContain('Der Anfang');
    expect(names(await items('/Shows/NextUp'))).toEqual(['Folge 2']);

    watching.hideFromContinue(server.admin.id, film.id);
    watching.hideFromContinue(server.admin.id, second.id);
    expect(names(await items('/UserItems/Resume'))).not.toContain('Der Anfang');
    expect(
      names(await items('/Items?Recursive=true&Filters=IsResumable')),
    ).not.toContain('Der Anfang');
    expect(names(await items('/Shows/NextUp'))).toEqual([]);
    expect(names(await items(`/Shows/NextUp?seriesId=${series.id}`))).toEqual([
      'Folge 2',
    ]);
    watching.setPlayed(server.admin.id, first.id, false);
  });

  it('speichert Anzeige- und Kontoeinstellungen', async () => {
    const url = '/DisplayPreferences/usersettings?client=emby';
    await typed('DisplayPreferencesDto', url);
    const saved = await call('POST', url, {
      body: { CustomPrefs: { theme: 'dunkel' }, SortOrder: 'Descending' },
    });
    expect(saved.statusCode).toBe(204);
    const after = await typed<{ CustomPrefs: Record<string, string> }>(
      'DisplayPreferencesDto',
      url,
    );
    expect(after.CustomPrefs.theme).toBe('dunkel');
    const config = await call('POST', '/Users/Configuration', {
      body: { SubtitleMode: 'Always', AudioLanguagePreference: 'ger' },
    });
    expect(config.statusCode).toBe(204);
    const me = await typed<{ Configuration: Record<string, unknown> }>(
      'UserDto',
      '/Users/Me',
    );
    expect(me.Configuration.SubtitleMode).toBe('Always');
    await call('POST', '/Users/Configuration', {
      body: { SubtitleMode: 'Default' },
    });
  });

  it('gibt Verwaltung und Unbekanntes ehrlich zurück', async () => {
    for (const url of [
      '/ScheduledTasks',
      '/Plugins',
      '/LiveTv/Info',
      '/Channels',
      '/SyncPlay/List',
      '/web/ConfigurationPages',
      '/Localization/Cultures',
      '/Localization/Countries',
      '/Localization/ParentalRatings',
      '/Localization/Options',
      '/Devices',
    ]) {
      expect((await call('GET', url)).statusCode, url).toBe(200);
    }
    await typed('CultureDto[]', '/Localization/Cultures');
    await typed('CountryInfo[]', '/Localization/Countries');
    await typed('ParentalRating[]', '/Localization/ParentalRatings');
    expect((await call('POST', '/SyncPlay/New')).statusCode).toBe(501);
    expect(
      (await call('GET', '/Plugins', { token: kidToken })).statusCode,
    ).toBe(403);
    expect(
      (await call('GET', `/Audio/${'1'.repeat(32)}/universal`)).statusCode,
    ).toBe(404);
    expect((await call('OPTIONS', '/Items', { token: null })).statusCode).toBe(
      204,
    );
  });

  it('legt Sammlungen an und ändert sie', async () => {
    const created = await call(
      'POST',
      `/Collections?name=Neu&ids=${server.ids.film.id}`,
    );
    const { Id } = created.json<{ Id: string }>();
    expect(names(await items(`/Items?ParentId=${Id}`))).toEqual(['Der Anfang']);
    await call('DELETE', `/Collections/${Id}/Items?ids=${server.ids.film.id}`);
    expect((await items(`/Items?ParentId=${Id}`)).TotalRecordCount).toBe(0);
  });
});

interface Source {
  Id: string;
  SupportsDirectPlay: boolean;
  TranscodingUrl?: string;
  MediaStreams: { Type: string; Index: number; DeliveryUrl?: string }[];
}
interface Playback {
  PlaySessionId: string;
  MediaSources: Source[];
}

const HLS_PROFILE = {
  DirectPlayProfiles: [],
  TranscodingProfiles: [
    {
      Type: 'Video',
      Protocol: 'hls',
      Container: 'mp4',
      VideoCodec: 'h264',
      AudioCodec: 'aac',
    },
  ],
  SubtitleProfiles: [{ Format: 'vtt', Method: 'Hls' }],
};

describe('Abspielen', () => {
  it('spielt die Datei direkt, mit Bereichen und HEAD', async () => {
    const { film } = server.ids;
    const info = await typed<Playback>(
      'PlaybackInfoResponse',
      `/Items/${film.id}/PlaybackInfo`,
      { method: 'POST', body: { UserId: server.admin.id } },
    );
    expect(info.MediaSources[0]?.SupportsDirectPlay).toBe(true);
    expect(info.MediaSources[0]?.TranscodingUrl).toBeUndefined();
    const url = `/Videos/${film.id}/stream?static=true&mediaSourceId=${film.id}`;
    const head = await call('HEAD', `${url}&api_key=${token}`, { token: null });
    expect(head.statusCode).toBe(200);
    expect(Number(head.headers['content-length'])).toBeGreaterThan(1000);
    const part = await call('GET', `${url}&api_key=${token}`, {
      token: null,
      headers: { range: 'bytes=0-99' },
    });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload).toHaveLength(100);
    // Nach PlaybackInfo darf dieselbe Adresse auch ohne Schlüssel laden.
    const bare = await call(
      'GET',
      `/Videos/${film.id}/stream.mp4?static=true`,
      {
        token: null,
        headers: { range: 'bytes=0-9' },
      },
    );
    expect(bare.statusCode).toBe(206);
    const other = await call(
      'GET',
      `/Videos/${server.ids.kidsFilm.id}/stream?static=true`,
      { token: null },
    );
    expect(other.statusCode).toBe(401);
    const download = await call('GET', `/Items/${film.id}/Download`);
    expect(download.headers['content-disposition']).toContain('.mp4');
  });

  it('wandelt über HLS um', async () => {
    const { adult } = server.ids;
    const info = await typed<Playback>(
      'PlaybackInfoResponse',
      `/Items/${adult.id}/PlaybackInfo`,
      {
        method: 'POST',
        body: { DeviceProfile: HLS_PROFILE, SubtitleStreamIndex: 2 },
      },
    );
    const target = info.MediaSources[0]?.TranscodingUrl ?? '';
    expect(target).toContain(`/videos/${adult.id}/master.m3u8`);
    const master = await call('GET', target, { token: null });
    expect(master.statusCode, master.body).toBe(200);
    expect(master.body).toContain('TYPE=SUBTITLES');
    const variant = master.body
      .split('\n')
      .find((line) => line.startsWith('main.m3u8'));
    const media = await call('GET', `/videos/${adult.id}/${variant}`, {
      token: null,
    });
    expect(media.statusCode, media.body).toBe(200);
    const lines = media.body.split('\n');
    const init = /URI="([^"]+)"/.exec(media.body)?.[1];
    const segment = lines.find((line) => line.startsWith('hls1/'));
    for (const part of [init, segment]) {
      const response = await call('GET', `/videos/${adult.id}/${part}`, {
        token: null,
      });
      expect(response.statusCode, part).toBe(200);
      expect(response.rawPayload.length).toBeGreaterThan(100);
    }
    const rendition = /TYPE=SUBTITLES.*URI="([^"]+)"/.exec(master.body)?.[1];
    const subtitles = await call('GET', `/videos/${adult.id}/${rendition}`, {
      token: null,
    });
    expect(subtitles.body).toContain('Stream.vtt');
    const stop = await call(
      'DELETE',
      `/Videos/ActiveEncodings?deviceId=geraet-1&playSessionId=${info.PlaySessionId}`,
    );
    expect(stop.statusCode).toBe(204);
  });

  it('liefert Untertitel als VTT, SRT und JSON', async () => {
    const { film } = server.ids;
    const base = `/Videos/${film.id}/${film.id}/Subtitles/2`;
    const vtt = await call('GET', `${base}/0/Stream.vtt`);
    expect(vtt.body).toContain('WEBVTT');
    expect((await call('GET', `${base}/Stream.srt`)).body).toContain(
      'Hallo Welt',
    );
    const json = await call('GET', `${base}/0/Stream.js`);
    expect(json.json()).toMatchObject({
      TrackEvents: [{ Text: 'Hallo Welt', StartPositionTicks: 10_000_000 }, {}],
    });
    expect((await call('GET', `${base}/0/Stream.exe`)).statusCode).toBe(404);
  });

  it('liefert Vorschaubilder und Marken', async () => {
    const { film, filmFile } = server.ids;
    const info = server.ctx.store.files.trickplayOf(filmFile.id);
    const base = `/Videos/${film.id}/Trickplay/${info?.width}`;
    const list = await call(
      'GET',
      `${base}/tiles.m3u8?mediaSourceId=${film.id}`,
    );
    expect(list.body).toContain('#EXT-X-IMAGES-ONLY');
    const tile = await call('GET', `${base}/0.jpg`);
    expect(tile.headers['content-type']).toBe('image/jpeg');
    expect((await call('GET', `${base}/99.jpg`)).statusCode).toBe(404);
    const segments = await typed<{ Items: { Type: string }[] }>(
      'MediaSegmentDtoQueryResult',
      `/MediaSegments/${film.id}?includeSegmentTypes=Intro&includeSegmentTypes=Outro`,
    );
    expect(segments.Items.map((s) => s.Type)).toEqual(['Intro']);
  });

  it('nimmt Fortschritt an und zeigt die Sitzung', async () => {
    const { film } = server.ids;
    const report = {
      ItemId: film.id,
      MediaSourceId: film.id,
      PlaySessionId: 'ps-1',
      PositionTicks: 50_000_000,
      PlayMethod: 'DirectPlay',
      CanSeek: true,
    };
    await call('POST', '/Sessions/Capabilities/Full', {
      body: {
        PlayableMediaTypes: ['Video', 'Unsinn'],
        SupportedCommands: ['DisplayMessage', 'Unsinn'],
        SupportsMediaControl: true,
      },
    });
    expect(
      (await call('POST', '/Sessions/Playing', { body: report })).statusCode,
    ).toBe(204);
    await call('POST', '/Sessions/Playing/Progress', {
      body: { ...report, IsPaused: true },
    });
    await call('POST', '/Sessions/Playing/Ping?playSessionId=ps-1');
    const sessions = await typed<{ NowPlayingItem?: { Id: string } }[]>(
      'SessionInfoDto[]',
      '/Sessions',
    );
    expect(sessions.some((s) => s.NowPlayingItem?.Id === film.id)).toBe(true);
    await call('POST', '/Sessions/Playing/Stopped', { body: report });
    const data = await typed<{ PlaybackPositionTicks: number }>(
      'UserItemDataDto',
      `/UserItems/${film.id}/UserData`,
    );
    expect(data.PlaybackPositionTicks).toBeGreaterThanOrEqual(0);
    const own = await call('GET', '/Sessions', { token: kidToken });
    expect(own.json<unknown[]>()).toHaveLength(1);
  });

  it('hält die Wiedergabe für den Verlauf fest und lässt sie beenden', async () => {
    const film = server.store.items
      .list(
        { types: ['movie'] },
        { userId: '', maxAge: null, libraryIds: null },
      )
      .find((item) => item.title === 'Der Anfang');
    if (!film) throw new Error('Film fehlt');
    const report = {
      ItemId: film.id,
      MediaSourceId: film.id,
      PlaySessionId: 'ps-stop',
      PlayMethod: 'Transcode',
      PositionTicks: 0,
    };
    await call('POST', '/Sessions/Playing', { body: report });
    const [playing] = server.ctx.playback.nowPlaying();
    if (!playing) throw new Error('läuft nicht');
    const login = await server.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { name: 'Chefin', password: PASSWORD },
    });
    const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const stopped = await server.app.inject({
      method: 'POST',
      url: '/api/admin/playing/stop',
      headers: { cookie },
      payload: {
        userId: playing.identity.user.id,
        sessionId: 'ps-stop',
        message: 'Schluss',
      },
    });
    // Ohne offene Verbindung lässt sich der App nichts sagen.
    expect(stopped.json()).toEqual({ ok: true, notified: false });
    await call('POST', '/Sessions/Playing/Progress', { body: report });
    expect(server.ctx.playback.nowPlaying()).toEqual([]);
    // Ein neuer Start zählt wieder.
    await call('POST', '/Sessions/Playing', { body: report });
    expect(server.ctx.playback.nowPlaying()).toHaveLength(1);
    await call('POST', '/Sessions/Playing/Stopped', { body: report });
  });

  it('spielt den Vorspann samt Trailern und vergisst ihn wieder', async () => {
    const { kidsFilm } = server.ids;
    server.ctx.store.users.update(server.admin.id, {
      preferences: JSON.stringify({ trailersBeforeMovie: 1 }),
    });
    const intros = await items(`/Items/${kidsFilm.id}/Intros`);
    expect(intros.Items.map((i) => i.Type)).toEqual(['Trailer', 'Video']);
    expect(intros.Items[1]?.Id).toBe(INTRO);
    await typed('BaseItemDto', `/Items/${INTRO}`);
    const info = await typed<Playback>(
      'PlaybackInfoResponse',
      `/Items/${INTRO}/PlaybackInfo`,
      { method: 'POST', body: {} },
    );
    expect(info.MediaSources[0]?.Id).toBe(INTRO);
    const stream = await call('GET', `/Videos/${INTRO}/stream?static=true`, {
      headers: { range: 'bytes=0-9' },
    });
    expect(stream.statusCode).toBe(206);
    const report = await call('POST', '/Sessions/Playing/Stopped', {
      body: { ItemId: INTRO, PositionTicks: 1 },
    });
    expect(report.statusCode).toBe(204);
    for (const url of [
      '/Items?Recursive=true',
      '/UserItems/Resume',
      '/Items?Recursive=true&SearchTerm=Vorspann',
    ]) {
      expect((await items(url)).Items.map((i) => i.Id)).not.toContain(INTRO);
    }
    server.ctx.store.users.update(server.admin.id, {
      preferences: JSON.stringify({ introBeforePlay: 'off' }),
    });
    const without = await items(`/Items/${kidsFilm.id}/Intros`);
    expect(without.Items.map((i) => i.Id)).not.toContain(INTRO);
  });
});

describe('Bilder', () => {
  it('liefert sie ohne Anmeldung, verkleinert und mit ETag', async () => {
    const { film, movies } = server.ids;
    const url = `/Items/${film.id}/Images/Primary?tag=film-poster&fillWidth=100&fillHeight=150&quality=80&format=Jpg`;
    const image = await call('GET', url, { token: null });
    expect(image.statusCode, image.body).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.headers['cache-control']).toContain('immutable');
    const again = await call('GET', url, {
      token: null,
      headers: { 'if-none-match': String(image.headers.etag) },
    });
    expect(again.statusCode).toBe(304);
    for (const other of [
      `/Items/${film.id}/Images/Backdrop/0`,
      `/Items/${film.id}/Images/Logo?maxWidth=50`,
      // Mit Kinderkonten gibt es Bibliotheksbilder ohne Anmeldung nur mit Kennung.
      `/Items/${movies.id}/Images/Primary?tag=film-backdrop`,
    ]) {
      expect(
        (await call('GET', other, { token: null })).statusCode,
        other,
      ).toBe(200);
    }
    expect(
      (await call('GET', `/Items/${film.id}/Images/Banner`, { token: null }))
        .statusCode,
    ).toBe(404);
    expect((await call('GET', '/UserImage', { token: null })).statusCode).toBe(
      404,
    );
    await typed('ImageInfo[]', `/Items/${film.id}/Images`);
  });
});

describe('Kinderkonto', () => {
  it('sieht nichts über seiner Grenze, auch nicht per Direktzugriff', async () => {
    const { adult, adultFile, trailer, movies } = server.ids;
    const options = { token: kidToken };
    const list = await items('/Items?Recursive=true', options);
    expect(names(list)).not.toContain('Nachtstück');
    expect(names(list)).not.toContain('Der Anfang');
    expect(names(list)).toContain('Kinderstunde');
    const search = await items(
      '/Items?Recursive=true&SearchTerm=Nacht',
      options,
    );
    expect(search.TotalRecordCount).toBe(0);
    expect(
      (await items(`/Items?Ids=${adult.id},${trailer.id}`, options))
        .TotalRecordCount,
    ).toBe(0);
    await items(`/Items?ParentId=${movies.id}`, options);
    const person = await call('GET', '/Persons/Nur%20Erwachsen', options);
    expect(person.statusCode).toBe(404);
    const blocked: ['GET' | 'POST', string][] = [
      ['GET', `/Items/${adult.id}`],
      ['GET', `/Items/${adultFile.id}`],
      ['GET', `/Items/${trailer.id}`],
      ['GET', `/Items/${adult.id}/Similar`],
      ['GET', `/Items/${adult.id}/LocalTrailers`],
      ['GET', `/Items/${adult.id}/Images`],
      ['GET', `/Items/${adult.id}/PlaybackInfo`],
      ['POST', `/Items/${adult.id}/PlaybackInfo`],
      ['GET', `/Videos/${adult.id}/stream?static=true`],
      ['GET', `/Videos/${trailer.id}/stream?static=true`],
      ['GET', `/Items/${adult.id}/Download`],
      ['GET', `/Videos/${adult.id}/${adult.id}/Subtitles/2/0/Stream.vtt`],
      ['GET', `/Videos/${adult.id}/Trickplay/320/0.jpg`],
      ['GET', `/MediaSegments/${adult.id}`],
      ['POST', `/UserFavoriteItems/${adult.id}`],
      ['POST', `/UserPlayedItems/${adult.id}`],
    ];
    for (const [method, url] of blocked) {
      const response = await call(method, url, options);
      expect(response.statusCode, `${method} ${url}`).toBe(404);
    }
    // Eine fremde Datei lässt sich nicht über einen erlaubten Titel holen.
    const smuggled = await call(
      'GET',
      `/Videos/${server.ids.kidsFilm.id}/stream?static=true&mediaSourceId=${adultFile.id}`,
      options,
    );
    expect(smuggled.statusCode).toBe(404);
  });
});
