import type {
  ApiChannel,
  ApiGuide,
  ApiProgram,
  ApiRecording,
  ApiRecordings,
} from '@sonovavi/core/browser';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { clock, date } from '../lib/format.js';
import { navigate } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { Button } from '../ui/Button.js';
import { Choice, Dialog, Field } from '../ui/controls.js';
import { toast, toastError } from '../ui/toast.js';
import './livetv.css';

type View = 'sender' | 'programm' | 'aufnahmen';
const HOURS = 3;
const PAGE = 40;

const span = (program: { startMs: number; endMs: number }) =>
  `${clock(program.startMs)} – ${clock(program.endMs)}`;

const watch = (channelId: string) => {
  navigate(`/livetv/sender/${channelId}`);
};

interface Picked {
  channel: { id: string; name: string };
  program: ApiProgram;
}

export default function LiveTv() {
  // Bleibt beim Zurückkommen vom Sender stehen.
  const [view, setView] = useState<View>(
    () => (sessionStorage.getItem('livetv') as View | null) ?? 'sender',
  );
  const [picked, setPicked] = useState<Picked>();
  return (
    <Page title="Live-TV">
      <div className="livetv">
        <Choice
          label="Ansicht"
          options={[
            { value: 'sender', label: 'Sender' },
            { value: 'programm', label: 'Programm' },
            { value: 'aufnahmen', label: 'Aufnahmen' },
          ]}
          value={view}
          onChange={(next: View) => {
            sessionStorage.setItem('livetv', next);
            setView(next);
          }}
        />
        {view === 'sender' && <Channels onPick={setPicked} />}
        {view === 'programm' && <Guide onPick={setPicked} />}
        {view === 'aufnahmen' && <Recordings />}
      </div>
      <ProgramDialog
        picked={picked}
        onClose={() => {
          setPicked(undefined);
        }}
      />
    </Page>
  );
}

