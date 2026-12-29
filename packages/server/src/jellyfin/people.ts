/** Personen als Jellyfin-Titel, gefiltert nach dem, was jemand sehen darf. */
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';
import type { PersonRow, Viewer } from '@sonovavi/db';
import { isoDay, personImageTag, toNamedItem } from '@sonovavi/jellyfin';
import type { AppContext } from '../context.js';

/** Kinderkonten sehen nur Menschen aus Titeln, die sie sehen dürfen. */
export function personVisible(
  ctx: AppContext,
  personId: string,
  viewer: Viewer,
): boolean {
  if (viewer.maxAge === null && viewer.libraryIds === null) return true;
  return ctx.store.items.count({ personIds: [personId] }, viewer) > 0;
}

export function matchingPeople(
  ctx: AppContext,
  viewer: Viewer,
  search: string,
): PersonRow[] {
  return ctx.store.items
    .searchPeople(search, 500)
    .filter((person) => personVisible(ctx, person.id, viewer));
}

export function personItem(ctx: AppContext, person: PersonRow): BaseItemDto {
  const tag = personImageTag(person);
  const born = isoDay(person.birthday);
  const died = isoDay(person.deathday);
  return {
    ...toNamedItem({
      id: person.id,
      name: person.name,
      serverId: ctx.serverId,
      kind: 'Person',
    }),
    ...(tag && { ImageTags: { Primary: tag } }),
    ...(person.biography && { Overview: person.biography }),
    ...(born && {
      PremiereDate: born,
      ProductionYear: Number(born.slice(0, 4)),
    }),
    ...(died && { EndDate: died }),
    ...(person.birthplace && { ProductionLocations: [person.birthplace] }),
    ...(person.tmdb_id && { ProviderIds: { Tmdb: person.tmdb_id } }),
  };
}

export const personItems = (
  ctx: AppContext,
  people: readonly PersonRow[],
): BaseItemDto[] => people.map((person) => personItem(ctx, person));
