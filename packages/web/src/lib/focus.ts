import { useEffect } from 'react';

/**
 * Räumliche Steuerung wie auf dem Fernseher: Pfeiltasten, Fernbedienung und
 * Gamepad wandern zum nächstgelegenen Element. Die Browser können das nicht
 * von sich aus, und eine Liste von Nachbarn je Seite wäre kaum zu pflegen;
 * deshalb entscheidet allein die Lage auf dem Bildschirm.
 */
export type Direction = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

const memory = new WeakMap<Element, HTMLElement>();

function visible(element: HTMLElement): boolean {
  if (element.closest('[inert], [hidden]')) return false;
  return element.checkVisibility?.({ visibilityProperty: true }) ?? true;
}

function scope(): ParentNode {
  const layers = document.querySelectorAll('[data-ebene]');
  return layers[layers.length - 1] ?? document;
}

function candidates(): HTMLElement[] {
  return [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.tabIndex >= 0 && visible(element),
  );
}

export function focusElement(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  const row = element.closest<HTMLElement>('[data-reihe]');
  if (row) {
    const box = element.getBoundingClientRect();
    const frame = row.getBoundingClientRect();
    const margin = Math.min(140, frame.width * 0.12);
    if (box.left < frame.left + margin)
      row.scrollBy({
        left: box.left - frame.left - margin,
        behavior: 'smooth',
      });
    else if (box.right > frame.right - margin)
      row.scrollBy({
        left: box.right - frame.right + margin,
        behavior: 'smooth',
      });
  }
  const anchor = element.closest<HTMLElement>('[data-anker]') ?? element;
  anchor.scrollIntoView({
    block: anchor === element ? 'nearest' : 'center',
    inline: 'nearest',
    behavior: 'smooth',
  });
}

/** Abstand in Blickrichtung, quer dazu bestraft. */
function distance(from: DOMRect, to: DOMRect, direction: Direction): number {
  const horizontal = direction === 'left' || direction === 'right';
  const forward =
    direction === 'right'
      ? to.left - from.right
      : direction === 'left'
        ? from.left - to.right
        : direction === 'down'
          ? to.top - from.bottom
          : from.top - to.bottom;
  const size = horizontal
    ? Math.min(from.width, to.width)
    : Math.min(from.height, to.height);
  if (forward < -size * 0.5) return Infinity;
  const fromCentre = horizontal
    ? from.top + from.height / 2
    : from.left + from.width / 2;
  const [start, end] = horizontal ? [to.top, to.bottom] : [to.left, to.right];
  const aside = Math.max(0, start - fromCentre, fromCentre - end);
  if (horizontal && aside > from.height) return Infinity;
  const centre = horizontal
    ? Math.abs(to.top + to.height / 2 - fromCentre)
    : Math.abs(to.left + to.width / 2 - fromCentre);
  return Math.max(0, forward) + aside * 2.4 + centre * 0.12;
}

export function moveFocus(direction: Direction): boolean {
  const list = candidates();
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !list.includes(active)) {
    const preferred =
      scope().querySelector<HTMLElement>('[data-zuerst]') ??
      list.find((e) => {
        const box = e.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= window.innerHeight;
      });
    if (preferred) focusElement(preferred);
    return Boolean(preferred);
  }
  const from = active.getBoundingClientRect();
  const row = active.closest('[data-reihe]');
  let best: HTMLElement | undefined;
  let bestDistance = Infinity;
  for (const element of list) {
    if (element === active) continue;
    // Innerhalb einer Reihe führen links und rechts nie aus ihr heraus.
    if (
      row &&
      (direction === 'left' || direction === 'right') &&
      !row.contains(element)
    )
      continue;
    const value = distance(from, element.getBoundingClientRect(), direction);
    if (value < bestDistance) {
      best = element;
      bestDistance = value;
    }
  }
  if (!best) return false;
  // Kommt man in eine Reihe zurück, wartet dort der zuletzt gewählte Titel.
  const targetRow = best.closest('[data-reihe]');
  if (targetRow && targetRow !== row) {
    const last = memory.get(targetRow);
    if (last?.isConnected && visible(last)) best = last;
  }
  focusElement(best);
  return true;
}

