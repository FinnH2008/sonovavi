import type { ImageKind, ItemType } from '@sonovavi/core';
import type { ImageRow } from '@sonovavi/db';

export type ImageTypeName =
  'Primary' | 'Backdrop' | 'Logo' | 'Thumb' | 'Banner';

/**
 * Welche unserer Bildarten hinter einem Jellyfin-Bildtyp steckt. Folgen und
 * Videos haben oft nur ein Szenenbild, das dann als Hauptbild dient.
 */
function kindsFor(
  type: ImageTypeName,
  itemType: ItemType,
): readonly ImageKind[] {
  switch (type) {
    case 'Primary':
      return itemType === 'episode' ||
        itemType === 'video' ||
        itemType === 'extra'
        ? ['poster', 'thumb', 'backdrop']
        : ['poster'];
    case 'Backdrop':
      return ['backdrop'];
    case 'Logo':
      return ['logo'];
    case 'Thumb':
      return ['thumb'];
    case 'Banner':
      return ['banner'];
  }
}

export function imagesOfType(
  images: readonly ImageRow[],
  type: ImageTypeName,
  itemType: ItemType,
): ImageRow[] {
  for (const kind of kindsFor(type, itemType)) {
    const found = images
      .filter((image) => image.kind === kind)
      .sort((a, b) => a.position - b.position);
    if (found.length) return found;
  }
  return [];
}

export function imageTypeFromName(name: string): ImageTypeName | undefined {
  const lower = name.toLowerCase();
  return (['Primary', 'Backdrop', 'Logo', 'Thumb', 'Banner'] as const).find(
    (type) => type.toLowerCase() === lower,
  );
}
