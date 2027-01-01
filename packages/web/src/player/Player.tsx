import type {
  ApiProvider,
  ApiSegment,
  CardItem,
  PlayTicket,
  Preferences,
} from '@sonovavi/core/browser';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, sized } from '../lib/api.js';
import { clock, episodeLabel, timecode } from '../lib/format.js';
import { adminKeys, keys, useMark } from '../lib/queries.js';
import { queueAt, type QueueItem } from '../lib/queue.js';
import { autoplay } from '../lib/stillWatching.js';
import { clampDelay, readDelay, writeDelay } from '../lib/subtitleDelay.js';
import { goBack, navigate, reducedMotion, useLocation } from '../lib/router.js';
import { usePreferences, useSavePreferences, useUser } from '../lib/session.js';
import { Intro } from '../intro/Intro.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { Menu, type MenuEntry } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { Lichtwelle, type LichtwelleHandle } from '../ui/Lichtwelle.js';
import { Stars } from '../ui/Stars.js';
import { toast, toastError } from '../ui/toast.js';
import { Ambient } from './Ambient.js';
import { useCues } from './cues.js';
import { SubtitlePanels, type Panel } from './SubtitlePanels.js';
import { Subtitles } from './Subtitles.js';
import { useNativeSubtitles, useOutput } from './useOutput.js';
import { usePlayback } from './usePlayback.js';
import { useRoom } from './useRoom.js';
import './player.css';

/** Vor dem Film: Vorspann und Trailer, wie im Kino. */
interface Preroll {
  intro: boolean;
  trailers: CardItem[];
}

/**
 * Nur ein gesperrter Autostart braucht den Knopf „Film ab“. Ein `pause()` oder
 * eine neue Quelle brechen `play()` ebenfalls ab, das ist aber kein Verbot.
 */
const blocked = (cause: unknown): boolean =>
  cause instanceof DOMException && cause.name === 'NotAllowedError';

