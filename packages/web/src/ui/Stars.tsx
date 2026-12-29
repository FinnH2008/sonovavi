import { useState } from 'react';
import { Icon } from './Icon.js';
import './stars.css';

/** Fünf Sterne in halben Schritten; noch einmal tippen nimmt sie zurück. */
export function Stars({
  value,
  onChange,
  label,
  size = 30,
}: {
  value: number | undefined;
  onChange?: (value: number | undefined) => void;
  label: string;
  size?: number;
}) {
  const [hover, setHover] = useState<number>();
  const shown = hover ?? value ?? 0;
  return (
    <div
      className="sterne"
      role={onChange ? 'slider' : 'img'}
      tabIndex={onChange ? 0 : undefined}
      aria-label={onChange ? label : `${label}: ${String(value ?? 0)} von 5`}
      aria-valuemin={onChange ? 0 : undefined}
      aria-valuemax={onChange ? 5 : undefined}
      aria-valuenow={onChange ? (value ?? 0) : undefined}
      onPointerLeave={() => {
        setHover(undefined);
      }}
      onKeyDown={(event) => {
        if (!onChange) return;
        const step =
          event.key === 'ArrowRight'
            ? 0.5
            : event.key === 'ArrowLeft'
              ? -0.5
              : 0;
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const next = Math.min(5, Math.max(0, (value ?? 0) + step));
        onChange(next || undefined);
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className="stern"
          data-ruht={onChange ? undefined : ''}
          onPointerMove={(event) => {
            if (!onChange || event.pointerType !== 'mouse') return;
            const box = event.currentTarget.getBoundingClientRect();
            setHover(event.clientX - box.left < box.width / 2 ? n - 0.5 : n);
          }}
          onClick={(event) => {
            if (!onChange) return;
            const box = event.currentTarget.getBoundingClientRect();
            const next = event.clientX - box.left < box.width / 2 ? n - 0.5 : n;
            onChange(next === value ? undefined : next);
          }}
        >
          <Icon name="star" size={size} />
          <span
            style={{
              width: `${String(Math.min(1, Math.max(0, shown - n + 1)) * 100)}%`,
            }}
          >
            <Icon name="star" size={size} filled />
          </span>
        </span>
      ))}
    </div>
  );
}
