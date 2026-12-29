import type { WallItem } from '@sonovavi/core/browser';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { sized } from '../lib/api.js';
import { duration, plural } from '../lib/format.js';
import { decodeLight, lightAt, lifted, css, type Rgb } from '../lib/light.js';
import { useWall } from '../lib/queries.js';
import { navigate, reducedMotion, useSearchState } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { setStage } from '../stage/stage.js';
import { ButtonLink } from '../ui/Button.js';
import { Choice } from '../ui/controls.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import './archiv.css';

/**
 * Das Archiv zeigt alle Filme zugleich: Jeder steht als Lichtstreif im
 * Regal, oben der Anfang, unten das Ende, so hoch wie er lang ist. Nach
 * Farbe geordnet wird aus einer Sammlung ein Bild.
 */
const ORDERS = {
  hue: { label: 'Farbe', from: 'warm', to: 'kühl' },
  brightness: { label: 'Helligkeit', from: 'dunkel', to: 'hell' },
  tempo: { label: 'Tempo', from: 'ruhig', to: 'rasant' },
  year: { label: 'Jahr', from: 'früher', to: 'heute' },
  runtimeMs: { label: 'Länge', from: 'kurz', to: 'lang' },
  title: { label: 'Titel', from: 'A', to: 'Z' },
} as const;
type Order = keyof typeof ORDERS;
const ORDER_OPTIONS = (Object.keys(ORDERS) as Order[]).map((value) => ({
  value,
  label: ORDERS[value].label,
}));

function sortItems(items: readonly WallItem[], order: Order): WallItem[] {
  return [...items].sort((a, b) => {
    if (order === 'title') return a.title.localeCompare(b.title, 'de');
    if (order === 'hue') return hueRank(a) - hueRank(b);
    return (a[order] ?? 0) - (b[order] ?? 0);
  });
}
/** Farbkreis ab Rot; fast Farbloses kommt ans Ende statt zwischen die Töne. */
function hueRank(item: WallItem): number {
  const bytes = decodeLight(item.light);
  let spread = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const r = bytes[i] ?? 0;
    const g = bytes[i + 1] ?? 0;
    const b = bytes[i + 2] ?? 0;
    spread += Math.max(r, g, b) - Math.min(r, g, b);
  }
  const pale = spread / Math.max(1, bytes.length / 3) < 9;
  const turned = item.hue > 340 ? item.hue - 360 : item.hue;
  return pale ? 1000 + item.brightness : turned;
}

export default function Archiv() {
  const { data, error, refetch } = useWall();
  const [order, setOrder] = useSearchState('nach');
  const chosen: Order = order in ORDERS ? (order as Order) : 'hue';

  if (error)
    return (
      <Page title="Archiv">
        <Empty
          icon="refresh"
          title="Das Archiv lädt nicht"
          action={
            <button
              type="button"
              className="knopf"
              data-art="primary"
              onClick={() => {
                void refetch();
              }}
            >
              Noch einmal versuchen
            </button>
          }
        >
          {error.message}
        </Empty>
      </Page>
    );
  if (data?.length === 0)
    return (
      <Page title="Archiv">
        <Empty icon="strips" title="Noch kein Licht">
          Hier steht jeder Film als Streifen aus seinen eigenen Farben, sobald
          der Server ihn einmal durchgesehen hat.
        </Empty>
      </Page>
    );
  return (
    <div className="archiv">
      <header className="archiv-kopf">
        <div>
          <h1 className="breitwand entzerrt">Archiv</h1>
          {data && (
            <p>
              {plural(data.length, 'Film', 'Filme')} als Licht. Jeder Streifen
              läuft von oben nach unten durch den ganzen Film, seine Höhe ist
              die Laufzeit.
            </p>
          )}
        </div>
        <Choice
          label="Ordnen nach"
          options={ORDER_OPTIONS}
          value={chosen}
          onChange={setOrder}
        />
      </header>
      {data && <Wall items={data} order={chosen} />}
    </div>
  );
}

interface Strip {
  item: WallItem;
  picture: HTMLCanvasElement;
  slot: number;
  speed: number;
  target: number;
  grown: number;
}

function picture(item: WallItem): HTMLCanvasElement {
  const bytes = decodeLight(item.light);
  const count = Math.max(1, Math.floor(bytes.length / 3));
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = count;
  const context = canvas.getContext('2d');
  if (context) {
    const image = context.createImageData(1, count);
    for (let i = 0; i < count; i += 1)
      image.data.set(
        [
          ...lifted(
            [bytes[i * 3] ?? 0, bytes[i * 3 + 1] ?? 0, bytes[i * 3 + 2] ?? 0],
            30,
            1.3,
          ),
          255,
        ],
        i * 4,
      );
    context.putImageData(image, 0, 0);
  }
  return canvas;
}

