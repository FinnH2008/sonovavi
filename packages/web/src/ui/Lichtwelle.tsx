import type {
  ApiSegment,
  ApiTrickplay,
  Chapter,
  PlayPart,
} from '@sonovavi/core/browser';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { timecode } from '../lib/format.js';
import { css, decodeLight, lifted, lightAt } from '../lib/light.js';
import { reducedMotion } from '../lib/router.js';
import { Szenenbild } from './Szenenbild.js';
import './lichtwelle.css';

/**
 * Die große Lichtspur zum Greifen. Farbe ist das Licht der Szene, Höhe das
 * Schnitttempo: Ruhige Szenen liegen flach, Verfolgungsjagden schlagen aus.
 * Damit liest sich ein Film wie ein Lied als Wellenform.
 */
export interface LichtwelleHandle {
  setTime(ms: number): void;
}

interface Props {
  colors: string | undefined;
  tempo: readonly number[] | undefined;
  durationMs: number;
  /** Startwert; danach läuft die Zeit über `setTime`, ohne neu zu rendern. */
  timeMs?: number;
  /** Ohne Abspielkopf leuchtet die ganze Welle. */
  showsProgress?: boolean;
  segments?: readonly ApiSegment[];
  chapters?: readonly Chapter[];
  stingerMs?: number;
  trickplay?: ApiTrickplay;
  /** Bei mehreren Teilen hat jeder seine eigenen Vorschaubilder. */
  parts?: readonly PlayPart[];
  previewWidth?: number;
  onSeek: (ms: number) => void;
  onHover?: (ms: number | null) => void;
  label: string;
  handle?: Ref<LichtwelleHandle>;
}

const GAP = 2;

