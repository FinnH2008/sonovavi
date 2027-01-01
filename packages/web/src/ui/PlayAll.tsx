import type { CardItem } from '@sonovavi/core/browser';
import { useState } from 'react';
import { startQueue } from '../lib/queue.js';
import { Button } from './Button.js';
import { toast, toastError } from './toast.js';

/** „Alle abspielen“ und „Zufällig“; die Titel werden erst beim Drücken geholt. */
export function PlayAll({
  name,
  load,
  size = 'normal',
  primary = false,
  disabled = false,
}: {
  name: string;
  load: () => Promise<readonly CardItem[]>;
  size?: 'normal' | 'large';
  primary?: boolean;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const play = async (shuffle: boolean) => {
    setBusy(true);
    try {
      const items = await load();
      if (items.length) startQueue(name, items, { shuffle });
      else toast('Hier gibt es nichts zum Abspielen.');
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        kind={primary ? 'primary' : 'quiet'}
        size={size}
        icon="play"
        disabled={disabled || busy}
        data-zuerst={primary ? '' : undefined}
        onClick={() => {
          void play(false);
        }}
      >
        Alle abspielen
      </Button>
      <Button
        size={size}
        icon="shuffle"
        disabled={disabled || busy}
        onClick={() => {
          void play(true);
        }}
      >
        Zufällig
      </Button>
    </>
  );
}
