import { useEffect, useRef } from 'react';
import { paintLight } from '../lib/light.js';
import './lichtspur.css';

/**
 * Die Lichtspur: jede Stelle des Films als Strich in der Farbe, die dort auf
 * der Leinwand steht. Unter Karten zeigt sie zugleich, wie weit man ist.
 */
export function Lichtspur({
  light,
  progress,
  direction = 'row',
  className = '',
}: {
  light: string | undefined;
  /** Gesehener Anteil; der Rest wird abgedunkelt. */
  progress?: number;
  direction?: 'row' | 'column';
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && light) paintLight(ref.current, light, { direction });
  }, [light, direction]);
  return (
    <span
      className={`lichtspur ${className}`}
      data-richtung={direction}
      data-leer={light ? undefined : ''}
      aria-hidden="true"
    >
      {light && <canvas ref={ref} />}
      {progress !== undefined && progress > 0 && (
        <span
          className="lichtspur-rest"
          style={{ left: `${String(progress * 100)}%` }}
        />
      )}
    </span>
  );
}
