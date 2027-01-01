/**
 * Der Film läuft auf dem Fernseher, diese Seite ist die Fernbedienung: Sie
 * holt die Vorstellung, schickt sie an den Empfänger und meldet den Stand,
 * denn der Standard-Empfänger kann das nicht selbst.
 */
import type { PlayRequest, PlayTicket } from '@sonovavi/core/browser';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { api, sized } from '../lib/api.js';
import {
  castGlobals,
  castPlan,
  loadRequest,
  reachable,
  trackId,
  type CastMedia,
  type CastSession,
} from '../lib/cast.js';
import { episodeLabel, timecode } from '../lib/format.js';
import { queueAt, type QueueItem } from '../lib/queue.js';
import { goBack, navigate, useLocation } from '../lib/router.js';
import { usePreferences, useServerEvent } from '../lib/session.js';
import { autoplay } from '../lib/stillWatching.js';
import { Button } from '../ui/Button.js';
import { Menu, type MenuEntry } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { Lichtwelle, type LichtwelleHandle } from '../ui/Lichtwelle.js';
import { NextUp } from './NextUp.js';
import type { Cast } from './useCast.js';

/** Stelle auf der Zeitleiste eines Titels. */
export interface Resume {
  id: string;
  ms: number;
}

const REPORT_EVERY = 10;
const ignore = () => undefined;
/** Folgt sofort die nächste Fernbedienung, läuft der Fernseher weiter. */
let remotes = 0;

