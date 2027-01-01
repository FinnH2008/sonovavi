import type { CardItem, HomeData } from '@sonovavi/core/browser';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { sized } from '../lib/api.js';
import {
  clock,
  duration,
  episodeLabel,
  progress,
  score,
  timecode,
  years,
} from '../lib/format.js';
import { decodeLight, lightAt, lifted, css } from '../lib/light.js';
import { useHome, useMark, useRemoveContinue } from '../lib/queries.js';
import { reducedMotion } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty } from '../shell/Shell.js';
import { backdropOf, setStage } from '../stage/stage.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { hrefOf } from '../ui/Card.js';
import { Icon } from '../ui/Icon.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import { Shelf } from '../ui/Shelf.js';
import { toast, toastError } from '../ui/toast.js';
import './home.css';

const HOLD_MS = 14_000;

export default function Home() {
  const { data, error, refetch } = useHome();
  useEffect(() => {
    document.title = 'Sonovavi';
  }, []);
  if (error)
    return (
      <div className="seite">
        <Empty
          icon="refresh"
          title="Die Startseite lädt nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                void refetch();
              }}
            >
              Noch einmal versuchen
            </Button>
          }
        >
          {error.message}
        </Empty>
      </div>
    );
  if (!data) return <div className="seite-laedt" />;
  if (data.hero.length === 0 && data.rows.every((row) => row.empty))
    return <Nothing />;
  return <Loaded data={data} />;
}

function Nothing() {
  const user = useUser();
  return (
    <div className="seite">
      <Empty
        icon="film"
        title="Noch ist der Saal leer"
        action={
          user.isAdmin && (
            <ButtonLink to="/verwaltung" kind="primary" first>
              Zur Mediathek
            </ButtonLink>
          )
        }
      >
        {user.isAdmin
          ? 'Lege einen Ordner mit Filmen, Serien oder Videos fest. Danach füllt sich diese Seite von selbst.'
          : 'Sobald Filme eingelesen sind, stehen sie hier.'}
      </Empty>
    </div>
  );
}

function Loaded({ data }: { data: HomeData }) {
  const [index, setIndex] = useState(0);
  const hero = data.hero[index % Math.max(1, data.hero.length)];
  const scrolled = useRef(false);
  const { mutate } = useRemoveContinue();
  const remove = useCallback(
    (item: CardItem) => {
      mutate(item.id, {
        onSuccess: () => {
          toast(
            `„${item.seriesTitle ?? item.title}“ entfernt. Beim nächsten Abspielen ist der Titel wieder da.`,
          );
        },
        onError: toastError,
      });
    },
    [mutate],
  );

  // Beim Rollen tritt die Leinwand zurück, bleibt aber als Schimmer da.
  useEffect(() => {
    if (!hero) return;
    const update = () => {
      const past = window.scrollY > window.innerHeight * 0.34;
      if (past === scrolled.current) return;
      scrolled.current = past;
      setStage(
        past
          ? { dim: 0.62 }
          : { dim: 0, image: backdropOf(hero), colors: hero.colors },
      );
    };
    scrolled.current = window.scrollY > window.innerHeight * 0.34;
    setStage({
      image: backdropOf(hero),
      colors: hero.colors,
      dim: scrolled.current ? 0.62 : 0,
    });
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
    };
  }, [hero]);

  const next = useCallback(() => {
    setIndex((now) => (now + 1) % Math.max(1, data.hero.length));
  }, [data.hero.length]);

  return (
    <div className="start">
      {hero && (
        <Hero
          key={hero.id}
          item={hero}
          all={data.hero}
          index={index}
          onPick={setIndex}
          onDone={next}
        />
      )}
      <div className="start-reihen" data-ohne-held={hero ? undefined : ''}>
        {data.shelves.map((shelf) => (
          <Shelf
            key={shelf.id}
            {...shelf}
            stage
            plays={shelf.id === 'continue' || shelf.id === 'almost-done'}
            remove={
              shelf.id === 'continue' || shelf.id === 'almost-done'
                ? remove
                : undefined
            }
          />
        ))}
        <p className="start-anpassen">
          <ButtonLink
            to="/einstellungen/startseite"
            kind="plain"
            icon="settings"
          >
            Startseite anpassen
          </ButtonLink>
        </p>
      </div>
    </div>
  );
}

