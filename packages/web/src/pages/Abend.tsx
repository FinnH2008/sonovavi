import type {
  CardItem,
  EveningPoint,
  EveningSuggestion,
} from '@sonovavi/core/browser';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { api, sized } from '../lib/api.js';
import { clock, duration, episodeLabel } from '../lib/format.js';
import { Link } from '../lib/router.js';
import { Empty } from '../shell/Shell.js';
import { backdropOf, setStage } from '../stage/stage.js';
import { ButtonLink } from '../ui/Button.js';
import { hrefOf } from '../ui/Card.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import './abend.css';

const MINUTE = 60_000;
const STEP = 5;
const MIN = 30;
const MAX = 360;

/**
 * Das Abendprogramm fragt nicht nach Genres, sondern danach, wann Schluss
 * sein soll und wonach einem ist. Beides steckt in einem Satz, den man mit
 * der Hand verändert.
 */
export default function Abend() {
  const [now, setNow] = useState(() => Date.now());
  const [minutes, setMinutes] = useState(() => suggestMinutes(new Date()));
  const [mood, setMood] = useState<{ light: number; pace: number }>();
  const { data: field } = useQuery({
    queryKey: ['abend', 'feld'],
    queryFn: () => api.get<EveningPoint[]>('/evening/field'),
  });
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  // Erst fragen, wenn die Hand kurz ruht.
  const wish = useMemo(
    () => ({
      availableMs: minutes * MINUTE,
      ...(mood && {
        light: Math.round(mood.light * 50) / 50,
        pace: Math.round(mood.pace * 50) / 50,
      }),
    }),
    [minutes, mood],
  );
  const [asked, setAsked] = useState(wish);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAsked(wish);
    }, 160);
    return () => {
      clearTimeout(timer);
    };
  }, [wish]);
  const { data: programs, isPending } = useQuery({
    queryKey: ['abend', asked],
    queryFn: () => api.post<EveningSuggestion[]>('/evening', asked),
    placeholderData: keepPreviousData,
  });

  const first = programs?.[0]?.items[0];
  useEffect(() => {
    setStage({
      image: first ? backdropOf(first) : undefined,
      colors: first?.colors ?? [],
      dim: 0.62,
    });
  }, [first]);

  const end = now + minutes * MINUTE;
  return (
    <div className="abend">
      <section className="abend-wunsch">
        <h1 className="abend-satz">
          Um <EndTime value={end} /> soll Schluss sein.
          <span>{mood ? moodSentence(mood) : 'Wonach ist dir?'}</span>
        </h1>
        <Ruler now={now} minutes={minutes} onChange={setMinutes} />
      </section>
      <Field
        points={field ?? []}
        minutes={minutes}
        chosen={programs?.flatMap((p) => p.items.map((i) => i.id)) ?? []}
        value={mood}
        onChange={setMood}
      />
      <section className="abend-programme" aria-live="polite">
        {programs?.map((program, i) => (
          <Program
            key={program.items.map((item) => item.id).join()}
            program={program}
            start={now}
            index={i}
          />
        ))}
        {programs?.length === 0 && !isPending && (
          <Empty icon="moon" title="Das wird knapp">
            In {duration(minutes * MINUTE)} passt nichts aus deiner Mediathek.
            Gib dem Abend etwas mehr Zeit.
          </Empty>
        )}
        <p className="abend-gemeinsam">
          Ihr schaut an verschiedenen Orten?{' '}
          <Link to="/saal">Gemeinsam schauen</Link>
        </p>
      </section>
    </div>
  );
}

/** Abends bis etwa 23 Uhr, tagsüber zwei Stunden. */
function suggestMinutes(at: Date): number {
  const left = 23 * 60 - (at.getHours() * 60 + at.getMinutes());
  const wanted = left >= 80 && left <= 300 ? left : 135;
  return Math.round(wanted / STEP) * STEP;
}

function moodSentence({
  light,
  pace,
}: {
  light: number;
  pace: number;
}): string {
  const tone =
    light < 0.28
      ? 'dunkel'
      : light < 0.5
        ? 'gedämpft'
        : light < 0.74
          ? 'hell'
          : 'strahlend hell';
  const tempo =
    pace < 0.25
      ? 'sehr ruhig'
      : pace < 0.45
        ? 'ruhig'
        : pace < 0.7
          ? 'zügig'
          : 'rasant';
  return `Es darf ${tone} sein und ${tempo}.`;
}

/** Ziffern, die beim Wechsel wie Klappzahlen umschlagen. */
function EndTime({ value }: { value: number }) {
  return (
    <time className="abend-uhr">
      {[...clock(value)].map((char, i) => (
        <span key={`${String(i)}${char}`}>{char}</span>
      ))}
    </time>
  );
}