const KEYS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

function editing(target: EventTarget | null, direction: Direction): boolean {
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
    return true;
  if (!(target instanceof HTMLInputElement)) return false;
  if (['checkbox', 'radio', 'button'].includes(target.type)) return false;
  if (target.type === 'range' || target.type === 'time')
    return direction === 'left' || direction === 'right';
  return direction === 'left' || direction === 'right';
}

/** Schließt Dialoge von oben nach unten, sonst geht es eine Seite zurück. */
const backHandlers: (() => boolean)[] = [];
export function useBackHandler(handler: () => boolean, active = true): void {
  useEffect(() => {
    if (!active) return;
    backHandlers.push(handler);
    return () => {
      const at = backHandlers.lastIndexOf(handler);
      if (at >= 0) backHandlers.splice(at, 1);
    };
  }, [handler, active]);
}
export function pressBack(): boolean {
  for (let i = backHandlers.length - 1; i >= 0; i -= 1)
    if (backHandlers[i]?.()) return true;
  return false;
}

export function startFocusEngine(onBack: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return;
    if (document.querySelector('[data-eigene-tasten]')) return;
    const direction = KEYS[event.key];
    if (direction) {
      if (editing(event.target, direction)) return;
      if (moveFocus(direction)) event.preventDefault();
      return;
    }
    if (event.key === 'Escape' || event.key === 'GoBack') {
      event.preventDefault();
      if (!pressBack()) onBack();
    }
  };
  const onFocus = (event: FocusEvent) => {
    const element = event.target;
    if (!(element instanceof HTMLElement)) return;
    const row = element.closest('[data-reihe]');
    if (row) memory.set(row, element);
  };
  window.addEventListener('keydown', onKey);
  document.addEventListener('focusin', onFocus);
  const stopPad = startGamepad(onBack);
  return () => {
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('focusin', onFocus);
    stopPad();
  };
}

function startGamepad(onBack: () => void): () => void {
  let frame = 0;
  let held = '';
  let repeatAt = 0;
  const step = (now: number) => {
    const pad = navigator.getGamepads().find((p) => p?.connected);
    if (!pad) {
      frame = 0;
      return;
    }
    const down = (i: number) => pad.buttons[i]?.pressed ?? false;
    const x = pad.axes[0] ?? 0;
    const y = pad.axes[1] ?? 0;
    const action = down(0)
      ? 'Enter'
      : down(1)
        ? 'Escape'
        : down(9)
          ? ' '
          : down(12) || y < -0.6
            ? 'ArrowUp'
            : down(13) || y > 0.6
              ? 'ArrowDown'
              : down(14) || x < -0.6
                ? 'ArrowLeft'
                : down(15) || x > 0.6
                  ? 'ArrowRight'
                  : '';
    const fresh = action !== held;
    const repeats = action.startsWith('Arrow') && now >= repeatAt;
    if (action && (fresh || repeats)) {
      repeatAt = now + (fresh ? 380 : 110);
      const target = document.activeElement ?? document.body;
      const event = new KeyboardEvent('keydown', {
        key: action,
        bubbles: true,
        cancelable: true,
      });
      // Künstliche Tastendrücke lösen von selbst keinen Klick aus.
      if (target.dispatchEvent(event)) {
        if (action === 'Enter' && target instanceof HTMLElement) target.click();
      }
      if (action === 'Escape' && !event.defaultPrevented) onBack();
    }
    held = action;
    frame = requestAnimationFrame(step);
  };
  const start = () => {
    if (!frame) frame = requestAnimationFrame(step);
  };
  window.addEventListener('gamepadconnected', start);
  return () => {
    window.removeEventListener('gamepadconnected', start);
    cancelAnimationFrame(frame);
  };
}