function Hero({
  item,
  all,
  index,
  onPick,
  onDone,
}: {
  item: CardItem;
  all: readonly CardItem[];
  index: number;
  onPick: (index: number) => void;
  onDone: () => void;
}) {
  const mark = useMark();
  const box = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const paused = useRef(false);

  /**
   * Der Titel hält sich, solange ein Abspielkopf durch seine Lichtspur läuft.
   * Dabei färbt die Szene unter dem Kopf den Raum: Man sieht dem Film beim
   * Leuchten zu, ohne ihn zu starten.
   */
  useEffect(() => {
    const light = item.light ? decodeLight(item.light) : undefined;
    const still = reducedMotion();
    let frame = 0;
    let before = performance.now();
    let elapsed = 0;
    const step = (now: number) => {
      const delta = Math.min(100, now - before);
      before = now;
      const visible =
        window.scrollY < window.innerHeight * 0.34 && !document.hidden;
      if (visible && !paused.current) elapsed += delta;
      const at = Math.min(1, elapsed / HOLD_MS);
      strip.current?.style.setProperty('--kopf', at.toFixed(4));
      if (light && visible)
        strip.current?.style.setProperty(
          '--szene',
          css(lifted(lightAt(light, at), 90, 1.6)),
        );
      if (elapsed >= HOLD_MS && all.length > 1) {
        onDone();
        return;
      }
      frame = requestAnimationFrame(step);
    };
    if (!still) frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [item, all.length, onDone]);

  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onPointerUp = (event: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || event.pointerType === 'mouse') return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) > 60 && Math.abs(event.clientY - start.y) < 60)
      onPick((index + (dx < 0 ? 1 : -1) + all.length) % all.length);
  };

  const seen = progress(item);
  const runs = item.type === 'movie' || item.type === 'video';
  const rest = (item.runtimeMs ?? 0) - item.positionMs;
  const logo = item.images.logo;

  return (
    <section
      ref={box}
      className="held"
      data-anker=""
      onPointerDown={(event) => {
        swipe.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        swipe.current = null;
      }}
    >
      <div
        className="held-text"
        onPointerEnter={() => {
          paused.current = true;
        }}
        onPointerLeave={() => {
          paused.current = false;
        }}
        onFocus={() => {
          paused.current = true;
        }}
        onBlur={() => {
          paused.current = false;
        }}
      >
        {logo ? (
          <h1 className="held-logo entzerrt">
            <img src={sized(logo.url, 560)} alt={item.title} />
          </h1>
        ) : (
          <h1
            className="breitwand entzerrt"
            data-lang={item.title.length > 22 ? '' : undefined}
          >
            {item.type === 'episode' ? item.seriesTitle : item.title}
          </h1>
        )}
        <p className="held-daten taucht-auf" style={{ '--i': 4 }}>
          {[
            item.type === 'episode' ? episodeLabel(item) : years(item),
            item.genres.slice(0, 2).join(', '),
            duration(item.runtimeMs),
          ]
            .filter(Boolean)
            .map((part) => (
              <span key={part}>{part}</span>
            ))}
          {item.score !== undefined && (
            <span className="held-wertung">
              <Icon name="star" size={16} filled />
              {score(item.score)}
            </span>
          )}
          {item.ratingLabel && <Certificate label={item.ratingLabel} />}
          {item.badges.map((badge) => (
            <span key={badge} className="held-marke">
              {badge}
            </span>
          ))}
        </p>
        <p className="held-inhalt taucht-auf" style={{ '--i': 6 }}>
          {item.tagline ?? item.overview}
        </p>
        <div className="held-knoepfe taucht-auf" style={{ '--i': 8 }}>
          <ButtonLink
            to={
              runs || item.type === 'episode'
                ? `/abspielen/${item.id}`
                : hrefOf(item)
            }
            kind="primary"
            size="large"
            icon="play"
            first
          >
            {seen > 0
              ? `Weiter ab ${timecode(item.positionMs)}`
              : runs || item.type === 'episode'
                ? 'Abspielen'
                : 'Zur Serie'}
          </ButtonLink>
          {(runs || item.type === 'episode') && (
            <ButtonLink to={hrefOf(item)} size="large">
              Mehr dazu
            </ButtonLink>
          )}
          <Button
            size="large"
            icon={item.favorite ? 'check' : 'plus'}
            aria-pressed={item.favorite}
            aria-label={
              item.favorite ? 'Von der Merkliste nehmen' : 'Auf die Merkliste'
            }
            onClick={() => {
              mark.mutate({
                id: item.id,
                flag: 'favorite',
                value: !item.favorite,
              });
            }}
          />
          {runs && rest > 0 && (
            <span className="held-ende">
              Jetzt gestartet, endet um {clock(Date.now() + rest)}
            </span>
          )}
        </div>
      </div>
      <div ref={strip} className="held-spur">
        <span className="held-schein" />
        <Lichtspur light={item.light} className="held-licht" />
        <span className="held-kopf" />
      </div>
      {all.length > 1 && (
        <div className="held-punkte" role="group" aria-label="Empfehlungen">
          {all.map((entry, i) => (
            <button
              key={entry.id}
              type="button"
              tabIndex={-1}
              aria-label={entry.title}
              aria-current={i === index}
              onClick={() => {
                onPick(i);
              }}
              style={{
                background: `linear-gradient(90deg, ${entry.colors.join(', ') || '#444, #888'})`,
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}

const FSK: Record<string, string> = {
  '0': '#f4f0e6',
  '6': '#ffd94a',
  '12': '#61c06a',
  '16': '#4aa6e8',
  '18': '#f0524a',
};
/** Altersfreigabe in den bekannten Farben, wenn es eine deutsche ist. */
export function Certificate({ label }: { label: string }) {
  const age = /FSK[\s-]*(\d+)/i.exec(label)?.[1];
  const color = age ? FSK[age] : undefined;
  return (
    <span
      className="freigabe"
      style={color ? { background: color, color: '#0b0a0c' } : {}}
      title={label}
    >
      {age ?? label}
    </span>
  );
}