export function CastStage({
  id,
  cast,
  session,
  resume,
}: {
  id: string;
  cast: Cast;
  session: CastSession;
  resume: RefObject<Resume | undefined>;
}) {
  const { search } = useLocation();
  const preferences = usePreferences();
  const wave = useRef<LichtwelleHandle>(null);
  const [ticket, setTicket] = useState<PlayTicket>();
  const [error, setError] = useState<string>();
  const [state, setState] = useState<'loading' | 'playing' | 'paused' | 'idle'>(
    'loading',
  );
  const [ended, setEnded] = useState(false);
  const [asking, setAsking] = useState(false);
  const [now, setNow] = useState(0);
  const [volume, setVolume] = useState(() => session.getVolume());
  const open = useRef<PlayTicket>(undefined);
  const request = useRef<Partial<PlayRequest>>(undefined);
  const turn = useRef(0);
  /** Stelle in der laufenden Datei. */
  const last = useRef(0);
  const paused = useRef(false);

  const report = useCallback((what: 'progress' | 'stop') => {
    const current = open.current;
    if (!current) return Promise.resolve(undefined);
    return api
      .post<{ stopped?: { message?: string } }>(
        `/play/session/${current.sessionId}/${what}`,
        {
          positionMs: Math.round(last.current),
          paused: paused.current,
          ...(current.audioIndex !== undefined && {
            audioIndex: current.audioIndex,
          }),
        },
      )
      .catch(() => undefined);
  }, []);

  /** Beendet die Vorstellung; danach gelten ihre Adressen nicht mehr. */
  const release = useCallback(() => {
    const done = report('stop');
    open.current = undefined;
    return done;
  }, [report]);

  const halt = useCallback(
    (message = 'Die Verwaltung hat die Wiedergabe angehalten.') => {
      session.getMediaSession()?.stop(null, ignore, ignore);
      open.current = undefined;
      setState('idle');
      setError(message);
    },
    [session],
  );
  useServerEvent(
    useCallback(
      (event) => {
        if (
          event.type === 'stopped' &&
          event.sessionId === open.current?.sessionId
        )
          halt(event.message);
      },
      [halt],
    ),
  );

  const load = useCallback(
    async (change: Partial<PlayRequest> = {}) => {
      request.current = { ...request.current, ...change };
      const mine = (turn.current += 1);
      setError(undefined);
      setEnded(false);
      setState('loading');
      try {
        if (!reachable(location.hostname)) {
          throw new Error(
            'Der Fernseher erreicht „localhost“ nicht. Rufe Sonovavi über seinen Namen im Netz auf.',
          );
        }
        const next = await api.post<PlayTicket>(`/play/${id}`, {
          ...request.current,
          capabilities: {},
          cast: true,
        });
        if (mine !== turn.current) return;
        const before = open.current;
        open.current = next;
        // Erst jetzt beenden: So bleibt eine gleiche Umwandlung bestehen.
        if (before) {
          void api
            .post(`/play/session/${before.sessionId}/stop`, {
              positionMs: Math.round(last.current),
              paused: true,
            })
            .catch(ignore);
        }
        last.current = next.startMs;
        if (next.parts) {
          request.current = { ...request.current, fileId: next.file.id };
        }
        setTicket(next);
        await session.loadMedia(loadRequest(castPlan(next, location.origin)));
        if (mine !== turn.current) return;
        setState('playing');
        void report('progress');
      } catch (cause) {
        if (mine !== turn.current) return;
        setState('idle');
        setError(
          cause instanceof Error
            ? cause.message
            : 'Der Fernseher konnte den Film nicht laden.',
        );
      }
    },
    [id, session, report],
  );

  useEffect(() => {
    const from = search.get('ab');
    const version = search.get('fassung');
    const resumed = resume.current?.id === id ? resume.current.ms : undefined;
    const start = resumed ?? (from === null ? undefined : Number(from) * 1000);
    void load({
      ...(start !== undefined && { startMs: Math.round(start) }),
      ...(version && { fileId: version }),
    });
    // Nur beim Öffnen; später bestimmt die Fernbedienung.
  }, [id, load]);

  // Verlassen beendet die Vorstellung und, ohne Nachfolger, auch den Fernseher.
  useEffect(() => {
    remotes += 1;
    const leave = () => {
      const current = open.current;
      if (current) {
        navigator.sendBeacon(
          `/api/play/session/${current.sessionId}/stop`,
          JSON.stringify({
            positionMs: Math.round(last.current),
            paused: true,
          }),
        );
      }
      session.getMediaSession()?.stop(null, ignore, ignore);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      remotes -= 1;
      turn.current += 1;
      void release();
      setTimeout(() => {
        if (remotes === 0)
          session.getMediaSession()?.stop(null, ignore, ignore);
      });
    };
  }, [session, release]);

  const parts = ticket?.parts;
  const offset = ticket?.offsetMs ?? 0;
  const duration = ticket?.durationMs ?? 0;

  // Jede Sekunde beim Empfänger nachsehen.
  useEffect(() => {
    if (!ticket || state === 'loading' || state === 'idle') return;
    const url = castPlan(ticket, location.origin).url;
    let ticks = 0;
    let seen: CastMedia | undefined;
    const timer = setInterval(() => {
      setVolume(session.getVolume());
      const media = session.getMediaSession() ?? seen;
      if (!media || media.media?.contentId !== url) return;
      seen = media;
      if (media.playerState === 'IDLE') {
        if (media.idleReason === 'FINISHED') {
          const next =
            parts?.[parts.findIndex((p) => p.fileId === ticket.file.id) + 1];
          if (next) {
            void load({ startMs: next.offsetMs });
            return;
          }
          last.current = duration - offset;
          resume.current = undefined;
          void release();
          setEnded(true);
          setState('idle');
        } else if (media.idleReason) {
          setState('idle');
          setError('Der Fernseher hat die Wiedergabe abgebrochen.');
        }
        return;
      }
      const position = media.getEstimatedTime() * 1000;
      last.current = position;
      resume.current = { id, ms: offset + position };
      wave.current?.setTime(offset + position);
      setNow(offset + position);
      const still = media.playerState === 'PAUSED';
      const changed = still !== paused.current;
      paused.current = still;
      setState(still ? 'paused' : 'playing');
      ticks += 1;
      // Auch angehalten: Sonst gälte die Vorstellung als verlassen.
      if (changed || ticks % REPORT_EVERY === 0) {
        void report('progress').then((result) => {
          if (result?.stopped) halt(result.stopped.message);
        });
      }
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [ticket, state, session, id, load, report, release, halt]);

  // Aus einer Warteschlange kommen die Nachbarn von dort, nicht von der Serie.
  const queue = queueAt(search.get('liste'), id);
  const next: QueueItem | undefined = queue
    ? queue.items[queue.index + 1]
    : ticket?.next;
  const playNext = useCallback(() => {
    if (!next) return;
    const place = queue ? `&liste=${String(queue.index + 1)}` : '';
    navigate(`/abspielen/${next.id}?weiter=1${place}`, {
      replace: true,
      instant: true,
    });
  }, [next?.id, queue?.index]);
  const advance = useCallback(() => {
    if (autoplay.advance()) playNext();
    else setAsking(true);
  }, [playNext]);
  useEffect(() => {
    const here = () => {
      autoplay.input();
    };
    window.addEventListener('keydown', here, true);
    window.addEventListener('pointerdown', here, true);
    return () => {
      window.removeEventListener('keydown', here, true);
      window.removeEventListener('pointerdown', here, true);
    };
  }, []);

  const media = () => session.getMediaSession();
  const toggle = () => {
    if (state === 'paused') media()?.play(null, ignore, ignore);
    else media()?.pause(null, ignore, ignore);
  };
  const seek = (ms: number) => {
    const wanted = Math.min(Math.max(0, ms), Math.max(0, duration - 800));
    setNow(wanted);
    wave.current?.setTime(wanted);
    const part = parts?.findLast((p) => p.offsetMs <= wanted);
    if (
      ended ||
      state === 'idle' ||
      (part && part.fileId !== ticket?.file.id)
    ) {
      void load({ startMs: Math.round(wanted) });
      return;
    }
    const seekRequest = new (castGlobals().chrome.cast.media.SeekRequest)();
    seekRequest.currentTime = (wanted - offset) / 1000;
    media()?.seek(seekRequest, ignore, ignore);
  };
  const changeVolume = (level: number) => {
    setVolume(level);
    void session.setVolume(level).catch(ignore);
  };
  const pickSubtitle = (index: number) => {
    if (!ticket) return;
    const find = (wanted: number | undefined) =>
      ticket.file.subtitles.find((t) => t.index === wanted);
    const chosen = find(index);
    const before = find(ticket.subtitleIndex);
    void api
      .put(`/items/${ticket.item.id}/tracks`, { subtitleIndex: index })
      .catch(ignore);
    // Bild-Untertitel muss der Server ins Bild rechnen.
    if ((chosen && !chosen.isText) || (before && !before.isText)) {
      void load({ subtitleIndex: index, startMs: Math.round(now) });
      return;
    }
    request.current = { ...request.current, subtitleIndex: index };
    const tracks = new (castGlobals().chrome.cast.media.EditTracksInfoRequest)(
      chosen ? [trackId(index)] : [],
    );
    media()?.editTracksInfo(tracks, ignore, ignore);
    setTicket((current) => current && { ...current, subtitleIndex: index });
  };

  const item = ticket?.item;
  const image = item?.images.backdrop ?? item?.images.thumb;
  const device = session.getCastDevice().friendlyName;
  const segment = ticket?.segments.find(
    (s) => now >= s.startMs - 200 && now < s.endMs - 1500,
  );
  const outro = ticket?.segments.find((s) => s.kind === 'outro')?.startMs;
  const nearEnd =
    duration > 0 &&
    now > (outro ?? duration - Math.min(25_000, duration * 0.04));

  return (
    <div className="saal" data-ebene="">
      {image && (
        <img className="cast-bild" src={sized(image.url, 1280)} alt="" />
      )}
      <div className="cast-mitte" role="status">
        <Icon name="cast" size={46} />
        <p>
          {state === 'loading' ? `Wird an ${device} gesendet …` : null}
          {state !== 'loading' && !error ? `Läuft auf ${device}` : null}
          {error}
        </p>
        {error && (
          <Button
            kind="primary"
            onClick={() => {
              void load({ startMs: Math.round(now) });
            }}
          >
            Noch einmal versuchen
          </Button>
        )}
        <Button onClick={cast.end}>Übertragung beenden</Button>
      </div>

      {segment && !ended && !(segment.kind === 'outro' && next) && (
        <div className="ueberspringen" data-hoch="">
          <Button
            kind="primary"
            icon="skip"
            onClick={() => {
              seek(segment.endMs);
            }}
          >
            Überspringen
          </Button>
        </div>
      )}
      {next && (nearEnd || ended) && !asking && !error && (
        <NextUp
          item={next}
          auto={preferences.autoplayNext && state === 'playing'}
          ended={ended}
          onPlay={playNext}
          onTimeout={advance}
        />
      )}
      {asking && next && (
        <div className="nachfrage" role="alertdialog" data-ebene="">
          <h2>Schaust du noch?</h2>
          <p>Seit drei Titeln hat niemand etwas gedrückt.</p>
          <div>
            <Button kind="primary" icon="play" autoFocus onClick={playNext}>
              Ja, weiter
            </Button>
            <Button
              onClick={() => {
                goBack();
              }}
            >
              Nein, Schluss
            </Button>
          </div>
        </div>
      )}

      <div className="bedienung" inert={asking}>
        <header>
          <Button
            icon="back"
            aria-label="Zurück"
            onClick={() => {
              goBack(item && `/titel/${item.seriesId ?? item.id}`);
            }}
          />
        </header>
        {ticket && item && (
          <footer>
            <div className="bedienung-kopf">
              <div className="bedienung-titel">
                {item.type === 'episode' && (
                  <p>
                    {[item.seriesTitle, episodeLabel(item)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                <h1 className="breitwand">{item.title}</h1>
              </div>
              <div className="bedienung-knoepfe" data-reihe="">
                <Tracks
                  ticket={ticket}
                  onAudio={(index) => {
                    void load({ audioIndex: index, startMs: Math.round(now) });
                  }}
                  onSubtitle={pickSubtitle}
                />
                <label className="lautstaerke">
                  <button
                    type="button"
                    aria-label={volume > 0 ? 'Stumm schalten' : 'Ton an'}
                    onClick={() => {
                      changeVolume(volume > 0 ? 0 : 0.5);
                    }}
                  >
                    <Icon name={volume > 0 ? 'sound' : 'mute'} size={22} />
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    aria-label="Lautstärke"
                    style={{ '--wert': volume }}
                    onChange={(event) => {
                      changeVolume(event.currentTarget.valueAsNumber);
                    }}
                  />
                </label>
              </div>
            </div>
            <Lichtwelle
              handle={wave}
              label="Stelle im Film"
              colors={ticket.lightTrack?.colors ?? item.light}
              tempo={ticket.lightTrack?.tempoCurve}
              durationMs={duration}
              segments={ticket.segments}
              chapters={ticket.chapters}
              {...(ticket.parts && { parts: ticket.parts })}
              {...(ticket.trickplay && { trickplay: ticket.trickplay })}
              previewWidth={window.innerWidth < 760 ? 180 : 280}
              onSeek={seek}
            />
            <div className="bedienung-fuss">
              <span>{timecode(now)}</span>
              <div className="bedienung-mitte" data-reihe="">
                <Button
                  kind="plain"
                  size="large"
                  icon="replay"
                  aria-label="Zehn Sekunden zurück"
                  onClick={() => {
                    seek(now - 10_000);
                  }}
                />
                <button
                  type="button"
                  className="hauptknopf"
                  data-hauptknopf=""
                  aria-label={state === 'paused' ? 'Abspielen' : 'Anhalten'}
                  disabled={state === 'loading' || state === 'idle'}
                  onClick={toggle}
                >
                  <Icon
                    name={state === 'paused' ? 'play' : 'pause'}
                    size={30}
                  />
                </button>
                <Button
                  kind="plain"
                  size="large"
                  icon="forward"
                  aria-label="Dreißig Sekunden vor"
                  onClick={() => {
                    seek(now + 30_000);
                  }}
                />
                {next && (
                  <Button kind="plain" icon="next" onClick={playNext}>
                    {queue ? 'Nächster' : 'Nächste'}
                  </Button>
                )}
              </div>
              <span className="bedienung-ende">
                noch {timecode(Math.max(0, duration - now))}
              </span>
            </div>
          </footer>
        )}
      </div>
    </div>
  );
}

function Tracks({
  ticket,
  onAudio,
  onSubtitle,
}: {
  ticket: PlayTicket;
  onAudio: (index: number) => void;
  onSubtitle: (index: number) => void;
}) {
  const { audio, subtitles } = ticket.file;
  if (audio.length <= 1 && subtitles.length === 0) return null;
  const entry = (label: string, checked: boolean, onSelect: () => void) => ({
    label,
    checked,
    icon: (
      <span style={{ width: 19, opacity: checked ? 1 : 0 }}>
        <Icon name="check" size={19} />
      </span>
    ),
    onSelect,
  });
  const chosen = ticket.subtitleIndex ?? -1;
  const entries: MenuEntry[] = [
    ...(audio.length > 1
      ? audio.map((track) =>
          entry(track.label, track.index === ticket.audioIndex, () => {
            onAudio(track.index);
          }),
        )
      : []),
    {
      ...entry('Keine Untertitel', chosen < 0, () => {
        onSubtitle(-1);
      }),
      separated: audio.length > 1,
    },
    ...subtitles.map((track) =>
      entry(`Untertitel ${track.label}`, track.index === chosen, () => {
        onSubtitle(track.index);
      }),
    ),
  ];
  return (
    <Menu
      label="Ton und Untertitel"
      entries={entries}
      trigger={(props) => (
        <button
          type="button"
          className="knopf"
          data-art="plain"
          data-groesse="small"
          data-nur-zeichen=""
          aria-label="Ton und Untertitel"
          {...props}
        >
          <Icon name="tracks" size={22} />
        </button>
      )}
    />
  );
}
