import './profilbild.css';

/** Dunkle Kontofarben brauchen helle Schrift, sonst verschwindet der Buchstabe. */
function ink(color: string): string {
  const channel = (at: number) => parseInt(color.slice(at, at + 2), 16) / 255;
  const brightness =
    0.299 * channel(1) + 0.587 * channel(3) + 0.114 * channel(5);
  return brightness > 0.48 ? '#0b0a0c' : '#f6f1e9';
}

export function Profilbild({ name, color }: { name: string; color: string }) {
  return (
    <span
      className="profilbild"
      style={{ background: color, color: ink(color) }}
      aria-hidden="true"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
