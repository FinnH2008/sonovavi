/** Gespeicherte Titel; läuft auch, wenn der Server nicht erreichbar ist. */
import { useEffect, useRef, useState } from 'react';
import { bytes, duration } from '../lib/format.js';
import {
  offlineSupported,
  rememberPosition,
  removeOffline,
  useOffline,
  type OfflineEntry,
} from '../lib/offline.js';
import { Page } from '../shell/Shell.js';
import { Button } from '../ui/Button.js';
import './offline.css';

export default function Offline({ onReconnect }: { onReconnect?: () => void }) {
  const { library } = useOffline();
  const [playing, setPlaying] = useState<string>();
  const entries = library?.entries ?? [];
  const chosen = entries.find((entry) => entry.key === playing);
  return (
    <Page
      title="Offline"
      lead={
        onReconnect
          ? 'Der Server ist nicht erreichbar. Gespeichertes läuft trotzdem.'
          : 'Auf diesem Gerät gespeichert. Beim Abmelden wird alles gelöscht.'
      }
      actions={
        onReconnect && (
          <Button icon="refresh" onClick={onReconnect}>
            Neu verbinden
          </Button>
        )
      }
    >
      <div className="offline">
        {!offlineSupported() && <p>Offline speichern geht nur über https.</p>}
        {chosen && <OfflinePlayer key={chosen.key} entry={chosen} />}
        {entries.length === 0 ? (
          <p>
            Noch nichts gespeichert. Auf der Seite eines Titels unter
            „Herunterladen“ geht es.
          </p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.key}>
                <div>
                  <strong>{entry.title}</strong>
                  <small>
                    {[
                      entry.label,
                      duration(entry.durationMs),
                      bytes(entry.size),
                    ].join(' · ')}
                  </small>
                </div>
                <Button
                  size="small"
                  icon="play"
                  kind="primary"
                  onClick={() => {
                    setPlaying(entry.key);
                  }}
                >
                  Abspielen
                </Button>
                <Button
                  size="small"
                  icon="trash"
                  onClick={() => {
                    void removeOffline(entry.key);
                  }}
                >
                  Entfernen
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}

function OfflinePlayer({ entry }: { entry: OfflineEntry }) {
  const video = useRef<HTMLVideoElement>(null);
  const start = useRef(entry.positionMs);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let saved = 0;
    let begun = false;
    const save = () => {
      if (!begun) return;
      saved = Date.now();
      rememberPosition(entry.key, element.currentTime * 1000);
    };
    const onPlaying = () => {
      begun = true;
    };
    const onTime = () => {
      if (!element.paused && Date.now() - saved > 5000) save();
    };
    const onLoaded = () => {
      // Kurz vor Schluss beginnt es wieder von vorn.
      if (start.current < entry.durationMs * 0.95) {
        element.currentTime = start.current / 1000;
      }
      void element.play().catch(() => undefined);
    };
    element.addEventListener('loadedmetadata', onLoaded);
    element.addEventListener('playing', onPlaying);
    element.addEventListener('timeupdate', onTime);
    element.addEventListener('pause', save);
    element.addEventListener('seeked', save);
    element.src = `/offline/video/${entry.key}`;
    element.scrollIntoView({ block: 'nearest' });
    return () => {
      save();
      element.removeEventListener('loadedmetadata', onLoaded);
      element.removeEventListener('playing', onPlaying);
      element.removeEventListener('timeupdate', onTime);
      element.removeEventListener('pause', save);
      element.removeEventListener('seeked', save);
      element.removeAttribute('src');
      element.load();
    };
  }, [entry.key, entry.durationMs]);

  return (
    <video ref={video} controls playsInline aria-label={entry.title}>
      {entry.tracks.map((track) => (
        <track
          key={track.src}
          kind="subtitles"
          src={track.src}
          label={track.label}
          srcLang={track.language}
        />
      ))}
    </video>
  );
}
