import { useEffect, useRef, useState } from 'react';
import { useAppState } from '../lib/session.js';
import { Icon } from '../ui/Icon.js';
import { drawIntro, INTRO_SECONDS } from './film.js';
import './intro.css';

/**
 * Spielt den Vorspann über allem. Das Bild folgt der Uhr des Tons, damit der
 * Einschlag sitzt; verweigert der Browser den Ton (vor der ersten Berührung
 * üblich), läuft er stumm weiter und bietet an, ihn einzuschalten.
 */
export function Intro({
  sound,
  onOpen,
  onDone,
}: {
  sound: boolean;
  /** Die Blende geht auf: Darunter sollte jetzt etwas zu sehen sein. */
  onOpen?: () => void;
  onDone: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const time = useRef(0);
  const [blocked, setBlocked] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { data: state } = useAppState();
  const name = state?.appName ?? 'Sonovavi';
  const callbacks = useRef({ onOpen, onDone });
  useEffect(() => {
    callbacks.current = { onOpen, onDone };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      callbacks.current.onDone();
      return;
    }
    const audio = audioRef.current;
    let frame = 0;
    let last = 0;
    let opened = false;
    let stopped = false;

    const resize = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      // Mehr als 1440 Zeilen sieht hier niemand, kostet aber Bilder.
      const limit = Math.min(1, 2560 / (window.innerWidth * scale));
      canvas.width = Math.round(window.innerWidth * scale * limit);
      canvas.height = Math.round(window.innerHeight * scale * limit);
    };
    resize();
    window.addEventListener('resize', resize);

    const step = (now: number) => {
      if (stopped) return;
      const delta = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      time.current += delta;
      if (audio && !audio.paused && audio.currentTime > 0) {
        const drift = audio.currentTime - time.current;
        // Sanft nachziehen, nur bei großem Abstand springen.
        time.current += Math.abs(drift) > 0.25 ? drift : drift * 0.12;
      }
      const t = Math.min(INTRO_SECONDS, time.current);
      drawIntro(context, canvas.width, canvas.height, t, { name, opens: true });
      if (!opened && t > 4.4) {
        opened = true;
        callbacks.current.onOpen?.();
      }
      if (t >= INTRO_SECONDS - 0.05) {
        callbacks.current.onDone();
        return;
      }
      frame = requestAnimationFrame(step);
    };

    const start = async () => {
      // Ohne geladene Schrift stünde der Name in einer Ersatzschrift da.
      await Promise.race([
        document.fonts.load('expanded 800 100px "Archivo Variable"', name),
        new Promise((resolve) => setTimeout(resolve, 900)),
      ]).catch(() => undefined);
      if (stopped) return;
      if (sound && audio) {
        audio.volume = 0.85;
        await audio.play().catch(() => {
          setBlocked(true);
        });
      }
      if (!stopped) frame = requestAnimationFrame(step);
    };
    void start();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [name, sound]);

  const skip = () => {
    if (leaving) return;
    setLeaving(true);
    onOpen?.();
    setTimeout(() => {
      callbacks.current.onDone();
    }, 260);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (['Escape', 'Enter', ' ', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        skip();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  });

  return (
    <div
      className="vorspann"
      data-geht={leaving ? '' : undefined}
      data-eigene-tasten=""
      onClick={skip}
      role="presentation"
    >
      <canvas ref={canvasRef} />
      <audio ref={audioRef} preload="auto">
        <source src="/intro/intro.m4a" type="audio/mp4" />
        <source src="/intro/intro.ogg" type="audio/ogg" />
      </audio>
      {blocked && (
        <button
          type="button"
          className="vorspann-ton"
          onClick={(event) => {
            event.stopPropagation();
            const audio = audioRef.current;
            if (!audio) return;
            audio.currentTime = time.current;
            void audio.play().then(() => {
              setBlocked(false);
            });
          }}
        >
          <Icon name="mute" size={19} /> Ton an
        </button>
      )}
      <span className="sr-only">
        Vorspann läuft. Eine Taste überspringt ihn.
      </span>
    </div>
  );
}

const DAY_KEY = 'sonovavi.vorspann';

/** Soll der Vorspann beim Öffnen laufen? Höchstens einmal je Sitzung. */
export function introDue(mode: 'always' | 'daily' | 'off'): boolean {
  if (mode === 'off') return false;
  if (sessionStorage.getItem(DAY_KEY)) return false;
  return (
    mode === 'always' ||
    localStorage.getItem(DAY_KEY) !== new Date().toDateString()
  );
}
export function markIntroSeen(): void {
  sessionStorage.setItem(DAY_KEY, '1');
  localStorage.setItem(DAY_KEY, new Date().toDateString());
}
