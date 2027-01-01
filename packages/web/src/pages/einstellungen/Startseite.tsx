import type { HomeRow } from '@sonovavi/core/browser';
import { useEffect, useRef } from 'react';
import { useHome, useSaveHomeRows } from '../../lib/queries.js';
import { Button } from '../../ui/Button.js';
import { Switch } from '../../ui/controls.js';
import { toastError } from '../../ui/toast.js';

export function Startseite() {
  const { data, error } = useHome();
  const save = useSaveHomeRows();
  const rows = data?.rows ?? [];
  const pressed = useRef<HTMLElement | null>(null);

  // Beim Umsortieren verliert mancher Browser den Fokus des verschobenen Knopfs.
  useEffect(() => {
    if (pressed.current?.isConnected)
      pressed.current.focus({ preventScroll: true });
    pressed.current = null;
  }, [data?.rows]);

  const store = (next: HomeRow[] | null) => {
    save.mutate(next, { onError: toastError });
  };
  const move = (index: number, step: number) => {
    const next = [...rows];
    const [row] = next.splice(index, 1);
    if (!row || index + step < 0 || index + step > next.length) return;
    next.splice(index + step, 0, row);
    store(next);
  };

  return (
    <section>
      <h2>Reihen der Startseite</h2>
      <p className="einstellungen-leise">
        Ordne die Reihen mit den Pfeilen und blende aus, was du nicht brauchst.
        Neue Reihen erscheinen unten.
      </p>
      {error && <p role="alert">{error.message}</p>}
      <ul className="einstellungen-reihen">
        {rows.map((row, index) => (
          <li key={row.id}>
            <Switch
              label={row.title}
              hint={row.empty ? 'Zurzeit leer' : undefined}
              checked={!row.hidden}
              onChange={(shown) => {
                store(
                  rows.map((entry) =>
                    entry.id === row.id ? { ...entry, hidden: !shown } : entry,
                  ),
                );
              }}
            />
            {([-1, 1] as const).map((step) => (
              <Button
                key={step}
                icon={step < 0 ? 'up' : 'down'}
                aria-label={`„${row.title}“ nach ${step < 0 ? 'oben' : 'unten'}`}
                // Nicht `disabled`: Der Fokus soll am Rand stehen bleiben.
                aria-disabled={index + step < 0 || index + step >= rows.length}
                onClick={(event) => {
                  pressed.current = event.currentTarget;
                  move(index, step);
                }}
              />
            ))}
          </li>
        ))}
      </ul>
      <Button
        icon="refresh"
        onClick={() => {
          store(null);
        }}
      >
        Standard wiederherstellen
      </Button>
    </section>
  );
}
