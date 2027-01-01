import type { AdminStatus, NowPlaying } from '@sonovavi/core/browser';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, sized } from '../../lib/api.js';
import { bytes, episodeLabel, timecode } from '../../lib/format.js';
import { keys, useAdminStatus } from '../../lib/queries.js';
import { Link } from '../../lib/router.js';
import { Button } from '../../ui/Button.js';
import { Dialog, Field } from '../../ui/controls.js';
import { Icon } from '../../ui/Icon.js';
import { Lichtspur } from '../../ui/Lichtspur.js';
import { toast, toastError } from '../../ui/toast.js';
import { useLiveStatus } from './Einlesen.js';
import { Laden } from './gemeinsam.js';

const METHOD: Record<NowPlaying['method'], string> = {
  direct: 'Originaldatei, unverändert',
  remux: 'Neu verpackt, Bild unverändert',
  transcode: 'Wird umgerechnet',
};

const HARDWARE: Record<string, string> = {
  h264_vaapi: 'Grafikchip (VAAPI)',
  h264_qsv: 'Intel Quick Sync',
  h264_nvenc: 'NVIDIA-Grafikkarte (NVENC)',
  libx264: 'Keine, der Prozessor rechnet allein',
};

export default function Betrieb() {
  const { data: status, error, refetch } = useAdminStatus();
  useLiveStatus();

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Gerade im Saal</h2>
      </header>
      {!status ? (
        <Laden error={error} retry={refetch} />
      ) : (
        <>
          {status.playing.length === 0 ? (
            <p className="verwaltung-leise">
              Niemand schaut gerade. Sobald jemand abspielt, steht es hier.
            </p>
          ) : (
            <ul className="verwaltung-laeuft">
              {status.playing.map((entry) => (
                <Vorstellung key={entry.sessionId} entry={entry} />
              ))}
            </ul>
          )}
          <Zahlen status={status} />
          <Speicher storage={status.storage} />
          <section className="verwaltung-gruppe">
            <h2>Technik</h2>
            <dl className="verwaltung-daten">
              <div>
                <dt>Beschleunigung beim Umrechnen</dt>
                <dd>{HARDWARE[status.hwaccel] ?? status.hwaccel}</dd>
              </div>
              <div>
                <dt>ffmpeg</dt>
                <dd>{status.ffmpeg || 'nicht gefunden'}</dd>
              </div>
            </dl>
          </section>
        </>
      )}
    </>
  );
}

function Vorstellung({ entry }: { entry: NowPlaying }) {
  const { item } = entry;
  const image = item.images.thumb ?? item.images.backdrop ?? item.images.poster;
  const share = entry.durationMs
    ? Math.min(1, entry.positionMs / entry.durationMs)
    : 0;
  return (
    <li>
      <Link to={`/titel/${item.id}`} className="verwaltung-szene">
        <span style={{ background: item.colors[1] ?? 'var(--saal-hell)' }}>
          {image && <img src={sized(image.url, 360)} alt="" />}
          {entry.paused && (
            <i>
              <Icon name="pause" size={26} />
            </i>
          )}
        </span>
        <span className="sr-only">{item.title} ansehen</span>
      </Link>
      <div>
        <h3>{item.seriesTitle ?? item.title}</h3>
        {item.type === 'episode' && <p>{episodeLabel(item)}</p>}
        <p className="verwaltung-wer">
          <i style={{ background: entry.userColor }} aria-hidden="true" />
          {entry.userName} · {entry.device} · {entry.client}
        </p>
        {item.light ? (
          <Lichtspur
            light={item.light}
            progress={share}
            className="verwaltung-fortschritt"
          />
        ) : (
          <span className="verwaltung-fortschritt verwaltung-balken">
            <i style={{ width: `${String(share * 100)}%` }} />
          </span>
        )}
        <p>
          {entry.paused ? 'Angehalten bei ' : ''}
          {timecode(entry.positionMs)} von {timecode(entry.durationMs)}
        </p>
        <p className="verwaltung-art">
          {entry.remote ? 'Unterwegs' : 'Im Heimnetz'} · {METHOD[entry.method]}
        </p>
        {entry.reasons.length > 0 && (
          <ul className="verwaltung-gruende">
            {entry.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        <Beenden entry={entry} />
      </div>
    </li>
  );
}

function Beenden({ entry }: { entry: NowPlaying }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    setBusy(true);
    try {
      const { notified } = await api.post<{ notified: boolean }>(
        '/admin/playing/stop',
        {
          userId: entry.userId,
          sessionId: entry.sessionId,
          ...(message.trim() && { message: message.trim() }),
        },
      );
      toast(
        notified
          ? 'Wiedergabe beendet.'
          : 'Die App ist nicht erreichbar. Eine Umwandlung ist beendet, eine Originaldatei spielt sie vielleicht weiter.',
      );
      setOpen(false);
      await client.invalidateQueries({ queryKey: keys.adminStatus });
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Button
        size="small"
        onClick={() => {
          setMessage('');
          setOpen(true);
        }}
      >
        Beenden
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={`Wiedergabe von ${entry.userName} beenden?`}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void stop();
          }}
        >
          <Field label="Nachricht (freiwillig)">
            <input
              value={message}
              maxLength={200}
              onChange={(event) => {
                setMessage(event.target.value);
              }}
            />
          </Field>
          <div className="dialog-knoepfe">
            <Button
              data-zuerst=""
              onClick={() => {
                setOpen(false);
              }}
            >
              Abbrechen
            </Button>
            <Button type="submit" kind="danger" disabled={busy}>
              Beenden
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

function Zahlen({ status }: { status: AdminStatus }) {
  const numbers = [
    ['Filme', status.counts.movies],
    ['Serien', status.counts.series],
    ['Folgen', status.counts.episodes],
    ['Videos', status.counts.videos],
    ['Zitate', status.quotes],
  ] as const;
  return (
    <section className="verwaltung-gruppe">
      <h2>In der Mediathek</h2>
      <dl className="verwaltung-zahlen">
        {numbers.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="breitwand">{value.toLocaleString('de-DE')}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Speicher({ storage }: { storage: AdminStatus['storage'] }) {
  const parts = [
    ['Datenbank', storage.database],
    ['Bilder', storage.images],
    ['Szenenbilder', storage.trickplay],
    ['Umgerechnetes (vorübergehend)', storage.transcodes],
  ] as const;
  const total = parts.reduce((sum, [, size]) => sum + size, 0);
  return (
    <section className="verwaltung-gruppe">
      <h2>Speicher: {bytes(total)}</h2>
      <div className="verwaltung-speicher" aria-hidden="true">
        {parts.map(([label, size]) => (
          <span key={label} style={{ flexGrow: size }} hidden={size === 0} />
        ))}
      </div>
      <ul className="verwaltung-legende">
        {parts.map(([label, size]) => (
          <li key={label}>
            <i aria-hidden="true" />
            {label}
            <strong>{bytes(size)}</strong>
          </li>
        ))}
      </ul>
      <p className="verwaltung-leise">
        So viel legt der Server selbst an. Deine Videos zählen nicht mit.
      </p>
    </section>
  );
}
