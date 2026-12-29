/** Titelschriftzüge: je Werk eigene Schrift, Größe und Lage. */
import { FONTS } from './fonts.js';
import sharp from 'sharp';

export type Face = keyof typeof FONTS;

export interface TitleStyle {
  face: Face;
  lines: readonly string[];
  color: string;
  place: 'top' | 'bottom';
  weight?: 400 | 700 | 900;
  italic?: boolean;
  /** Sperrung in Geviert. */
  spacing?: number;
  /** Breite des längsten Wortes im Verhältnis zur Plakatbreite. */
  width?: number;
  /** Farbe von Zusatzzeilen (Unterzeile, Namen). */
  ink?: string;
  /** Farbe der Namen am unteren Rand, falls der Grund dort anders ist. */
  foot?: string;
  /** Kleine Zeile über oder unter dem Titel. */
  sub?: string;
  shadow?: string;
}

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

interface Run {
  text: string;
  size: number;
  face: Face;
  color: string;
  weight?: number;
  italic?: boolean;
  spacing?: number;
}

export function textSvg(
  run: Run,
  x: number,
  y: number,
  anchor: 'start' | 'middle' = 'middle',
  opacity = 1,
  halo?: string,
): string {
  const spacing = (run.spacing ?? 0) * run.size;
  // Die Sperrung hängt auch hinter dem letzten Zeichen und verschiebt die Mitte.
  const shifted = anchor === 'middle' ? x + spacing / 2 : x;
  return `<text x="${shifted}" y="${y}" font-family="${FONTS[run.face]}" font-size="${run.size}" font-weight="${run.weight ?? 400}" font-style="${run.italic ? 'italic' : 'normal'}" letter-spacing="${spacing}" text-anchor="${anchor}" fill="${run.color}" opacity="${opacity}"${halo ? ` stroke="${halo}" stroke-width="${run.size * 0.22}" stroke-linejoin="round" stroke-opacity="0.28"` : ''}>${escape(run.text)}</text>`;
}

const isDark = (hex: string) =>
  [1, 3, 5].reduce((sum, at) => sum + Number.parseInt(hex.slice(at, at + 2), 16), 0) < 300;

const widths = new Map<string, Promise<number>>();

/** Breite in Geviert, einmal gerendert gemessen. */
function measure(run: Omit<Run, 'size' | 'color'>): Promise<number> {
  const key = JSON.stringify(run);
  let found = widths.get(key);
  if (!found) {
    const length = Math.ceil(run.text.length * 130 + 200);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${length}" height="220">${textSvg({ ...run, size: 100, color: '#000000' }, 40, 150, 'start')}</svg>`;
    found = sharp(Buffer.from(svg))
      .png()
      .trim()
      .toBuffer({ resolveWithObject: true })
      .then(({ info }) => info.width / 100);
    widths.set(key, found);
  }
  return found;
}

async function size(style: TitleStyle, maxWidth: number, maxSize: number) {
  const ems = await Promise.all(
    style.lines.map((text) =>
      measure({
        text,
        face: style.face,
        ...(style.weight && { weight: style.weight }),
        ...(style.italic && { italic: true }),
        ...(style.spacing && { spacing: style.spacing }),
      }),
    ),
  );
  return Math.min(maxSize, maxWidth / Math.max(...ems));
}

const LEADING: Record<Face, number> = {
  poster: 0.9,
  serif: 1.02,
  deco: 1.08,
  brush: 0.94,
};

export interface Credits {
  stars: readonly string[];
  director: string;
  tagline: string;
}

export async function posterText(
  style: TitleStyle,
  credits: Credits,
  w: number,
  h: number,
): Promise<string> {
  const u = w / 1000;
  const fontSize = await size(style, w * (style.width ?? 0.84), 250 * u);
  const leading = fontSize * LEADING[style.face];
  const ink = style.ink ?? style.color;
  const block = leading * (style.lines.length - 1);
  const first =
    style.place === 'top'
      ? h * 0.045 + fontSize * 0.9
      : h - 150 * u - block - (style.sub ? 48 * u : 0);
  const parts: string[] = [];
  style.lines.forEach((text, index) => {
    const run: Run = { ...style, text, size: fontSize };
    const y = first + index * leading;
    if (style.shadow) {
      parts.push(
        textSvg({ ...run, color: style.shadow }, w / 2 + 6 * u, y + 7 * u, 'middle', 0.75),
      );
    }
    parts.push(textSvg(run, w / 2, y));
  });
  // Ein weicher Saum in der Gegenfarbe hält die kleinen Zeilen lesbar.
  const small = (text: string, y: number, scale: number, color: string) => {
    const run = { text, face: 'poster' as const, size: scale * u, color, spacing: 0.2 };
    const halo = isDark(color) ? '#ffffff' : '#000000';
    return (
      textSvg(run, w / 2, y, 'middle', 1, halo) + textSvg(run, w / 2, y)
    );
  };
  if (style.sub) {
    parts.push(small(style.sub, first + block + 62 * u, 40, ink));
  }
  const taglineY =
    style.place === 'top'
      ? first + block + (style.sub ? 120 : 64) * u
      : first - fontSize * 0.92 - 18 * u;
  parts.push(small(credits.tagline.toUpperCase(), taglineY, 27, ink));
  const foot = style.foot ?? ink;
  parts.push(small(credits.stars.join('  ·  ').toUpperCase(), h - 68 * u, 32, foot));
  parts.push(small(`EIN FILM VON ${credits.director.toUpperCase()}`, h - 30 * u, 23, foot));
  return parts.join('');
}

/** Freigestellter Schriftzug auf durchsichtigem Grund. */
export async function logoPng(style: TitleStyle, color: string): Promise<Buffer> {
  const width = 1200;
  const fontSize = await size(style, width * 0.9, 260);
  const leading = fontSize * LEADING[style.face];
  const height = Math.ceil(leading * style.lines.length + fontSize + 80);
  const lines = style.lines.map((text, index) => {
    const run: Run = { ...style, text, size: fontSize, color };
    const y = fontSize * 1.1 + index * leading;
    return (
      textSvg({ ...run, color: '#000000' }, width / 2 + 4, y + 5, 'middle', 0.45) +
      textSvg(run, width / 2, y)
    );
  });
  const sub = style.sub
    ? textSvg(
        { text: style.sub, face: 'poster', size: 52, color, spacing: 0.24 },
        width / 2,
        fontSize * 1.1 + leading * (style.lines.length - 1) + 72,
      )
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${lines.join('')}${sub}</svg>`;
  return sharp(Buffer.from(svg)).png().trim().png().toBuffer();
}
