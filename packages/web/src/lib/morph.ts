/**
 * Welches Plakat sich beim Seitenwechsel in das große Bild verwandelt. Ein
 * Name darf je Seite nur einmal vorkommen, deshalb merken wir uns die eine
 * angeklickte Karte statt allen Karten einen Namen zu geben.
 */
let claimed: { key: string; itemId: string } | undefined;

export function claimMorph(
  key: string,
  itemId: string,
  element: Element | null,
): void {
  for (const other of document.querySelectorAll<HTMLElement>(
    '[style*="view-transition-name"]',
  ))
    other.style.viewTransitionName = '';
  claimed = { key, itemId };
  if (element instanceof HTMLElement)
    element.style.viewTransitionName = 'titelbild';
}

export const morphName = (key: string): string | undefined =>
  claimed?.key === key ? 'titelbild' : undefined;

export const cameFrom = (itemId: string): boolean => claimed?.itemId === itemId;

export const lastCard = (): string | undefined => claimed?.key;
