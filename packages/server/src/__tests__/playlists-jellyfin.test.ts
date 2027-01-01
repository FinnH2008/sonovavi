import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schemaErrors } from '../../../jellyfin/src/__tests__/sdk-schema.js';
import { jellyfinServer, type JellyfinServer } from './jellyfin-helpers.js';

let server: JellyfinServer;
let token: string;
let kidToken: string;

beforeAll(async () => {
  server = await jellyfinServer();
  token = await server.login('Chefin');
  kidToken = await server.login('Kind', 'geraet-kind');
}, 120_000);
afterAll(() => server.close());

function call(
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  options: { body?: object; token?: string } = {},
) {
  return server.app.inject({
    method,
    url,
    headers: { 'x-emby-token': options.token ?? token },
    ...(options.body && { payload: options.body }),
  });
}

interface Items {
  Items: {
    Id: string;
    Name: string;
    Type: string;
    PlaylistItemId?: string;
    ImageTags?: Record<string, string>;
  }[];
  TotalRecordCount: number;
}

async function items(url: string): Promise<Items> {
  const response = await call('GET', url);
  expect(response.statusCode, `${url} ${response.body}`).toBe(200);
  const body = response.json<Items>();
  expect(schemaErrors('BaseItemDtoQueryResult', body), url).toEqual([]);
  return body;
}
const names = (result: Items) => result.Items.map((item) => item.Name);

describe('Wiedergabelisten für Jellyfin-Apps', () => {
  it('legt an, zeigt, verschiebt, entfernt und löscht', async () => {
    const { film, kidsFilm, series } = server.ids;
    const made = await call('POST', '/Playlists', {
      body: {
        Name: 'Abend',
        Ids: [film.id, kidsFilm.id],
        UserId: server.admin.id,
        MediaType: 'Video',
      },
    });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json<{ Id: string }>().Id;
    const base = `/Playlists/${id}`;

    const views = await items('/UserViews');
    const view = views.Items.find((v) => v.Name === 'Wiedergabelisten');
    const listed = await items(`/Items?parentId=${view?.Id}`);
    expect(listed.Items[0]).toMatchObject({ Id: id, Type: 'Playlist' });
    expect(listed.Items[0]?.ImageTags?.Primary).toBeTruthy();
    expect(
      names(await items('/Items?includeItemTypes=Playlist&recursive=true')),
    ).toEqual(['Abend']);
    expect((await call('GET', `/Items/${id}`)).json()).toMatchObject({
      Type: 'Playlist',
      ChildCount: 2,
    });
    const picture = await server.app.inject(`/Items/${id}/Images/Primary`);
    expect(picture.statusCode).toBe(200);

    const added = await call(
      'POST',
      `${base}/Items?ids=${series.id},${film.id}`,
    );
    expect(added.statusCode, added.body).toBe(204);
    let list = await items(`${base}/Items`);
    expect(names(list)).toEqual([
      'Der Anfang',
      'Kinderstunde',
      'Folge 1',
      'Folge 2',
      'Der Anfang',
    ]);
    expect(new Set(list.Items.map((i) => i.PlaylistItemId)).size).toBe(5);
    expect((await items(`/Items?parentId=${id}`)).TotalRecordCount).toBe(5);

    const last = list.Items[4]?.PlaylistItemId;
    const moved = await call('POST', `${base}/Items/${last}/Move/1`);
    expect(moved.statusCode, moved.body).toBe(204);
    list = await items(`${base}/Items`);
    expect(list.Items[1]?.PlaylistItemId).toBe(last);
    await call('DELETE', `${base}/Items?entryIds=${last}`);
    expect((await items(`${base}/Items`)).TotalRecordCount).toBe(4);

    expect((await call('GET', base)).json()).toMatchObject({
      OpenAccess: false,
    });
    await call('POST', base, { body: { Name: 'Nacht' } });
    expect((await call('GET', `/Items/${id}`)).json()).toMatchObject({
      Name: 'Nacht',
    });

    const foreign = { token: kidToken };
    for (const [method, url] of [
      ['GET', `${base}/Items`],
      ['POST', `${base}/Items?ids=${kidsFilm.id}`],
      ['DELETE', `${base}/Items?entryIds=${last}`],
      ['GET', `/Items/${id}`],
    ] as const) {
      expect((await call(method, url, foreign)).statusCode, url).toBe(404);
    }
    expect((await call('DELETE', `/Items/${id}`, foreign)).statusCode).toBe(
      501,
    );

    expect((await call('DELETE', `/Items/${id}`)).statusCode).toBe(204);
    expect((await call('GET', `${base}/Items`)).statusCode).toBe(404);
    expect(names(await items('/UserViews'))).not.toContain('Wiedergabelisten');
  });

  it('nimmt für Kinder nur Freigegebenes auf', async () => {
    const { adult, kidsFilm } = server.ids;
    const made = await call('POST', '/Playlists', {
      token: kidToken,
      body: { Name: 'Kinder', Ids: [adult.id, kidsFilm.id] },
    });
    const id = made.json<{ Id: string }>().Id;
    const list = await call('GET', `/Playlists/${id}/Items`, {
      token: kidToken,
    });
    expect(names(list.json<Items>())).toEqual(['Kinderstunde']);
    expect((await call('GET', `/Playlists/${id}/Items`)).statusCode).toBe(404);
  });
});