export function Lichtwelle({
  colors,
  tempo,
  durationMs,
  timeMs = 0,
  showsProgress = true,
  segments = [],
  chapters = [],
  stingerMs,
  trickplay,
  parts,
  previewWidth = 240,
  onSeek,
  onHover,
  label,
  handle,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const time = useRef(timeMs);
  const pointer = useRef<{ at: number; strength: number; wanted: number }>({
    at: 0.5,
    strength: 0,
    wanted: 0,
  });
  const reveal = useRef(reducedMotion() ? 1 : 0);
  const frame = useRef(0);
  const dragging = useRef(false);
  const [hover, setHover] = useState<number | null>(null);

  const draw = useCallback(() => {
    frame.current = 0;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0) return;
    if (
      canvas.width !== Math.round(width * scale) ||
      canvas.height !== Math.round(height * scale)
    ) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);

    const bar = width < 600 ? 2.4 : 3.2;
    const count = Math.max(24, Math.floor((width + GAP) / (bar + GAP)));
    const step = (width + GAP) / count;
    const bytes = decodeLight(colors ?? '');
    const curve = tempo ?? [];
    const peak = Math.max(1, ...curve);
    const played = showsProgress ? time.current / Math.max(1, durationMs) : 1;
    const focus = pointer.current;
    let moving = Math.abs(focus.wanted - focus.strength) > 0.004;
    focus.strength += (focus.wanted - focus.strength) * 0.22;

    for (let i = 0; i < count; i += 1) {
      const at = i / (count - 1);
      const position = at * Math.max(0, curve.length - 1);
      const low = curve[Math.floor(position)] ?? 0;
      const high = curve[Math.ceil(position)] ?? low;
      const speed = (low + (high - low) * (position % 1)) / peak;
      // Wurzel statt linear, sonst drückt eine einzige Actionszene alles platt.
      let size = 0.24 + 0.56 * Math.sqrt(speed);
      const near = Math.exp(-(((at - focus.at) * width) ** 2) / 2600);
      size += near * focus.strength * 0.34;
      // Beim Erscheinen läuft das Licht von links nach rechts durch.
      const wave = Math.min(1, Math.max(0, reveal.current * 1.7 - at * 0.7));
      const grown = 1 - (1 - wave) ** 3;
      const h = Math.max(2, height * Math.min(1, size) * grown);
      const lit = at <= played;
      const [r, g, b] = lifted(lightAt(bytes, at), 64, 1.4);
      context.fillStyle = css(
        [r, g, b],
        (lit ? 1 : 0.34 + near * focus.strength * 0.5) * (0.2 + 0.8 * grown),
      );
      context.beginPath();
      context.roundRect(i * step, (height - h) / 2, step - GAP, h, bar);
      context.fill();
    }
    if (reveal.current < 1) {
      reveal.current = Math.min(1, reveal.current + 0.022);
      moving = true;
    }
    if (moving) frame.current = requestAnimationFrame(draw);
  }, [colors, tempo, durationMs, showsProgress]);

  const redraw = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    redraw();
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

  const place = useCallback(
    (ms: number) => {
      time.current = ms;
      const box = boxRef.current;
      if (box) {
        box.style.setProperty(
          '--kopf',
          String(Math.min(1, ms / Math.max(1, durationMs))),
        );
        box.setAttribute('aria-valuenow', String(Math.round(ms / 1000)));
        box.setAttribute('aria-valuetext', timecode(ms));
      }
      redraw();
    },
    [durationMs, redraw],
  );
  useImperativeHandle(handle, () => ({ setTime: place }), [place]);
  useEffect(() => {
    place(timeMs);
  }, [place, timeMs]);

  const toTime = (clientX: number): number => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return 0;
    return (
      Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * durationMs
    );
  };
  const point = (ms: number | null) => {
    pointer.current.wanted = ms === null ? 0 : 1;
    if (ms !== null) pointer.current.at = ms / Math.max(1, durationMs);
    setHover(ms);
    onHover?.(ms);
    redraw();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    point(toTime(event.clientX));
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' || dragging.current)
      point(toTime(event.clientX));
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!dragging.current) return;
    dragging.current = false;
    onSeek(toTime(event.clientX));
    if (event.pointerType !== 'mouse') point(null);
  };

  // Mit Tasten wandert zuerst nur die Vorschau; Enter springt dorthin.
  const onKeyDown = (event: KeyboardEvent) => {
    const step = durationMs / 90;
    const from = hover ?? time.current;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      const sign = event.key === 'ArrowRight' ? 1 : -1;
      point(
        Math.min(
          durationMs,
          Math.max(0, from + sign * step * (event.repeat ? 1.8 : 1)),
        ),
      );
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      onSeek(from);
      point(null);
    }
  };

  const chapter =
    hover === null
      ? undefined
      : chapters.findLast((c) => c.startMs <= hover + 1)?.title;
  const part =
    hover === null ? undefined : parts?.findLast((p) => p.offsetMs <= hover);
  const preview = parts ? part?.trickplay : trickplay;
  const percent = (ms: number) =>
    `${String((ms / Math.max(1, durationMs)) * 100)}%`;

  return (
    <div
      ref={boxRef}
      className="lichtwelle"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(durationMs / 1000)}
      aria-valuenow={Math.round(timeMs / 1000)}
      aria-valuetext={timecode(timeMs)}
      data-kopf={showsProgress ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragging.current = false;
        point(null);
      }}
      onPointerLeave={() => {
        if (!dragging.current) point(null);
      }}
      onBlur={() => {
        point(null);
      }}
      onKeyDown={onKeyDown}
    >
      <canvas ref={canvasRef} />
      {segments.map((segment) => (
        <span
          key={`${segment.kind}${String(segment.startMs)}`}
          className="lichtwelle-abschnitt"
          data-rechts={segment.startMs > durationMs / 2 ? '' : undefined}
          style={{
            left: percent(segment.startMs),
            width: percent(segment.endMs - segment.startMs),
          }}
        >
          <span>{SEGMENT_LABEL[segment.kind]}</span>
        </span>
      ))}
      {chapters.length > 1 &&
        chapters
          .slice(1)
          .map((c) => (
            <span
              key={c.startMs}
              className="lichtwelle-kapitel"
              style={{ left: percent(c.startMs) }}
            />
          ))}
      {stingerMs !== undefined && (
        <span
          className="lichtwelle-stinger"
          style={{ left: percent(stingerMs) }}
        />
      )}
      {showsProgress && <span className="lichtwelle-kopf" />}
      {hover !== null && (
        <div
          className="lichtwelle-vorschau"
          style={{
            left: `clamp(${String(previewWidth / 2)}px, ${percent(hover)}, calc(100% - ${String(previewWidth / 2)}px))`,
          }}
        >
          {preview && (
            <Szenenbild
              trickplay={preview}
              timeMs={hover - (part?.offsetMs ?? 0)}
              width={previewWidth}
            />
          )}
          <span className="lichtwelle-zeit">
            {chapter && <em>{chapter}</em>}
            {timecode(hover)}
          </span>
        </div>
      )}
    </div>
  );
}

const SEGMENT_LABEL = {
  intro: 'Vorspann',
  outro: 'Abspann',
  recap: 'Rückblick',
  preview: 'Vorschau',
} as const;