export default function Player({ id }: { id: string }) {
  const { search } = useLocation();
  const room = search.get('saal');
  const [preroll, setPreroll] = useState<Preroll>();
  const [step, setStep] = useState(0);

  useEffect(() => {
    let gone = false;
    // Wer mittendrin einsteigt oder zur nächsten Folge wechselt, ist schon im Saal.
    if (search.get('ab') || search.get('weiter') || room) {
      setPreroll({ intro: false, trailers: [] });
      return;
    }
    api
      .get<Preroll>('/intro', { itemId: id })
      .catch((): Preroll => ({ intro: false, trailers: [] }))
      .then((result) => {
        if (!gone) setPreroll(result);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
    // Nur beim Öffnen entscheiden, nicht bei jeder Änderung der Adresse.
  }, [id]);

  if (!preroll) return <div className="saal" />;
  const trailer = preroll.trailers[step];
  if (trailer)
    return (
      <Trailer
        key={trailer.id}
        item={trailer}
        position={step + 1}
        count={preroll.trailers.length}
        onDone={() => {
          setStep(step + 1);
        }}
        onSkipAll={() => {
          setStep(preroll.trailers.length);
        }}
      />
    );
  return (
    <Feature
      key={`${id}:${search.get('liste') ?? ''}`}
      id={id}
      intro={preroll.intro}
      roomCode={room}
    />
  );
}

function Trailer({
  item,
  position,
  count,
  onDone,
  onSkipAll,
}: {
  item: CardItem;
  position: number;
  count: number;
  onDone: () => void;
  onSkipAll: () => void;
}) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const { error, stopped, start } = usePlayback(video, item.id, { startMs: 0 });
  useEffect(() => {
    if (!stopped) return;
    toast(stopped.message ?? 'Die Wiedergabe wurde beendet.');
    goBack();
  }, [stopped]);
  useEffect(() => {
    void start();
  }, [start]);
  useEffect(() => {
    if (error) onDone();
  }, [error, onDone]);
  return (
    <div className="saal" data-ebene="">
      <video ref={setVideo} playsInline onEnded={onDone} />
      <div className="trailer-hinweis">
        <span>
          Trailer {position} von {count}
          <strong>{item.seriesTitle ?? item.title}</strong>
        </span>
        <Button kind="primary" icon="skip" onClick={onSkipAll} data-zuerst="">
          Zum Film
        </Button>
      </div>
    </div>
  );
}

const SKIP: Record<ApiSegment['kind'], string> = {
  intro: 'Vorspann überspringen',
  recap: 'Rückblick überspringen',
  outro: 'Abspann überspringen',
  preview: 'Vorschau überspringen',
};
const IDLE_MS = 3200;

function Feature({
  id,
  intro,
  roomCode,
}: {
  id: string;
  intro: boolean;
  roomCode: string | null;
}) {
  const { search } = useLocation();
  const user = useUser();
  const preferences = usePreferences();
  const savePreferences = useSavePreferences();
  const client = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  const wave = useRef<LichtwelleHandle>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const from = search.get('ab');
  const { ticket, error, stopped, load, start, remember } = usePlayback(
    video,
    id,
    {
      ...(from !== null && { startMs: Number(from) * 1000 }),
      ...(search.get('fassung') && { fileId: search.get('fassung') ?? '' }),
    },
  );

  const [introRuns, setIntroRuns] = useState(intro);
  const [curtain, setCurtain] = useState(true);
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [ended, setEnded] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [shown, setShown] = useState(true);
  const [now, setNow] = useState(0);
  const [volume, setVolume] = useState(() =>
    Number(localStorage.getItem('sonovavi.laut') ?? '1'),
  );
  const [rate, setRate] = useState(1);
  const [subtitle, setSubtitle] = useState<number>(-1);
  const [helping, setHelping] = useState(false);
  const [hint, setHint] = useState<{ id: number; text: string }>();
  const [fullscreen, setFullscreen] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [asking, setAsking] = useState(false);
  // Gemerkt wird im Gerät; das Hochzählen zeichnet nach dem Speichern neu.
  const [, setDelayVersion] = useState(0);
  const output = useOutput(video);
  // Nur die Verwaltung darf laden, und nur mit hinterlegtem Schlüssel.
  const providers = useQuery({
    queryKey: adminKeys.providers,
    enabled: user.isAdmin,
    queryFn: () => api.get<ApiProvider[]>('/admin/providers'),
  });
  const canSearch = Boolean(
    providers.data?.find((p) => p.id === 'opensubtitles')?.hasKey,
  );
  const item = ticket?.item;
  const duration = ticket?.durationMs ?? 0;

  // Filme in mehreren Teilen ---------------------------------------------------
  /** Beginn der laufenden Datei auf der Zeitleiste des Films. */
  const offset = useRef(0);
  /** Welcher Teil gerade geholt wird. */
  const fetching = useRef<string>(undefined);
  useLayoutEffect(() => {
    offset.current = ticket?.offsetMs ?? 0;
    fetching.current = undefined;
  }, [ticket]);
  const position = useCallback(
    () => offset.current + (video?.currentTime ?? 0) * 1000,
    [video],
  );
  /** Springt auf der Zeitleiste; liefert, ob dafür ein anderer Teil lädt. */
  const goTo = useCallback(
    (ms: number): boolean => {
      if (!video) return false;
      const part = ticket?.parts?.findLast((p) => p.offsetMs <= ms);
      if (part && part.fileId !== ticket?.file.id) {
        if (fetching.current !== part.fileId) {
          fetching.current = part.fileId;
          void load({
            startMs: Math.round(ms),
            ...(ticket?.audioIndex !== undefined && {
              audioIndex: ticket.audioIndex,
            }),
          });
        }
        return true;
      }
      video.currentTime = (ms - offset.current) / 1000;
      return false;
    },
    [video, ticket, load],
  );

  const { room, reactions, react, jumped, resync } = useRoom(
    roomCode,
    video,
    Boolean(ticket) && !introRuns,
    {
      position: () => position() / 1000,
      seek: (seconds) => {
        goTo(seconds * 1000);
      },
    },
  );
  useEffect(() => {
    if (!video || !ticket?.parts) return;
    video.addEventListener('loadedmetadata', resync);
    return () => {
      video.removeEventListener('loadedmetadata', resync);
    };
  }, [video, ticket, resync]);

  /** Am Ende eines Teils folgt nahtlos der nächste. */
  const partEnded = useRef<() => boolean>(() => false);
  useEffect(() => {
    partEnded.current = () => {
      const index = ticket?.parts?.findIndex(
        (p) => p.fileId === ticket.file.id,
      );
      const next = index === undefined ? undefined : ticket?.parts?.[index + 1];
      if (!next) return false;
      goTo(next.offsetMs);
      return true;
    };
  }, [ticket, goTo]);

  useEffect(() => {
    if (!ticket) return;
    document.title = `${ticket.item.title} · Sonovavi`;
    setSubtitle(ticket.subtitleIndex ?? -1);
  }, [ticket]);

  // Der Film läuft hinter dem Vorspann noch nicht los, lädt aber schon.
  useEffect(() => {
    if (!video || !ticket || introRuns) return;
    if (roomCode) return;
    void video.play().catch((cause: unknown) => {
      if (blocked(cause)) setNeedsTap(true);
    });
    void start();
  }, [video, ticket, introRuns, start, roomCode]);

  useEffect(() => {
    if (!video) return;
    video.volume = volume;
    localStorage.setItem('sonovavi.laut', String(volume));
  }, [video, volume]);
  useEffect(() => {
    if (video) video.playbackRate = rate;
  }, [video, rate, ticket]);

  useEffect(() => {
    if (!video) return;
    const events: [string, () => void][] = [
      [
        'playing',
        () => {
          setPaused(false);
          setWaiting(false);
          setNeedsTap(false);
          setEnded(false);
          setCurtain(false);
        },
      ],
      [
        'pause',
        () => {
          setPaused(true);
        },
      ],
      [
        'waiting',
        () => {
          setWaiting(true);
        },
      ],
      [
        'canplay',
        () => {
          setWaiting(false);
        },
      ],
      [
        'ended',
        () => {
          if (!partEnded.current()) setEnded(true);
        },
      ],
      [
        'timeupdate',
        () => {
          // Beim Wechsel der Quelle steht die Zeit kurz auf null.
          if (video.readyState === 0) return;
          const ms = offset.current + video.currentTime * 1000;
          wave.current?.setTime(ms);
          setNow(ms);
        },
      ],
    ];
    for (const [name, run] of events) video.addEventListener(name, run);
    return () => {
      for (const [name, run] of events) video.removeEventListener(name, run);
    };
  }, [video]);

  // Beim Verlassen sollen Startseite und Titel den neuen Stand kennen.
  useEffect(
    () => () => {
      setTimeout(() => {
        void client.invalidateQueries({ queryKey: keys.home });
        void client.invalidateQueries({ queryKey: ['item'] });
      }, 400);
    },
    [client],
  );

  // Schaust du noch? ------------------------------------------------------------
  const byItself = search.has('weiter');
  useEffect(() => {
    // Selbst ausgesucht heißt: Es sitzt jemand davor.
    if (!byItself) autoplay.input();
  }, [byItself]);
  useEffect(() => {
    const here = () => {
      autoplay.input();
    };
    const moved = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') autoplay.input();
    };
    // Die Fernbedienung und das Gamepad kommen als Tasten an.
    window.addEventListener('keydown', here, true);
    window.addEventListener('pointerdown', here, true);
    window.addEventListener('wheel', here, true);
    window.addEventListener('pointermove', moved, true);
    return () => {
      window.removeEventListener('keydown', here, true);
      window.removeEventListener('pointerdown', here, true);
      window.removeEventListener('wheel', here, true);
      window.removeEventListener('pointermove', moved, true);
    };
  }, []);

  // Bedienung ------------------------------------------------------------------
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = useCallback(() => {
    setShown(true);
    clearTimeout(idle.current);
    idle.current = setTimeout(() => {
      // Offene Menüs, Tafeln und ein Finger auf der Lichtspur halten sie offen.
      if (document.querySelector('.menue, .dialog')) wake();
      else setShown(false);
    }, IDLE_MS);
  }, []);
  useEffect(() => {
    wake();
    return () => {
      clearTimeout(idle.current);
    };
  }, [wake]);
  const visible = shown || paused || ended;

  const flash = useCallback((text: string) => {
    setHint((before) => ({ id: (before?.id ?? 0) + 1, text }));
  }, []);
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => {
      setHint(undefined);
    }, 900);
    return () => {
      clearTimeout(timer);
    };
  }, [hint]);

  const toggle = useCallback(() => {
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
    wake();
  }, [video, wake]);
  const seek = useCallback(
    (ms: number) => {
      if (!video) return;
      const wanted = Math.min(Math.max(0, ms), Math.max(0, duration - 800));
      if (goTo(wanted)) jumped(Math.round(wanted));
      wave.current?.setTime(wanted);
      setNow(wanted);
      setEnded(false);
    },
    [video, duration, goTo, jumped],
  );
  const jump = useCallback(
    (seconds: number) => {
      if (!video) return;
      seek(position() + seconds * 1000);
      flash(seconds > 0 ? `+${String(seconds)} s` : `−${String(-seconds)} s`);
      wake();
    },
    [video, seek, position, flash, wake],
  );
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (box.current?.requestFullscreen)
      void box.current.requestFullscreen().catch(() => undefined);
    else {
      // iPhone kennt Vollbild nur für das Videoelement selbst.
      const phone = video as
        (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
      phone?.webkitEnterFullscreen?.();
    }
  }, [video]);
  useEffect(() => {
    const onChange = () => {
      setFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, []);

  /** „Wie bitte?“: zehn Sekunden zurück und so lange mitlesen. */
  const helpTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const texts = ticket?.file.subtitles.filter((t) => t.isText && t.url) ?? [];
  const helpTrack =
    texts.find(
      (t) =>
        !t.isForced &&
        t.language ===
          ticket?.file.audio.find((a) => a.index === ticket.audioIndex)
            ?.language,
    ) ??
    texts.find((t) => t.language === user.subtitleLanguage) ??
    texts[0];
  const sayAgain = useCallback(() => {
    if (!video) return;
    seek(position() - 10_000);
    void video.play().catch(() => undefined);
    flash('Wie bitte?');
    setHelping(true);
    clearTimeout(helpTimer.current);
    helpTimer.current = setTimeout(() => {
      setHelping(false);
    }, 22_000);
  }, [video, seek, position, flash]);

  // Abschnitte -----------------------------------------------------------------
  const segment = ticket?.segments.find(
    (s) => now >= s.startMs - 200 && now < s.endMs - 1500,
  );
  const skipped = useRef(new Set<string>());
  useEffect(() => {
    if (!segment || !preferences.autoSkipIntro || roomCode) return;
    if (segment.kind !== 'intro' && segment.kind !== 'recap') return;
    const key = `${segment.kind}${String(segment.startMs)}`;
    if (skipped.current.has(key)) return;
    skipped.current.add(key);
    const back = segment.startMs;
    seek(segment.endMs);
    toast(
      segment.kind === 'intro'
        ? 'Vorspann übersprungen'
        : 'Rückblick übersprungen',
      {
        action: {
          label: 'Doch ansehen',
          run: () => {
            seek(back);
          },
        },
      },
    );
  }, [segment, preferences.autoSkipIntro, roomCode, seek]);

  // Aus einer Warteschlange kommen die Nachbarn von dort, nicht von der Serie.
  // Im Saal gilt sie nicht, da zählt für alle dasselbe.
  const queue = roomCode ? undefined : queueAt(search.get('liste'), id);
  const place = queue?.index;
  const next: QueueItem | undefined = queue
    ? queue.items[queue.index + 1]
    : ticket?.next;
  const previous: QueueItem | undefined = queue
    ? queue.items[queue.index - 1]
    : ticket?.previous;
  const stinger = ticket?.lightTrack?.stingerMs;
  const outroStarts = ticket?.segments.find((s) => s.kind === 'outro')?.startMs;
  const nearEnd =
    duration > 0 &&
    now > (outroStarts ?? duration - Math.min(25_000, duration * 0.04));
  const playNext = useCallback(() => {
    if (next)
      navigate(
        `/abspielen/${next.id}?weiter=1${roomCode ? `&saal=${roomCode}` : ''}${place === undefined ? '' : `&liste=${String(place + 1)}`}`,
        { replace: true, instant: true },
      );
  }, [next?.id, roomCode, place]);
  const playPrevious = useCallback(() => {
    if (previous)
      navigate(
        `/abspielen/${previous.id}?weiter=1${place === undefined ? '' : `&liste=${String(place - 1)}`}`,
        { replace: true, instant: true },
      );
  }, [previous?.id, place]);

  /** Der Countdown ist abgelaufen, ohne dass jemand etwas gedrückt hat. */
  const advance = useCallback(() => {
    // Im Saal schauen mehrere, da fragt keiner für alle.
    if (roomCode || autoplay.advance()) playNext();
    else {
      video?.pause();
      setAsking(true);
    }
  }, [video, roomCode, playNext]);

  // Tasten -----------------------------------------------------------------------
  useEffect(() => {
    // Tafeln und die Nachfrage steuert die allgemeine Fokussteuerung.
    if (introRuns || panel || asking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLInputElement) return;
      const inControls =
        visible &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body &&
        document.activeElement.closest('.bedienung, .menue, .karte-naechste');
      const act = (run: () => void) => {
        event.preventDefault();
        event.stopPropagation();
        run();
      };
      switch (event.key) {
        case 'k':
          act(toggle);
          break;
        case ' ':
          if (!inControls) act(toggle);
          break;
        case 'Enter':
          if (!inControls) act(toggle);
          break;
        case 'j':
          act(() => {
            jump(-10);
          });
          break;
        case 'l':
          act(() => {
            jump(30);
          });
          break;
        case 'ArrowLeft':
          if (!inControls)
            act(() => {
              jump(-10);
            });
          break;
        case 'ArrowRight':
          if (!inControls)
            act(() => {
              jump(10);
            });
          break;
        case 'ArrowUp':
        case 'ArrowDown':
          if (!inControls)
            act(() => {
              box.current
                ?.querySelector<HTMLElement>('[data-hauptknopf]')
                ?.focus();
            });
          break;
        case 'f':
          act(toggleFullscreen);
          break;
        case 'm':
          act(() => {
            setVolume((v) => (v > 0 ? 0 : 1));
          });
          break;
        case 'w':
          act(sayAgain);
          break;
        case 'n':
          if (next) act(playNext);
          break;
        case 's':
          if (segment)
            act(() => {
              seek(segment.endMs);
            });
          break;
      }
      wake();
    };
    // Vor der allgemeinen Steuerung, daher in der Einfangphase.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [
    introRuns,
    panel,
    asking,
    visible,
    toggle,
    jump,
    toggleFullscreen,
    sayAgain,
    next,
    playNext,
    segment,
    seek,
    wake,
  ]);

  // Sperrbildschirm und Kopfhörertasten.
  useEffect(() => {
    if (!('mediaSession' in navigator) || !item) return;
    const poster = item.images.poster ?? item.images.thumb;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: item.title,
      artist: item.seriesTitle ?? '',
      ...(poster && {
        artwork: [{ src: sized(poster.url, 360), sizes: '360x540' }],
      }),
    });
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', toggle],
      ['pause', toggle],
      [
        'seekbackward',
        () => {
          jump(-10);
        },
      ],
      [
        'seekforward',
        () => {
          jump(30);
        },
      ],
      [
        'seekto',
        (d) => {
          if (d.seekTime !== undefined) seek(d.seekTime * 1000);
        },
      ],
      ...(next
        ? [['nexttrack', playNext] satisfies [MediaSessionAction, () => void]]
        : []),
      ...(previous
        ? [
            ['previoustrack', playPrevious] satisfies [
              MediaSessionAction,
              () => void,
            ],
          ]
        : []),
    ];
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, (details) => {
          autoplay.input();
          handler(details);
        });
      } catch {
        // Ältere Browser kennen nicht jede Aktion.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // siehe oben
        }
      }
    };
  }, [
    item,
    toggle,
    jump,
    seek,
    next?.id,
    playNext,
    previous?.id,
    playPrevious,
  ]);

  const picture = usePicture(box, video, ticket);
  const activeSubtitle = helping ? helpTrack?.index : subtitle;
  const track = texts.find((t) => t.index === activeSubtitle);
  const burned = ticket?.file.subtitles.some(
    (t) => t.index === activeSubtitle && !t.isText,
  );
  const delayKey =
    ticket && `${user.id}:${ticket.file.id}:${String(activeSubtitle)}`;
  const delayMs = delayKey ? readDelay(localStorage, delayKey) : 0;
  const setDelay = (ms: number) => {
    if (!delayKey) return;
    writeDelay(localStorage, delayKey, clampDelay(ms));
    setDelayVersion((version) => version + 1);
  };
  useNativeSubtitles(
    video,
    output.away,
    useCues(track?.url),
    delayMs,
    ticket?.url,
  );
  const remaining = Math.max(0, duration - now);
  const tap = useRef<{ at: number; x: number }>({ at: 0, x: 0 });

  return (
    <div
      ref={box}
      className="saal"
      data-ebene=""
      data-ruhe={visible ? undefined : ''}
      data-hochkant={picture.below ? '' : undefined}
      data-tafel={panel && panel !== 'search' ? '' : undefined}
      style={picture.style}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') wake();
      }}
    >
      {video && preferences.ambientLight && !reducedMotion() && (
        <Ambient video={video} />
      )}
      <video
        ref={setVideo}
        playsInline
        preload="auto"
        x-webkit-airplay="allow"
        className="film"
        data-kasch={curtain ? 'zu' : 'offen'}
        onClick={(event) => {
          if (
            event.nativeEvent instanceof PointerEvent &&
            event.nativeEvent.pointerType === 'touch'
          ) {
            // Doppeltipp links oder rechts springt, einfacher Tipp zeigt die Leiste.
            const now = Date.now();
            const x = event.clientX / window.innerWidth;
            if (
              now - tap.current.at < 320 &&
              Math.abs(x - tap.current.x) < 0.2
            ) {
              if (x < 0.36) jump(-10);
              else if (x > 0.64) jump(10);
              else toggle();
              tap.current.at = 0;
              return;
            }
            tap.current = { at: now, x };
            if (visible && !paused) setShown(false);
            else wake();
          } else toggle();
        }}
        onDoubleClick={toggleFullscreen}
      />
      {video && track?.url && !output.away && (
        <Subtitles
          video={video}
          url={track.url}
          raised={visible && !(panel && panel !== 'search')}
          delayMs={delayMs}
          look={preferences}
        />
      )}

      {introRuns && (
        <Intro
          sound={preferences.introSound}
          onOpen={() => {
            void video?.play().catch((cause: unknown) => {
              if (blocked(cause)) setNeedsTap(true);
            });
          }}
          onDone={() => {
            setIntroRuns(false);
          }}
        />
      )}

      {!introRuns && waiting && !error && !stopped && !ended && !needsTap && (
        <Leader />
      )}
      {stopped && (
        <div className="saal-fehler" role="alert">
          <h2>Die Wiedergabe wurde beendet</h2>
          <p>{stopped.message ?? 'Die Verwaltung hat sie angehalten.'}</p>
          <div>
            <Button
              kind="primary"
              autoFocus
              data-zuerst=""
              onClick={() => {
                goBack();
              }}
            >
              Zurück
            </Button>
          </div>
        </div>
      )}
      {needsTap && !error && !stopped && (
        <button
          type="button"
          className="film-ab"
          autoFocus
          onClick={() => {
            setNeedsTap(false);
            void start();
          }}
        >
          <Icon name="play" size={34} />
          Film ab
        </button>
      )}
      {error && (
        <div className="saal-fehler" role="alert">
          <h2>Der Film startet nicht</h2>
          <p>{error}</p>
          <div>
            <Button
              kind="primary"
              autoFocus
              onClick={() => {
                void load({ startMs: Math.round(now) });
              }}
            >
              Noch einmal versuchen
            </Button>
            <Button
              onClick={() => {
                goBack();
              }}
            >
              Zurück
            </Button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {hint && (
          <motion.span
            key={hint.id}
            className="saal-hinweis breitwand"
            initial={{ opacity: 0, scaleX: 0.5 }}
            animate={{ opacity: 1, scaleX: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          >
            {hint.text}
          </motion.span>
        )}
      </AnimatePresence>
      {reactions.map((r) => (
        <span
          key={r.id}
          className="reaktion"
          style={{ left: `${String(12 + ((r.id * 37) % 76))}%` }}
        >
          {r.emoji}
        </span>
      ))}

      {segment && !ended && !(segment.kind === 'outro' && next) && (
        <div className="ueberspringen" data-hoch={visible ? '' : undefined}>
          <Button
            kind="primary"
            icon="skip"
            onClick={() => {
              seek(
                segment.kind === 'outro' && stinger && stinger > segment.startMs
                  ? stinger - 1500
                  : segment.endMs,
              );
            }}
          >
            {segment.kind === 'outro' && stinger
              ? 'Zur Szene nach dem Abspann'
              : SKIP[segment.kind]}
          </Button>
        </div>
      )}
      {next &&
        nearEnd &&
        !asking &&
        !stopped &&
        !(stinger && now < stinger) && (
          <NextUp
            item={next}
            {...(queue && {
              from: `${queue.name}, ${String(queue.index + 2)} von ${String(queue.items.length)}`,
            })}
            auto={preferences.autoplayNext && !paused && !roomCode}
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
            <Button
              kind="primary"
              icon="play"
              autoFocus
              data-zuerst=""
              onClick={playNext}
            >
              Ja, weiter
            </Button>
            <Button
              onClick={() => {
                goBack(`/titel/${item?.seriesId ?? item?.id ?? id}`);
              }}
            >
              Nein, Schluss
            </Button>
          </div>
        </div>
      )}
      {ended && !next && item && <Credits item={item} />}

      {!introRuns && item && ticket && (
        <SubtitlePanels
          panel={panel}
          onClose={() => {
            setPanel(undefined);
          }}
          look={preferences}
          burned={Boolean(burned)}
          delayMs={delayMs}
          onDelay={setDelay}
          itemId={item.id}
          mediaId={ticket.file.id}
          language={user.subtitleLanguage}
          onLoaded={(index) => {
            // Die neue Spur steht erst in einer neuen Vorstellung.
            setPanel(undefined);
            setHelping(false);
            void load({
              subtitleIndex: index,
              startMs: Math.round(position()),
            });
          }}
        />
      )}

      {!introRuns && item && ticket && (
        <div className="bedienung" inert={!visible || asking}>
          <header>
            <Button
              icon="back"
              aria-label="Zurück"
              onClick={() => {
                goBack(`/titel/${item.seriesId ?? item.id}`);
              }}
            />
            {room && (
              <div className="saal-leute">
                {room.members.map((member) => (
                  <span
                    key={member.userId}
                    title={member.name}
                    style={{ background: member.color }}
                  >
                    {member.name.slice(0, 1).toUpperCase()}
                  </span>
                ))}
                {['😂', '😱', '😢', '❤️', '👏'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      react(emoji);
                    }}
                    aria-label={`Reaktion ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </header>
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
                {queue && (
                  <p>
                    {queue.name} · {queue.index + 1} von {queue.items.length}
                    {next && ` · Danach: ${queueTitle(next)}`}
                  </p>
                )}
              </div>
              <div className="bedienung-knoepfe" data-reihe="">
                {helpTrack && (
                  <Button
                    size="small"
                    icon="ear"
                    title="Zehn Sekunden zurück, mit Untertiteln (W)"
                    onClick={sayAgain}
                  >
                    Wie bitte?
                  </Button>
                )}
                <TrackMenu
                  ticket={ticket}
                  subtitle={subtitle}
                  canSearch={canSearch}
                  onPanel={setPanel}
                  onSubtitle={(index) => {
                    setSubtitle(index);
                    setHelping(false);
                    const chosen = ticket.file.subtitles.find(
                      (t) => t.index === index,
                    );
                    const burned = ticket.file.subtitles.find(
                      (t) => t.index === ticket.subtitleIndex,
                    );
                    // Bild-Untertitel muss der Server ins Bild rechnen.
                    if (
                      (chosen && !chosen.isText) ||
                      (burned && !burned.isText)
                    )
                      void load({
                        subtitleIndex: index,
                        startMs: Math.round(now),
                      });
                    else {
                      remember({ subtitleIndex: index });
                      void api
                        .put(`/items/${item.id}/tracks`, {
                          subtitleIndex: index,
                        })
                        .catch(() => undefined);
                    }
                  }}
                  onAudio={(index) => {
                    void load({ audioIndex: index, startMs: Math.round(now) });
                  }}
                />
                <QualityMenu
                  ticket={ticket}
                  limit={user.maxBitrate}
                  sound={preferences}
                  onSound={(change) => {
                    const startMs = Math.round(position());
                    savePreferences.mutate(change, {
                      onSuccess: () => {
                        void load({ startMs });
                      },
                      onError: toastError,
                    });
                  }}
                  rate={rate}
                  onRate={setRate}
                  onQuality={(limit) => {
                    void load({
                      startMs: Math.round(now),
                      ...limit,
                    });
                  }}
                />
                <label className="lautstaerke">
                  <button
                    type="button"
                    aria-label={volume > 0 ? 'Stumm schalten' : 'Ton an'}
                    onClick={() => {
                      setVolume((v) => (v > 0 ? 0 : 1));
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
                      setVolume(event.currentTarget.valueAsNumber);
                    }}
                  />
                </label>
                {output.canPip && (
                  <Button
                    size="small"
                    kind="plain"
                    icon="pip"
                    aria-label={
                      output.pip ? 'Bild-in-Bild beenden' : 'Bild-in-Bild'
                    }
                    onClick={output.togglePip}
                  />
                )}
                {output.canAirplay && (
                  <Button
                    size="small"
                    kind="plain"
                    icon="airplay"
                    aria-label="AirPlay"
                    onClick={output.showAirplay}
                  />
                )}
                <Button
                  size="small"
                  kind="plain"
                  icon={fullscreen ? 'unfull' : 'full'}
                  aria-label={fullscreen ? 'Vollbild beenden' : 'Vollbild'}
                  onClick={toggleFullscreen}
                />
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
              {...(stinger !== undefined && { stingerMs: stinger })}
              {...(ticket.trickplay && { trickplay: ticket.trickplay })}
              previewWidth={window.innerWidth < 760 ? 180 : 280}
              onSeek={seek}
              onHover={wake}
            />
            <div className="bedienung-fuss">
              <span>{timecode(now)}</span>
              <div className="bedienung-mitte" data-reihe="">
                {previous && (
                  <Button kind="plain" icon="back" onClick={playPrevious}>
                    {queue ? 'Voriger' : 'Vorige'}
                  </Button>
                )}
                <Button
                  kind="plain"
                  size="large"
                  icon="replay"
                  aria-label="Zehn Sekunden zurück"
                  onClick={() => {
                    jump(-10);
                  }}
                />
                <button
                  type="button"
                  className="hauptknopf"
                  data-hauptknopf=""
                  aria-label={paused ? 'Abspielen' : 'Anhalten'}
                  onClick={toggle}
                >
                  <Icon name={paused ? 'play' : 'pause'} size={30} />
                </button>
                <Button
                  kind="plain"
                  size="large"
                  icon="forward"
                  aria-label="Dreißig Sekunden vor"
                  onClick={() => {
                    jump(30);
                  }}
                />
                {next && (
                  <Button kind="plain" icon="next" onClick={playNext}>
                    {queue ? 'Nächster' : 'Nächste'}
                  </Button>
                )}
              </div>
              <span className="bedienung-ende">
                noch {timecode(remaining)}
                <em>endet um {clock(Date.now() + remaining / rate)}</em>
              </span>
            </div>
          </footer>
        </div>
      )}
    </div>
  );
}

/**
 * Der Kasch: Vor dem Film fahren im Kino schwarze Blenden auf das genaue
 * Bildformat. Eingebrannte Balken schneidet derselbe Ausschnitt weg, sodass
 * dort das Raumlicht steht statt eines toten Randes.
 */
function usePicture(
  box: RefObject<HTMLDivElement | null>,
  video: HTMLVideoElement | null,
  ticket: PlayTicket | undefined,
): { style: CSSProperties; below: boolean } {
  const [picture, setPicture] = useState<{
    style: CSSProperties;
    below: boolean;
  }>({ style: {}, below: false });
  const real = ticket?.lightTrack?.aspect;
  useLayoutEffect(() => {
    const frame = box.current;
    if (!frame || !video) return;
    const measure = () => {
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      const coded =
        video.videoWidth && video.videoHeight
          ? video.videoWidth / video.videoHeight
          : (real ?? 16 / 9);
      const w = Math.min(width, height * coded);
      const h = w / coded;
      // Messfehler unter 3 % nicht beschneiden, da fehlte sonst Bild.
      const differs = real !== undefined && Math.abs(real / coded - 1) > 0.03;
      const pictureW = differs && real < coded ? h * real : w;
      const pictureH = differs && real > coded ? w / real : h;
      const x = Math.max(0, (width - pictureW) / 2);
      const y = Math.max(0, (height - pictureH) / 2);
      setPicture({
        style: { '--kasch-x': `${String(x)}px`, '--kasch-y': `${String(y)}px` },
        // Hochkant ist unter dem Bild Platz genug für die Untertitel.
        below: y > 130 && height > width,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    video.addEventListener('loadedmetadata', measure);
    return () => {
      observer.disconnect();
      video.removeEventListener('loadedmetadata', measure);
    };
  }, [box, video, real]);
  return picture;
}

/** Warten als Startband: ein Zeiger, der im Kreis läuft wie vor alten Filmen. */
function Leader() {
  return (
    <div className="startband" role="status" aria-label="Lädt">
      <span />
    </div>
  );
}

function TrackMenu({
  ticket,
  subtitle,
  canSearch,
  onPanel,
  onSubtitle,
  onAudio,
}: {
  ticket: PlayTicket;
  subtitle: number;
  canSearch: boolean;
  onPanel: (panel: Panel) => void;
  onSubtitle: (index: number) => void;
  onAudio: (index: number) => void;
}) {
  const { audio, subtitles } = ticket.file;
  const entries: MenuEntry[] = [
    ...(audio.length > 1
      ? audio.map((track) => ({
          label: track.label,
          checked: track.index === ticket.audioIndex,
          icon: <Tick on={track.index === ticket.audioIndex} />,
          onSelect: () => {
            onAudio(track.index);
          },
        }))
      : []),
    {
      label: 'Keine Untertitel',
      separated: audio.length > 1,
      checked: subtitle < 0,
      icon: <Tick on={subtitle < 0} />,
      onSelect: () => {
        onSubtitle(-1);
      },
    },
    ...subtitles.map((track) => ({
      label: `Untertitel ${track.label}`,
      checked: track.index === subtitle,
      icon: <Tick on={track.index === subtitle} />,
      onSelect: () => {
        onSubtitle(track.index);
      },
    })),
  ];
  const panels: { panel: Panel; label: string }[] = [
    ...(subtitle >= 0
      ? [{ panel: 'delay' as const, label: 'Zeitversatz …' }]
      : []),
    ...(subtitles.length > 0
      ? [{ panel: 'look' as const, label: 'Aussehen der Untertitel …' }]
      : []),
    ...(canSearch
      ? [{ panel: 'search' as const, label: 'Untertitel suchen …' }]
      : []),
  ];
  entries.push(
    ...panels.map(({ panel, label }, i) => ({
      label,
      separated: i === 0,
      icon: <Tick on={false} />,
      onSelect: () => {
        onPanel(panel);
      },
    })),
  );
  if (audio.length <= 1 && subtitles.length === 0 && !canSearch) return null;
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

const Tick = ({ on }: { on: boolean }) => (
  <span style={{ width: 19, opacity: on ? 1 : 0 }}>
    <Icon name="check" size={19} />
  </span>
);

const QUALITIES = [
  { label: 'Original', maxBitrate: undefined, maxHeight: undefined },
  { label: '1080p, 12 Mbit/s', maxBitrate: 12_000_000, maxHeight: 1080 },
  { label: '720p, 5 Mbit/s', maxBitrate: 5_000_000, maxHeight: 720 },
  { label: '480p, 2 Mbit/s', maxBitrate: 2_000_000, maxHeight: 480 },
] as const;

function QualityMenu({
  ticket,
  limit,
  sound,
  onSound,
  rate,
  onRate,
  onQuality,
}: {
  ticket: PlayTicket;
  /** Höchste Übertragungsrate des Kontos. */
  limit: number | null;
  sound: Pick<Preferences, 'dialogBoost' | 'normalizeVolume'>;
  onSound: (change: Partial<Preferences>) => void;
  rate: number;
  onRate: (rate: number) => void;
  onQuality: (limit: {
    maxBitrate?: number | undefined;
    maxHeight?: number | undefined;
  }) => void;
}) {
  const [quality, setQuality] = useState(0);
  const entries: MenuEntry[] = [
    ...QUALITIES.flatMap((option, i) => {
      // Mehr als das Konto erlaubt, liefert der Server ohnehin nicht.
      if (limit && (option.maxBitrate ?? 0) > limit) return [];
      const entry: MenuEntry = {
        label:
          limit && !option.maxBitrate
            ? `Höchstens ${(limit / 1_000_000).toLocaleString('de-DE')} Mbit/s`
            : option.label,
        checked: i === quality,
        icon: <Tick on={i === quality} />,
        onSelect: () => {
          setQuality(i);
          onQuality({
            maxBitrate: option.maxBitrate,
            maxHeight: option.maxHeight,
          });
        },
      };
      return [entry];
    }),
    ...(
      [
        ['dialogBoost', 'Dialoge anheben'],
        ['normalizeVolume', 'Lautstärke angleichen'],
      ] as const
    ).map(([key, label], i) => ({
      label,
      separated: i === 0,
      checked: sound[key],
      icon: <Tick on={sound[key]} />,
      onSelect: () => {
        onSound({ [key]: !sound[key] });
      },
    })),
    ...[0.75, 1, 1.25, 1.5, 2].map((value, i) => ({
      label:
        value === 1
          ? 'Normales Tempo'
          : `Tempo ${value.toLocaleString('de-DE')}×`,
      separated: i === 0,
      checked: value === rate,
      icon: <Tick on={value === rate} />,
      onSelect: () => {
        onRate(value);
      },
    })),
  ];
  const how = {
    direct: 'Läuft unverändert vom Server.',
    remux: 'Neu verpackt, Bild unverändert.',
    transcode: 'Wird für diesen Browser umgerechnet.',
  }[ticket.method];
  return (
    <Menu
      label="Güte und Tempo"
      entries={entries}
      trigger={(props) => (
        <button
          type="button"
          className="knopf"
          data-art="plain"
          data-groesse="small"
          data-nur-zeichen=""
          aria-label="Güte und Tempo"
          title={[how, ...ticket.reasons].join(' ')}
          {...props}
        >
          <Icon name="speed" size={22} />
        </button>
      )}
    />
  );
}

const queueTitle = (item: QueueItem): string =>
  [item.seriesTitle, episodeLabel(item), item.title]
    .filter(Boolean)
    .join(' · ');

/** Die nächste Folge oder der nächste Titel der Liste schiebt sich herein. */
function NextUp({
  item,
  from,
  auto,
  ended,
  onPlay,
  onTimeout,
}: {
  item: QueueItem;
  /** Aus welcher Liste, und die wievielte Stelle. */
  from?: string;
  auto: boolean;
  ended: boolean;
  onPlay: () => void;
  /** Der Countdown ist abgelaufen. */
  onTimeout: () => void;
}) {
  const [closed, setClosed] = useState(false);
  const [left, setLeft] = useState(12);
  const counting = (auto || ended) && !closed;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => {
      setLeft((value) => value - 1);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [counting]);
  useEffect(() => {
    if (left === 0) onTimeout();
  }, [left, onTimeout]);
  if (closed) return null;
  const image = item.images.thumb ?? item.images.backdrop ?? item.images.poster;
  return (
    <motion.aside
      className="karte-naechste"
      initial={{ opacity: 0, x: 60 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: 'spring', stiffness: 260, damping: 30 }}
    >
      {image && <img src={sized(image.url, 360)} alt="" />}
      <div>
        <p>Als Nächstes {episodeLabel(item)}</p>
        <strong>{item.title}</strong>
        {from && <p>{[item.seriesTitle, from].filter(Boolean).join(' · ')}</p>}
        <div>
          <Button size="small" kind="primary" icon="play" onClick={onPlay}>
            {counting ? `In ${String(Math.max(0, left))} s` : 'Abspielen'}
          </Button>
          <Button
            size="small"
            onClick={() => {
              setClosed(true);
            }}
          >
            Abspann ansehen
          </Button>
        </div>
      </div>
      {counting && (
        <span
          className="karte-naechste-zeit"
          style={{ transform: `scaleX(${String(1 - left / 12)})` }}
        />
      )}
    </motion.aside>
  );
}

/** Saallicht an: kurz bewerten, dann zurück. */
function Credits({ item }: { item: CardItem }) {
  const mark = useMark();
  const [stars, setStars] = useState(item.stars);
  return (
    <motion.div
      className="saallicht"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.9 }}
    >
      <h2 className="breitwand entzerrt">{item.title}</h2>
      <p>Wie war’s? Der Abend steht jetzt in deinem Filmtagebuch.</p>
      <Stars
        size={46}
        value={stars}
        label={`Deine Bewertung für ${item.title}`}
        onChange={(value) => {
          setStars(value);
          mark.mutate({ id: item.id, flag: 'stars', value: value ?? null });
        }}
      />
      <div>
        <ButtonLink to="/karten" kind="primary" icon="ticket">
          Zum Tagebuch
        </ButtonLink>
        <ButtonLink to="/">Zur Startseite</ButtonLink>
      </div>
    </motion.div>
  );
}
