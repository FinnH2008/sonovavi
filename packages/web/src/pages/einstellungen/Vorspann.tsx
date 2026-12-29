import type { Preferences } from '@sonovavi/core/browser';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { drawIntro } from '../../intro/film.js';
import { Intro } from '../../intro/Intro.js';
import { useAppState, usePreferences } from '../../lib/session.js';
import { Button } from '../../ui/Button.js';
import { Choice, Switch } from '../../ui/controls.js';
import { useSavePreference } from './Wiedergabe.js';

/** Der Moment, in dem Zeichen und Name fertig im Licht stehen. */
const STILL_AT = 3.6;

const ON_START: { value: Preferences['introOnStart']; label: string }[] = [
  { value: 'always', label: 'Immer' },
  { value: 'daily', label: 'Einmal am Tag' },
  { value: 'off', label: 'Nie' },
];
const BEFORE_PLAY: { value: Preferences['introBeforePlay']; label: string }[] =
  [
    { value: 'always', label: 'Vor allem' },
    { value: 'movies', label: 'Nur vor Filmen' },
    { value: 'off', label: 'Nie' },
  ];
const TRAILERS = [0, 1, 2, 3].map((value) => ({
  value,
  label: value === 0 ? 'Keine' : String(value),
}));

function Preview({ onPlay }: { onPlay: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { data: state } = useAppState();
  const name = state?.appName ?? 'Sonovavi';
  useEffect(() => {
    let stopped = false;
    const draw = () => {
      const element = canvas.current;
      const context = element?.getContext('2d');
      if (!element || !context || stopped) return;
      drawIntro(context, element.width, element.height, STILL_AT, {
        name,
        opens: false,
      });
    };
    draw();
    // Die breite Schrift lädt womöglich erst nach dem ersten Zeichnen.
    void document.fonts
      .load('expanded 800 100px "Archivo Variable"', name)
      .then(draw);
    return () => {
      stopped = true;
    };
  }, [name]);
  return (
    <div className="vorschau">
      <canvas ref={canvas} width={1280} height={720} aria-hidden="true" />
      <Button kind="primary" icon="play" onClick={onPlay}>
        Vorspann abspielen
      </Button>
    </div>
  );
}

export function Vorspann() {
  const preferences = usePreferences();
  const save = useSavePreference();
  const [playing, setPlaying] = useState(false);
  const before = useRef<Element | null>(null);
  return (
    <>
      <Preview
        onPlay={() => {
          before.current = document.activeElement;
          setPlaying(true);
        }}
      />
      {playing &&
        createPortal(
          <Intro
            sound={preferences.introSound}
            onDone={() => {
              setPlaying(false);
              if (before.current instanceof HTMLElement) before.current.focus();
            }}
          />,
          document.body,
        )}

      <section>
        <h2>Beim Öffnen der App</h2>
        <Choice
          label="Beim Öffnen der App"
          options={ON_START}
          value={preferences.introOnStart}
          onChange={(introOnStart) => {
            save({ introOnStart });
          }}
        />
      </section>

      <section>
        <h2>Vor dem Abspielen, wie im Kino</h2>
        <Choice
          label="Vor dem Abspielen"
          options={BEFORE_PLAY}
          value={preferences.introBeforePlay}
          onChange={(introBeforePlay) => {
            save({ introBeforePlay });
          }}
        />
        <p className="einstellungen-leise">
          Gilt auch für die Jellyfin-Apps auf Fernseher und Handy. Sie bekommen
          den Vorspann als Video, sofern die App Vorfilme abspielen kann.
        </p>
      </section>

      <section>
        <h2>Trailer vor dem Film</h2>
        <Choice
          label="Trailer vor dem Film"
          options={TRAILERS}
          value={preferences.trailersBeforeMovie}
          onChange={(trailersBeforeMovie) => {
            save({ trailersBeforeMovie });
          }}
        />
        <p className="einstellungen-leise">
          Aus deiner eigenen Mediathek, zu Filmen, die dort liegen.
        </p>
      </section>

      <section>
        <Switch
          label="Ton zum Vorspann"
          checked={preferences.introSound}
          onChange={(introSound) => {
            save({ introSound });
          }}
        />
      </section>
    </>
  );
}
