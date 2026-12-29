import type { ApiTrickplay } from '@sonovavi/core/browser';

/** Ein Bild aus dem Bogen mit Vorschaubildern. */
export function Szenenbild({
  trickplay,
  timeMs,
  width,
}: {
  trickplay: ApiTrickplay;
  timeMs: number;
  width: number;
}) {
  const { columns, rows, count, intervalMs } = trickplay;
  const index = Math.min(
    count - 1,
    Math.max(0, Math.round(timeMs / intervalMs)),
  );
  const perSheet = columns * rows;
  const sheet = Math.floor(index / perSheet);
  const tile = index % perSheet;
  const height = (width * trickplay.height) / trickplay.width;
  return (
    <div
      className="szenenbild"
      style={{
        width,
        height,
        backgroundImage: `url("${trickplay.url.replace('{n}', String(sheet))}")`,
        backgroundSize: `${String(width * columns)}px auto`,
        backgroundPosition: `${String(-(tile % columns) * width)}px ${String(
          -Math.floor(tile / columns) * height,
        )}px`,
      }}
    />
  );
}