function Wall({ items, order }: { items: readonly WallItem[]; order: Order }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strips = useRef<Strip[]>([]);
  const pointer = useRef({ x: 0.5, strength: 0, wanted: 0 });
  const frame = useRef(0);
  const [picked, setPicked] = useState<WallItem>();
  const pickedId = useRef<string>(undefined);
  const sorted = useMemo(() => sortItems(items, order), [items, order]);
  const longest = useMemo(
    () => Math.max(1, ...items.map((item) => item.runtimeMs)),
    [items],
  );

  /**
   * Ort eines Platzes als stetige Funktion: Rund um den Zeiger wird die Wand
   * gedehnt, der Rest rückt zusammen. Weil sie stetig ist, dürfen Streifen
   * beim Umordnen auch zwischen zwei Plätzen stehen.
   */
  const geometry = useCallback(
    (width: number) => {
      const count = items.length;
      const total = Math.min(width, count * 92);
      const left = (width - total) / 2;
      const unit = total / Math.max(1, count);
      const focus = pointer.current.x * count;
      const wide = Math.min(150, width * 0.24);
      const boost = Math.max(0, wide / unit - 1) * pointer.current.strength;
      const reach = Math.max(1.1, 46 / unit);
      const bend = (slot: number) =>
        slot + boost * reach * Math.tanh((slot - focus) / reach);
      const start = bend(0);
      const size = bend(count) - start;
      return (slot: number) => left + ((bend(slot) - start) / size) * total;
    },
    [items.length],
  );

  const draw = useCallback(() => {
    frame.current = 0;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * scale))
      canvas.width = Math.round(width * scale);
    if (canvas.height !== Math.round(height * scale))
      canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;

    let moving = false;
    const hand = pointer.current;
    if (Math.abs(hand.wanted - hand.strength) > 0.003) {
      hand.strength += (hand.wanted - hand.strength) * 0.16;
      moving = true;
    }
    const at = geometry(width);
    const floor = height * 0.84;
    const calm = reducedMotion();
    for (const strip of strips.current) {
      // Gedämpfte Feder: Beim Umordnen wandern alle Streifen aneinander vorbei.
      const pull = (strip.target - strip.slot) * 0.032;
      strip.speed = (strip.speed + pull) * 0.8;
      if (calm || Math.abs(pull) + Math.abs(strip.speed) < 0.0006) {
        strip.slot = strip.target;
        strip.speed = 0;
      } else {
        strip.slot += strip.speed;
        moving = true;
      }
      if (strip.grown < 1) {
        strip.grown = calm ? 1 : Math.min(1, strip.grown + 0.026);
        moving = true;
      }
      const delay = (strip.target / Math.max(1, items.length)) * 0.55;
      const f = Math.min(1, Math.max(0, (strip.grown * 1.55 - delay) / 1));
      const rise = 1 - (1 - f) ** 4;
      const x = at(strip.slot);
      const w = at(strip.slot + 1) - x;
      const gap = Math.min(3, w * 0.16);
      const h =
        Math.max(0.08, strip.item.runtimeMs / longest) * floor * 0.94 * rise;
      const chosen = strip.item.id === pickedId.current;
      const shade = 1 - hand.strength * (chosen ? 0 : 0.42);
      context.globalAlpha = shade;
      const top = floor - h;
      if (w > 5) {
        context.save();
        context.beginPath();
        context.roundRect(x, top, w - gap, h, Math.min(8, w * 0.22));
        context.clip();
        context.drawImage(strip.picture, x, top, w - gap, h);
        context.restore();
      } else context.drawImage(strip.picture, x, top, w - gap, h);
      // Spiegelung im blanken Boden.
      context.save();
      context.globalAlpha = shade * 0.4;
      context.translate(0, floor * 2 + 5);
      context.scale(1, -1);
      context.drawImage(strip.picture, x, floor, w - gap, h * 0.4);
      context.restore();
    }
    context.globalAlpha = 1;
    const fade = context.createLinearGradient(0, floor, 0, height);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    context.globalCompositeOperation = 'destination-out';
    context.fillStyle = fade;
    context.fillRect(0, floor + 5, width, height - floor);
    context.globalCompositeOperation = 'source-over';
    if (moving) frame.current = requestAnimationFrame(draw);
  }, [geometry, items.length, longest]);

  const redraw = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    const known = new Map(strips.current.map((s) => [s.item.id, s]));
    strips.current = sorted.map((item, target) => {
      const before = known.get(item.id);
      return before
        ? { ...before, item, target }
        : {
            item,
            target,
            slot: target,
            speed: 0,
            grown: 0,
            picture: picture(item),
          };
    });
    redraw();
  }, [sorted, redraw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [redraw]);

  const pick = useCallback(
    (item: WallItem | undefined) => {
      if (item?.id === pickedId.current) return;
      pickedId.current = item?.id;
      setPicked(item);
      redraw();
    },
    [redraw],
  );

  // Der gewählte Film leuchtet in den Raum.
  useEffect(() => {
    if (!picked) {
      setStage({ image: undefined, colors: [], dim: 1 });
      return;
    }
    const light = decodeLight(picked.light);
    const tones = ([0.12, 0.5, 0.82] as const)
      .map((at): Rgb => lightAt(light, at))
      .sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]))
      .map((tone) => css(lifted(tone, 40, 1.1)));
    const timer = setTimeout(() => {
      setStage({
        image: picked.backdrop ? sized(picked.backdrop, 960) : undefined,
        colors: tones,
        dim: 0.7,
      });
    }, 180);
    return () => {
      clearTimeout(timer);
    };
  }, [picked]);

  const find = (clientX: number): WallItem | undefined => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (!box) return undefined;
    const x = clientX - box.left;
    const at = geometry(box.width);
    let low = 0;
    let high = sorted.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (at(middle) <= x) low = middle;
      else high = middle - 1;
    }
    return x >= at(0) && x <= at(sorted.length) ? sorted[low] : undefined;
  };
  const follow = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const total = Math.min(box.width, items.length * 92);
    const left = (box.width - total) / 2;
    pointer.current.x = Math.min(
      1,
      Math.max(0, (event.clientX - box.left - left) / total),
    );
    pointer.current.wanted = 1;
    pick(find(event.clientX));
    redraw();
  };
  const leave = () => {
    pointer.current.wanted = 0;
    redraw();
  };
  const step = (sign: number) => {
    const now = sorted.findIndex((item) => item.id === pickedId.current);
    const next = Math.min(
      sorted.length - 1,
      Math.max(0, now < 0 ? 0 : now + sign),
    );
    pointer.current.x = (next + 0.5) / sorted.length;
    pointer.current.wanted = 1;
    pick(sorted[next]);
    redraw();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      step(event.key === 'ArrowRight' ? 1 : -1);
    } else if (event.key === 'Enter' && picked) navigate(`/titel/${picked.id}`);
  };

  const ends = ORDERS[order];
  return (
    <>
      <div className="wand" data-anker="">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          data-zuerst=""
          role="slider"
          aria-label="Filme im Archiv, mit Pfeiltasten durchgehen"
          aria-valuemin={1}
          aria-valuemax={sorted.length}
          aria-valuenow={
            picked ? sorted.findIndex((i) => i.id === picked.id) + 1 : 1
          }
          aria-valuetext={picked?.title ?? 'nichts gewählt'}
          onPointerMove={(event) => {
            if (event.pointerType === 'mouse' || event.buttons) follow(event);
          }}
          onPointerDown={(event) => {
            if (event.pointerType !== 'mouse')
              event.currentTarget.setPointerCapture(event.pointerId);
            follow(event);
          }}
          onPointerLeave={leave}
          onClick={(event) => {
            // Mit dem Finger wählt der erste Tipp nur aus.
            const mouse = event.nativeEvent as globalThis.PointerEvent;
            const item = find(event.clientX);
            if (item && mouse.pointerType === 'mouse')
              navigate(`/titel/${item.id}`);
          }}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible') && !picked)
              step(1);
          }}
          onBlur={leave}
          onKeyDown={onKeyDown}
        />
        <div className="wand-achse" aria-hidden="true">
          <span>{ends.from}</span>
          <span>{ends.to}</span>
        </div>
      </div>
      <aside className="wand-film" data-leer={picked ? undefined : ''}>
        {picked && (
          <div key={picked.id}>
            {picked.poster && <img src={sized(picked.poster, 160)} alt="" />}
            <div>
              <h2 className="breitwand">{picked.title}</h2>
              <p>
                {[picked.year, duration(picked.runtimeMs), look(picked)]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <Lichtspur light={picked.light} className="wand-spur" />
            </div>
            <ButtonLink to={`/titel/${picked.id}`} kind="primary">
              Zum Film
            </ButtonLink>
          </div>
        )}
      </aside>
    </>
  );
}

function look(item: WallItem): string {
  const light =
    item.brightness < 0.2
      ? 'dunkel'
      : item.brightness < 0.36
        ? 'gedämpft'
        : 'hell';
  const pace =
    item.tempo < 8 ? 'ruhig' : item.tempo < 18 ? 'schnell' : 'rasant';
  return `${light} und ${pace}`;
}
