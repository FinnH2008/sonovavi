/**
 * Silhouetten. Alle Maße in einem Raster, in dem ein Erwachsener 100 hoch ist
 * und (0, 0) zwischen den Füßen liegt.
 */
import type { Paint } from './paint.js';

export type Outfit = 'coat' | 'hat' | 'dress' | 'child' | 'case' | 'cloak';

export function person(
  p: Paint,
  x: number,
  y: number,
  height: number,
  color: string,
  outfit: Outfit = 'coat',
  flip = false,
): void {
  const legs = `<path d="M-9 -34L-2 -34L-4 0L-10 0ZM2 -34L9 -34L11 0L5 0Z" fill="${color}"/>`;
  const head = `<circle cx="0" cy="-91" r="7.6" fill="${color}"/><rect x="-3" y="-86" width="6" height="5" fill="${color}"/>`;
  const coat = `<path d="M-4 -83C-11 -82 -13 -79 -14 -70L-18 -45L-13 -43L-10 -62L-12 -28L12 -28L10 -62L13 -43L18 -45L14 -70C13 -79 11 -82 4 -83Z" fill="${color}"/>`;
  const hat = `<path d="M-13 -95C-5 -98 5 -98 13 -95L13 -93L-13 -93ZM-8 -95L-6 -103C-2 -105 2 -105 6 -103L8 -95Z" fill="${color}"/>`;
  const parts: Record<Outfit, string> = {
    coat: head + coat + legs,
    hat: head + hat + coat + legs,
    dress: `${head}<path d="M-8 -93C-12 -84 -11 -80 -9 -77L-3 -84ZM8 -93C12 -84 11 -80 9 -77L3 -84Z" fill="${color}"/><path d="M-4 -83C-10 -82 -12 -78 -13 -70L-17 -48L-13 -46L-7 -66L-6 -56C-10 -42 -18 -27 -21 -20Q0 -13 21 -20C18 -27 10 -42 6 -56L7 -66L13 -46L17 -48L13 -70C12 -78 10 -82 4 -83Z" fill="${color}"/><path d="M-6 -20L-2 -20L-3 0L-6 0ZM2 -20L6 -20L6 0L3 0Z" fill="${color}"/>`,
    child: `<circle cx="0" cy="-86" r="11" fill="${color}"/><path d="M-5 -76C-11 -74 -13 -68 -15 -52L-20 -40L-15 -37L-9 -52L-11 -30L11 -30L9 -52L15 -37L20 -40L15 -52C13 -68 11 -74 5 -76Z" fill="${color}"/>${legs}`,
    case: `${head}${coat}${legs}<path d="M12 -38h16a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2v-17a2 2 0 0 1 2-2ZM16 -38v-4h8v4" fill="${color}" stroke="${color}" stroke-width="2"/>`,
    cloak: `${head}<path d="M-5 -85C-16 -78 -14 -40 -30 -2L24 -2C14 -38 16 -78 5 -85Z" fill="${color}"/>`,
  };
  const scale = height / 100;
  p.add(
    `<g transform="translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})">${parts[outfit]}</g>`,
  );
}

export function dancers(
  p: Paint,
  x: number,
  y: number,
  height: number,
  lead: string,
  partner: string,
): void {
  p.at(
    x,
    y,
    height / 100,
    `<circle cx="-7" cy="-90" r="7.4" fill="${lead}"/>
<path d="M-15 -82C-7 -86 0 -82 1 -74L0 -52L-2 -40L5 -2L-3 0L-11 -34L-27 -2L-35 -4L-20 -46C-23 -62 -22 -76 -15 -82Z" fill="${lead}"/>
<path d="M-18 -76L-34 -82L-40 -96L-35 -97L-30 -86L-15 -82Z" fill="${lead}"/>
<circle cx="13" cy="-83" r="7" fill="${partner}"/>
<path d="M15 -90C27 -92 30 -80 39 -76C28 -74 22 -80 18 -78Z" fill="${partner}"/>
<path d="M5 -76C12 -80 19 -75 18 -66L13 -52C24 -40 36 -30 52 -28C38 -16 18 -18 6 -26C6 -38 3 -46 -1 -52C3 -60 2 -70 5 -76Z" fill="${partner}"/>
<path d="M14 -24L20 -22L34 -2L27 0ZM6 -26L11 -24L8 0L3 0Z" fill="${partner}"/>
<path d="M7 -72L-10 -70L-33 -84L-35 -94L-30 -93L-28 -86L-9 -76Z" fill="${partner}"/>`,
  );
}

export function diver(
  p: Paint,
  x: number,
  y: number,
  height: number,
  color: string,
  rotate = 0,
): void {
  p.at(
    x,
    y,
    height / 100,
    `<g fill="${color}"><circle cx="42" cy="-6" r="9"/><path d="M34 -10C18 -16 -2 -10 -20 -2L-52 -8L-72 -2L-84 -14L-80 -1L-88 10L-72 4L-52 4L-22 9C-6 12 16 8 32 3Z"/><rect x="-8" y="-20" width="34" height="11" rx="5.5"/><path d="M24 2L46 18L58 16L58 21L44 23L18 8ZM-18 6L-42 20L-62 16L-64 22L-40 28L-10 11Z"/></g>
<circle cx="47" cy="-8" r="3.4" fill="#ffffff" opacity="0.7"/>`,
    rotate,
  );
  for (let index = 0; index < 9; index++) {
    p.circle(
      x + (height / 100) * (52 + p.between(-6, 12) + index * 3),
      y - (height / 100) * (18 + index * 13 + p.between(0, 8)),
      (height / 100) * p.between(1.4, 2 + index * 0.45),
      '#ffffff',
      0.55,
    );
  }
}

