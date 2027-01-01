import type { ApiPhoto } from '@sonovavi/core/browser';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { photoMoment, swipe } from '../lib/photos.js';
import { Button } from './Button.js';
import './fotobetrachter.css';

const SLIDE_MS = 5000;

/**
 * Ein Foto über den ganzen Bildschirm. Links und rechts blättern (Taste,
 * Fernbedienung, Wischen), Leertaste startet die Diashow.
 */
export function FotoBetrachter({
  photos,
  index,
  total,
  onIndex,
  onClose,
  onMore,
}: {
  photos: readonly ApiPhoto[];
  index: number;
  total: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  onMore: () => void;
}) {
  const photo = photos[index];
  const [playing, setPlaying] = useState(false);
  const [info, setInfo] = useState(false);
  const [shown, setShown] = useState('');
  const [broken, setBroken] = useState('');
  const layer = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);

  const go = (step: number) => {
    const next = index + step;
    if (photos[next]) onIndex(next);
    // Die Diashow beginnt am Ende wieder von vorn.
    else if (playing && next >= total) onIndex(0);
    else if (next > index && next < total) onMore();
  };
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    if (index >= photos.length - 6 && photos.length < total) onMore();
  }, [index, photos.length, total, onMore]);

  useEffect(() => {
    const next = photos[index + 1];
    if (next) new Image().src = next.preview;
  }, [photos, index]);

  const ready = photo && (shown === photo.id || broken === photo.id);
  useEffect(() => {
    if (!playing || !ready) return;
    const timer = setTimeout(() => {
      goRef.current(1);
    }, SLIDE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [playing, ready, index, photos.length]);

  // Während der Diashow soll der Bildschirm an bleiben (nur über https).
  useEffect(() => {
    if (!playing || !('wakeLock' in navigator)) return;
    const lock = navigator.wakeLock.request('screen').catch(() => undefined);
    return () => {
      void lock.then((held) => held?.release());
    };
  }, [playing]);

  useEffect(() => {
    const before = document.activeElement;
    stage.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, []);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const { key } = event;
      if (key === 'ArrowRight') goRef.current(1);
      else if (key === 'ArrowLeft') goRef.current(-1);
      else if (['Escape', 'GoBack', 'Backspace'].includes(key))
        closeRef.current();
      else if (key === ' ' || key === 'MediaPlayPause') setPlaying((on) => !on);
      else if (key === 'ArrowUp')
        layer.current
          ?.querySelector<HTMLElement>('.foto-leiste button')
          ?.focus();
      else if (key === 'ArrowDown') stage.current?.focus();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!photo) return null;

  const down = (event: PointerEvent) => {
    start.current = { x: event.clientX, y: event.clientY };
    swiped.current = false;
  };
  const up = (event: PointerEvent) => {
    if (!start.current) return;
    const move = swipe(
      event.clientX - start.current.x,
      event.clientY - start.current.y,
    );
    start.current = null;
    if (!move) return;
    swiped.current = true;
    if (move === 'close') onClose();
    else go(move === 'next' ? 1 : -1);
  };

  return createPortal(
    <div
      className="foto-betrachter"
      role="dialog"
      aria-modal="true"
      aria-label={photo.name}
      data-ebene=""
      data-eigene-tasten=""
      ref={layer}
    >
      <button
        type="button"
        ref={stage}
        className="foto-buehne"
        aria-label={playing ? 'Diashow anhalten' : 'Diashow starten'}
        onPointerDown={down}
        onPointerUp={up}
        onClick={() => {
          if (!swiped.current) setPlaying((on) => !on);
          swiped.current = false;
        }}
      >
        {broken === photo.id ? (
          <span>Für dieses Bild gibt es keine Vorschau.</span>
        ) : (
          <img
            key={photo.id}
            src={photo.preview}
            alt={photo.name}
            draggable={false}
            onLoad={() => {
              setShown(photo.id);
            }}
            onError={() => {
              setBroken(photo.id);
            }}
          />
        )}
      </button>

      <div className="foto-leiste">
        <Button icon="close" aria-label="Schließen" onClick={onClose} />
        <span className="foto-zaehler">
          {index + 1} / {total}
        </span>
        <Button
          icon={playing ? 'pause' : 'play'}
          onClick={() => {
            setPlaying((on) => !on);
          }}
        >
          Diashow
        </Button>
        <Button
          aria-pressed={info}
          onClick={() => {
            setInfo((on) => !on);
          }}
        >
          Info
        </Button>
      </div>

      <div className="foto-pfeile">
        <Button
          icon="back"
          aria-label="Vorheriges Foto"
          disabled={index === 0}
          onClick={() => {
            go(-1);
          }}
        />
        <Button
          icon="next"
          aria-label="Nächstes Foto"
          disabled={index >= total - 1}
          onClick={() => {
            go(1);
          }}
        />
      </div>

      {info && (
        <dl className="foto-info">
          <dt>Aufgenommen</dt>
          <dd>{photoMoment(photo.takenAt)}</dd>
          <dt>Datei</dt>
          <dd>{photo.name}</dd>
          {photo.album && (
            <>
              <dt>Album</dt>
              <dd>{photo.album}</dd>
            </>
          )}
          {photo.camera && (
            <>
              <dt>Kamera</dt>
              <dd>{photo.camera}</dd>
            </>
          )}
          {photo.location && (
            <>
              <dt>Ort</dt>
              <dd>
                {photo.location.latitude.toFixed(5)},{' '}
                {photo.location.longitude.toFixed(5)}
              </dd>
            </>
          )}
          {photo.original && (
            <>
              <dt>Original</dt>
              <dd>
                <a href={photo.original} download={photo.name}>
                  Herunterladen
                </a>
              </dd>
            </>
          )}
        </dl>
      )}
    </div>,
    document.body,
  );
}