function Channels({ onPick }: { onPick: (picked: Picked) => void }) {
  const [search, setSearch] = useState('');
  const { data, error } = useQuery({
    queryKey: ['livetv', 'channels'],
    queryFn: () => api.get<ApiChannel[]>('/livetv/channels'),
    refetchInterval: 60_000,
  });
  if (error)
    return (
      <Empty icon="refresh" title="Kein Empfang">
        {error.message}
      </Empty>
    );
  if (!data) return <div className="seite-laedt" />;
  if (!data.length)
    return (
      <Empty icon="tv" title="Noch keine Sender">
        Quellen richtet die Verwaltung unter „Live-TV“ ein.
      </Empty>
    );
  const wanted = search.trim().toLowerCase();
  const found = data.filter((channel) =>
    `${channel.name} ${channel.group ?? ''} ${channel.now?.title ?? ''}`
      .toLowerCase()
      .includes(wanted),
  );
  return (
    <>
      <Field label="Sender suchen">
        <input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </Field>
      <ul className="livetv-sender">
        {found.slice(0, 300).map((channel) => (
          <li key={channel.id}>
            <button
              type="button"
              className="livetv-kanal"
              onClick={() => {
                watch(channel.id);
              }}
            >
              <span className="livetv-logo">
                {channel.logo ? (
                  <img src={channel.logo} alt="" loading="lazy" />
                ) : (
                  (channel.number ?? channel.name.slice(0, 2))
                )}
              </span>
              <span className="livetv-kanal-text">
                <strong>{channel.name}</strong>
                {channel.now && (
                  <small>
                    {channel.now.title} · bis {clock(channel.now.endMs)}
                  </small>
                )}
                {channel.next && (
                  <small>
                    {clock(channel.next.startMs)} {channel.next.title}
                  </small>
                )}
              </span>
            </button>
            {channel.now && (
              <Button
                size="small"
                aria-label={`Sendung auf ${channel.name}`}
                icon="more"
                onClick={() => {
                  if (channel.now) onPick({ channel, program: channel.now });
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {found.length > 300 && (
        <p className="livetv-leise">
          Nur die ersten 300 Sender. Die Suche findet alle.
        </p>
      )}
    </>
  );
}

function Guide({ onPick }: { onPick: (picked: Picked) => void }) {
  const [from, setFrom] = useState<number>();
  const [offset, setOffset] = useState(0);
  const { data, error } = useQuery({
    queryKey: ['livetv', 'guide', from, offset],
    queryFn: () =>
      api.get<ApiGuide>('/livetv/guide', { from, offset, hours: HOURS }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  if (error)
    return (
      <Empty icon="refresh" title="Kein Programm">
        {error.message}
      </Empty>
    );
  if (!data) return <div className="seite-laedt" />;
  const length = data.toMs - data.fromMs;
  const percent = (at: number) =>
    (Math.max(0, Math.min(length, at - data.fromMs)) / length) * 100;
  const shift = (hours: number) => {
    setFrom(data.fromMs + hours * 3_600_000);
  };
  const halves = Array.from(
    { length: HOURS * 2 },
    (_, i) => data.fromMs + i * 1_800_000,
  );
  return (
    <>
      <div className="livetv-blaettern">
        <Button
          icon="back"
          onClick={() => {
            shift(-HOURS);
          }}
        >
          Früher
        </Button>
        <Button
          onClick={() => {
            setFrom(undefined);
          }}
        >
          Jetzt
        </Button>
        <Button
          icon="next"
          onClick={() => {
            shift(HOURS);
          }}
        >
          Später
        </Button>
        <span className="livetv-leise">
          {date(data.fromMs)},{' '}
          {span({ startMs: data.fromMs, endMs: data.toMs })}
        </span>
      </div>
      <div className="livetv-raster">
        <div className="livetv-reihe" aria-hidden="true">
          <span />
          <div className="livetv-zeiten">
            {halves.map((at) => (
              <span key={at}>{clock(at)}</span>
            ))}
          </div>
        </div>
        {data.channels.map((channel) => (
          <div className="livetv-reihe" key={channel.id} data-reihe="">
            <button
              type="button"
              className="livetv-name"
              onClick={() => {
                watch(channel.id);
              }}
            >
              {channel.name}
            </button>
            <div className="livetv-bahn">
              {channel.programs.map((program) => {
                const left = percent(program.startMs);
                return (
                  <button
                    key={program.startMs}
                    type="button"
                    style={{
                      left: `${String(left)}%`,
                      width: `${String(percent(program.endMs) - left)}%`,
                    }}
                    data-jetzt={
                      program.startMs <= Date.now() &&
                      program.endMs > Date.now()
                        ? ''
                        : undefined
                    }
                    title={`${span(program)} ${program.title}`}
                    onClick={() => {
                      onPick({ channel, program });
                    }}
                  >
                    {program.title}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {data.total > PAGE && (
        <div className="livetv-blaettern">
          <Button
            disabled={offset === 0}
            onClick={() => {
              setOffset(Math.max(0, offset - PAGE));
            }}
          >
            Sender davor
          </Button>
          <Button
            disabled={offset + PAGE >= data.total}
            onClick={() => {
              setOffset(offset + PAGE);
            }}
          >
            Weitere Sender
          </Button>
        </div>
      )}
    </>
  );
}

function ProgramDialog({
  picked,
  onClose,
}: {
  picked: Picked | undefined;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const send = async (path: string, body: object, done: string) => {
    onClose();
    try {
      await api.post(path, body);
      toast(done);
    } catch (error) {
      toastError(error);
    }
    await client.invalidateQueries({ queryKey: ['livetv', 'recordings'] });
  };
  const running =
    picked &&
    picked.program.startMs <= Date.now() &&
    picked.program.endMs > Date.now();
  return (
    <Dialog
      open={picked !== undefined}
      onClose={onClose}
      title={picked?.program.title ?? ''}
    >
      {picked && (
        <>
          <p className="livetv-leise">
            {picked.channel.name} · {date(picked.program.startMs)},{' '}
            {span(picked.program)}
          </p>
          {picked.program.subtitle && <p>{picked.program.subtitle}</p>}
          {picked.program.description && (
            <p className="livetv-leise">{picked.program.description}</p>
          )}
          <div className="dialog-knoepfe">
            {running && (
              <Button
                kind="primary"
                icon="play"
                onClick={() => {
                  watch(picked.channel.id);
                }}
              >
                Ansehen
              </Button>
            )}
            {picked.program.endMs > Date.now() && (
              <Button
                onClick={() => {
                  void send(
                    '/livetv/recordings',
                    {
                      channelId: picked.channel.id,
                      startMs: picked.program.startMs,
                    },
                    'Aufnahme vorgemerkt.',
                  );
                }}
              >
                Aufnehmen
              </Button>
            )}
            <Button
              onClick={() => {
                void send(
                  '/livetv/rules',
                  {
                    title: picked.program.title,
                    channelId: picked.channel.id,
                  },
                  'Alle Folgen auf diesem Sender werden aufgenommen.',
                );
              }}
            >
              Serie auf diesem Sender
            </Button>
            <Button
              onClick={() => {
                void send(
                  '/livetv/rules',
                  { title: picked.program.title, channelId: null },
                  'Alle Folgen werden aufgenommen.',
                );
              }}
            >
              Serie auf allen Sendern
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const STATE: Record<ApiRecording['status'], string> = {
  scheduled: 'Vorgemerkt',
  recording: 'Läuft',
  done: 'Fertig',
  failed: 'Fehlgeschlagen',
  cancelled: 'Abgesagt',
};

function Recordings() {
  const client = useQueryClient();
  const { data, error } = useQuery({
    queryKey: ['livetv', 'recordings'],
    queryFn: () => api.get<ApiRecordings>('/livetv/recordings'),
    refetchInterval: 10_000,
  });
  const remove = async (path: string) => {
    try {
      await api.delete(path);
    } catch (cause) {
      toastError(cause);
    }
    await client.invalidateQueries({ queryKey: ['livetv', 'recordings'] });
  };
  if (error)
    return (
      <Empty icon="refresh" title="Keine Liste">
        {error.message}
      </Empty>
    );
  if (!data) return <div className="seite-laedt" />;
  if (!data.recordings.length && !data.rules.length)
    return (
      <Empty icon="tv" title="Noch keine Aufnahmen">
        Wähle im Programm eine Sendung und nimm sie auf.
      </Empty>
    );
  return (
    <>
      {data.rules.length > 0 && (
        <>
          <h2>Serien</h2>
          <ul className="livetv-liste">
            {data.rules.map((rule) => (
              <li key={rule.id}>
                <div>
                  <strong>{rule.title}</strong>
                  <small>{rule.channelName ?? 'Alle Sender'}</small>
                </div>
                {rule.mine && (
                  <Button
                    size="small"
                    icon="trash"
                    onClick={() => {
                      void remove(`/livetv/rules/${rule.id}`);
                    }}
                  >
                    Serie beenden
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <ul className="livetv-liste">
        {data.recordings.map((entry) => (
          <li key={entry.id}>
            <div>
              <strong>
                {entry.title}
                {entry.subtitle && `: ${entry.subtitle}`}
              </strong>
              <small>
                {entry.channelName} · {date(entry.startMs)}, {span(entry)}
              </small>
              <small
                data-warnung={entry.conflict || entry.error ? '' : undefined}
              >
                {STATE[entry.status]}
                {entry.conflict && ' · Kein Tuner frei'}
                {entry.error && ` · ${entry.error}`}
              </small>
            </div>
            {entry.mine && entry.status !== 'cancelled' && (
              <Button
                size="small"
                icon={entry.status === 'recording' ? 'close' : 'trash'}
                onClick={() => {
                  void remove(`/livetv/recordings/${entry.id}`);
                }}
              >
                {entry.status === 'recording'
                  ? 'Stoppen'
                  : entry.status === 'scheduled'
                    ? 'Absagen'
                    : 'Aus der Liste'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="livetv-leise">
        Fertige Aufnahmen stehen bei deinen Videos in der Mediathek.
      </p>
    </>
  );
}