function Ruler({
  now,
  minutes,
  onChange,
}: {
  now: number;
  minutes: number;
  onChange: (minutes: number) => void;
}) {
  const hours: { at: number; label: string }[] = [];
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  for (let i = 1; i <= MAX / 60 + 1; i += 1) {
    const time = next.getTime() + i * 60 * MINUTE;
    const at = (time - now) / MINUTE / MAX;
    if (at > 0.02 && at < 0.985) hours.push({ at, label: clock(time) });
  }
  return (
    <div
      className="abend-lineal"
      style={{ '--wert': minutes / MAX, '--ab': MIN / MAX }}
      data-anker=""
    >
      <input
        type="range"
        min={MIN}
        max={MAX}
        step={STEP}
        value={minutes}
        aria-label="Wann soll Schluss sein?"
        aria-valuetext={clock(now + minutes * MINUTE)}
        data-zuerst=""
        onChange={(event) => {
          onChange(event.currentTarget.valueAsNumber);
        }}
      />
      <span className="abend-strecke" aria-hidden="true">
        <em>{duration(minutes * MINUTE)}</em>
      </span>
      <ol aria-hidden="true">
        {hours.map((hour) => (
          <li key={hour.label} style={{ left: `${String(hour.at * 100)}%` }}>
            {hour.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Abstand zum Rand, damit auch Punkte ganz außen vollständig im Feld liegen. */
const INSET = 30;
const along = (share: number) =>
  `calc(${String(INSET)}px + ${String(share)} * (100% - ${String(2 * INSET)}px))`;
const at = (pace: number, light: number) => ({
  left: along(pace),
  bottom: along(light),
});

/**
 * Das Stimmungsfeld: Jeder Film steht dort, wo er gemessen wurde. Wer den
 * Griff verschiebt, sieht sofort, in welcher Gesellschaft er landet.
 */
function Field({
  points,
  minutes,
  chosen,
  value,
  onChange,
}: {
  points: readonly EveningPoint[];
  minutes: number;
  chosen: readonly string[];
  value: { light: number; pace: number } | undefined;
  onChange: (value: { light: number; pace: number } | undefined) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const place = (event: PointerEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    onChange({
      pace: clamp(
        (event.clientX - rect.left - INSET) / (rect.width - 2 * INSET),
      ),
      light: clamp(
        1 - (event.clientY - rect.top - INSET) / (rect.height - 2 * INSET),
      ),
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const now = value ?? { light: 0.5, pace: 0.5 };
    const by = 0.06;
    const move: Record<string, [number, number]> = {
      ArrowUp: [by, 0],
      ArrowDown: [-by, 0],
      ArrowRight: [0, by],
      ArrowLeft: [0, -by],
    };
    const delta = move[event.key];
    if (!delta) return;
    const light = now.light + delta[0];
    const pace = now.pace + delta[1];
    // Am Rand gibt das Feld die Pfeiltaste wieder frei.
    if (light < 0 || light > 1 || pace < 0 || pace > 1) return;
    event.preventDefault();
    event.stopPropagation();
    onChange({ light, pace });
  };
  const picked = new Set(chosen);
  return (
    <section className="abend-feld-rahmen">
      <div
        ref={box}
        className="abend-feld"
        role="group"
        aria-label="Stimmung: rechts schneller, oben heller"
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          place(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons) place(event);
        }}
        onKeyDown={onKeyDown}
      >
        {points.map((point) => (
          <i
            key={point.id}
            title={point.title}
            data-gewaehlt={picked.has(point.id) ? '' : undefined}
            data-zu-lang={point.runtimeMs > minutes * MINUTE ? '' : undefined}
            style={{ ...at(point.pace, point.light), background: point.color }}
          />
        ))}
        <span
          className="abend-griff"
          data-ruht={value ? undefined : ''}
          style={at(value?.pace ?? 0.5, value?.light ?? 0.5)}
        />
      </div>
      <span className="abend-achse" data-seite="oben">
        hell
      </span>
      <span className="abend-achse" data-seite="unten">
        dunkel
      </span>
      <span className="abend-achse" data-seite="links">
        ruhig
      </span>
      <span className="abend-achse" data-seite="rechts">
        rasant
      </span>
      {value && (
        <button
          type="button"
          className="abend-egal"
          onClick={() => {
            onChange(undefined);
          }}
        >
          Mir egal
        </button>
      )}
    </section>
  );
}

function Program({
  program,
  start,
  index,
}: {
  program: EveningSuggestion;
  start: number;
  index: number;
}) {
  const lead = program.items[0];
  if (!lead) return null;
  let at = start;
  const stops = program.items.map((item) => {
    const from = at;
    const length = (item.runtimeMs ?? 0) - item.positionMs;
    at += length + 5 * MINUTE;
    return { item, from, length };
  });
  const image = lead.images.backdrop ?? lead.images.thumb ?? lead.images.poster;
  const spare = Math.round(program.spareMs / MINUTE);
  return (
    <article className="programm taucht-auf" style={{ '--i': index * 2 }}>
      <Link to={hrefOf(lead)} className="programm-bild" tabIndex={-1}>
        {image && <img src={sized(image.url, 420)} alt="" />}
      </Link>
      <div className="programm-text">
        <h2 className="breitwand">{titleOf(program.items)}</h2>
        <p>
          {program.items.length > 1
            ? program.items
                .map((item) =>
                  item.type === 'episode' ? episodeLabel(item) : item.title,
                )
                .join(', dann ')
            : (lead.tagline ?? lead.genres.slice(0, 3).join(', '))}
        </p>
        <ol className="programm-lauf">
          {stops.map((stop) => (
            <li key={stop.item.id} style={{ flexGrow: stop.length }}>
              <Lichtspur light={stop.item.light} />
              <span>{clock(stop.from)}</span>
            </li>
          ))}
          {spare >= 4 && (
            <li
              className="programm-luft"
              style={{ flexGrow: program.spareMs }}
            />
          )}
        </ol>
        <footer>
          <ButtonLink
            to={`/abspielen/${lead.id}`}
            icon="play"
            kind={index === 0 ? 'primary' : 'quiet'}
          >
            {lead.positionMs > 0 ? 'Weiterschauen' : 'Film ab'}
          </ButtonLink>
          <span>
            Schluss um {clock(start + program.totalMs)}
            {spare >= 1 ? `, ${String(spare)} Min. Luft` : ', auf die Minute'}
          </span>
        </footer>
      </div>
    </article>
  );
}

function titleOf(items: readonly CardItem[]): string {
  const [first] = items;
  if (!first) return '';
  if (first.type === 'episode') return first.seriesTitle ?? first.title;
  return first.title;
}
