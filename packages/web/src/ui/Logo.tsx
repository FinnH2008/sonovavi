import { LOGO_BAR, LOGO_BARS, LOGO_PITCH } from './logo-form.js';

export function Logo({ size = 32 }: { size?: number }) {
  const left = 32 - (LOGO_PITCH * (LOGO_BARS.length - 1)) / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {LOGO_BARS.map((bar, i) => (
        <rect
          key={bar.color}
          x={left + i * LOGO_PITCH - LOGO_BAR / 2}
          y={32 - bar.height / 2}
          width={LOGO_BAR}
          height={bar.height}
          rx={LOGO_BAR / 2}
          fill={bar.color}
        />
      ))}
    </svg>
  );
}