export function astronaut(
  p: Paint,
  x: number,
  y: number,
  height: number,
  color: string,
  visor: string,
  rotate = 0,
): void {
  p.at(
    x,
    y,
    height / 100,
    `<g fill="${color}"><rect x="-22" y="-78" width="44" height="40" rx="9"/><circle cx="0" cy="-86" r="16"/><path d="M-15 -74C-6 -70 6 -70 15 -74L18 -38L20 -2L6 0L2 -30L-2 -30L-6 0L-20 -2L-18 -38Z"/><path d="M-16 -70L-32 -48L-36 -30L-27 -28L-22 -44L-12 -56ZM16 -70L32 -56L40 -72L31 -76L26 -66L14 -68Z"/></g>
<ellipse cx="3" cy="-87" rx="10.5" ry="9" fill="${visor}"/><ellipse cx="7" cy="-90" rx="3" ry="2" fill="#ffffff" opacity="0.8"/>`,
    rotate,
  );
}

export function camel(
  p: Paint,
  x: number,
  y: number,
  height: number,
  color: string,
  rider = false,
): void {
  p.at(
    x,
    y,
    height / 100,
    `<g fill="${color}"><path d="M-44 -62C-40 -74 -30 -70 -24 -80C-16 -98 -2 -96 4 -78C8 -72 16 -70 24 -72C30 -76 32 -100 40 -104L54 -103L56 -96L44 -94C40 -84 42 -66 30 -56L26 -48L28 0L23 0L19 -44L14 -44L10 0L5 0L8 -48L-20 -48L-24 0L-29 0L-28 -44L-34 -44L-40 0L-45 0L-38 -50C-44 -52 -47 -56 -44 -62L-50 -46L-52 -46L-47 -62Z"/>${
      rider
        ? '<circle cx="-10" cy="-112" r="7"/><path d="M-18 -106L-3 -106L4 -82L-22 -82ZM-4 -101L22 -88L32 -82L20 -84L-6 -92Z"/>'
        : ''
    }</g>`,
  );
}

export function cyclists(
  p: Paint,
  x: number,
  y: number,
  height: number,
  color: string,
): void {
  p.at(
    x,
    y,
    height / 100,
    `<g stroke="${color}" stroke-width="4" fill="none" stroke-linecap="round"><circle cx="-38" cy="-24" r="23"/><circle cx="38" cy="-24" r="23"/><path d="M-38 -24L-10 -56L22 -56L38 -24M-10 -56L4 -26L22 -56L18 -66L28 -68M-38 -24L4 -26M-10 -56L-14 -64"/></g>
<g fill="${color}"><path d="M-20 -66h14v6h-14z"/><circle cx="6" cy="-112" r="11"/><path d="M-8 -66C-10 -82 -4 -98 6 -100C16 -98 16 -84 12 -76L24 -68L20 -63L4 -74L2 -62L16 -44L10 -28L4 -30L8 -44Z"/><circle cx="-34" cy="-98" r="9.5"/><path d="M-42 -62C-46 -78 -40 -86 -32 -88C-22 -86 -22 -74 -24 -66L-4 -84L-1 -80L-24 -56L-28 -44L-38 -40Z"/></g>`,
  );
}

export function gull(
  p: Paint,
  x: number,
  y: number,
  span: number,
  color: string,
  opacity = 1,
): void {
  p.path(
    `M${x - span / 2} ${y}Q${x - span / 4} ${y - span * 0.28} ${x} ${y}Q${x + span / 4} ${y - span * 0.28} ${x + span / 2} ${y}Q${x + span / 4} ${y - span * 0.14} ${x} ${y + span * 0.08}Q${x - span / 4} ${y - span * 0.14} ${x - span / 2} ${y}Z`,
    color,
    opacity,
  );
}

export function lighthouse(
  p: Paint,
  x: number,
  y: number,
  height: number,
  wall: string,
  band: string,
  light: string,
): void {
  const s = height / 100;
  p.at(
    x,
    y,
    s,
    `<path d="M-11 0L-7 -76L7 -76L11 0Z" fill="${wall}"/><path d="M-10.2 -16L-9.4 -30L9.4 -30L10.2 -16ZM-8.6 -48L-7.9 -61L7.9 -61L8.6 -48Z" fill="${band}"/><rect x="-10" y="-79" width="20" height="4" fill="${band}"/><rect x="-6" y="-90" width="12" height="11" fill="${light}"/><path d="M-8 -90Q0 -103 8 -90Z" fill="${band}"/><rect x="-0.8" y="-104" width="1.6" height="8" fill="${band}"/>`,
  );
}

export function sailboat(
  p: Paint,
  x: number,
  y: number,
  size: number,
  hull: string,
  sail: string,
): void {
  p.at(
    x,
    y,
    size / 100,
    `<path d="M-52 -8L54 -8L38 8L-38 8Z" fill="${hull}"/><path d="M-2 -100L-2 -14L-44 -14Q-24 -60 -2 -100ZM4 -86L4 -14L40 -14Q30 -56 4 -86Z" fill="${sail}"/><rect x="-1" y="-102" width="2.4" height="96" fill="${hull}"/>`,
  );
}
