import type { TitleStyle } from './typeset.js';

export interface TitleDesign extends TitleStyle {
  /** Farbe des freigestellten Logos, falls die Plakatfarbe zu dunkel ist. */
  logoColor?: string;
}

export const TITLES: Readonly<Record<string, TitleDesign>> = {
  nachtfaehre: { face: 'deco', lines: ['Die', 'Nachtfähre'], color: '#f1e7cf', place: 'top', width: 0.86, shadow: '#a8362e' },
  pfennig: { face: 'deco', lines: ['Herr Pfennig'], sub: 'HEIRATET NICHT', color: '#b8402f', ink: '#14222a', place: 'top', width: 0.88, logoColor: '#f0e3c4' },
  kaltenbrunn: { face: 'poster', lines: ['SCHATTEN', 'ÜBER', 'KALTENBRUNN'], color: '#e9e4da', place: 'top', width: 0.62, shadow: '#c3261c', spacing: 0.02 },
  trapez: { face: 'serif', italic: true, weight: 900, lines: ['Der letzte', 'Trapezflug'], color: '#f9e7c8', place: 'bottom', width: 0.82, shadow: '#16030d' },
  brunnen: { face: 'serif', weight: 700, lines: ['SIEBEN', 'BRUNNEN'], color: '#fbe9b7', place: 'top', width: 0.78, spacing: 0.08 },
  kepler: { face: 'poster', lines: ['AUSSENPOSTEN', 'KEPLER'], color: '#f6dfae', ink: '#10222e', place: 'top', width: 0.86, spacing: 0.1 },
  bernstein: { face: 'poster', lines: ['AKTE', 'BERNSTEIN'], color: '#f3e6c4', place: 'bottom', width: 0.9 },
  kirschkern: { face: 'brush', lines: ['Kirschkern', 'sommer'], color: '#b81d38', ink: '#22303a', place: 'top', width: 0.8, shadow: '#fff6dc', logoColor: '#fff1dc', foot: '#fff6dc' },
  aurin: { face: 'poster', italic: true, lines: ['DER KURIER', 'VON PORT AURIN'], color: '#c9fbff', place: 'top', width: 0.86, shadow: '#ff2f7e', spacing: 0.03 },
  korallenherz: { face: 'serif', weight: 900, lines: ['Korallenherz'], color: '#fff4e8', place: 'top', width: 0.88, shadow: '#c2413b' },
  stroemung: { face: 'serif', weight: 900, lines: ['Korallenherz'], sub: 'DIE STRÖMUNG', color: '#e8e2ff', place: 'top', width: 0.86, shadow: '#3a2a8a' },
  lotte: { face: 'brush', lines: ['Ein Schloss', 'für Oma Lotte'], color: '#1d3557', place: 'top', width: 0.84, shadow: '#fff6dc', logoColor: '#fff6dc', foot: '#fff6dc' },
  nordpass: { face: 'poster', lines: ['NORDPASS'], color: '#d62828', ink: '#10263f', place: 'top', width: 0.9, spacing: 0.06, logoColor: '#ffffff', foot: '#f4f9fc' },
  stunden: { face: 'serif', italic: true, weight: 400, lines: ['Die Werkstatt der', 'verlorenen Stunden'], color: '#f6dfa8', place: 'top', width: 0.86 },
  erlengrund: { face: 'serif', weight: 400, lines: ['DAS HAUS AM', 'ERLENGRUND'], color: '#d8e6c8', place: 'bottom', width: 0.82, spacing: 0.08 },
  tango: { face: 'serif', italic: true, weight: 900, lines: ['Tango für', 'Nachteulen'], color: '#f8e6c4', place: 'bottom', width: 0.82 },
  pim: { face: 'brush', lines: ['Pim und der', 'Papierdrache'], color: '#22303a', ink: '#22303a', place: 'top', width: 0.8, logoColor: '#fff1c2', foot: '#fff1c2' },
  umlaufbahn: { face: 'poster', lines: ['UMLAUFBAHN', 'NULL'], color: '#e8eef8', place: 'top', width: 0.8, spacing: 0.22 },
  kartografin: { face: 'serif', italic: true, weight: 700, lines: ['Die Kartografin'], sub: 'DER NEBELINSELN', color: '#f3e8c9', place: 'bottom', width: 0.86, shadow: '#0c1c22' },
  asphalt: { face: 'poster', lines: ['ASPHALT', 'MÖWEN'], color: '#fff0c8', place: 'top', width: 0.72, spacing: 0.04, shadow: '#6e2f56' },
  glasbucht: { face: 'serif', weight: 400, lines: ['Die Glasbucht'], color: '#12333d', ink: '#12333d', place: 'top', width: 0.84, logoColor: '#eef6f1', foot: '#dfeeea' },
  frequenz: { face: 'poster', lines: ['STILLE', 'FREQUENZ'], color: '#e9ffb0', place: 'top', width: 0.82, spacing: 0.14 },
  kleingarten: { face: 'deco', lines: ['Kleingarten', 'Royale'], color: '#fff6da', ink: '#3a1f1c', place: 'top', width: 0.84, shadow: '#8d2f3c' },
  aschewind: { face: 'poster', lines: ['ASCHEWIND'], color: '#f2e3d0', place: 'top', width: 0.9, spacing: 0.12 },
  mondblueten: { face: 'serif', italic: true, weight: 400, lines: ['Mondblüten'], color: '#fbeaff', place: 'top', width: 0.84, shadow: '#6a3fb0' },
  kaltlicht: { face: 'poster', lines: ['KALTLICHT'], color: '#0b0f14', ink: '#b3211a', place: 'top', width: 0.88, spacing: 0.2, shadow: '#ffffff', logoColor: '#f4f8fa', foot: '#0b0f14' },
  hafenamt: { face: 'poster', lines: ['HAFENAMT 7'], color: '#ffe0a0', ink: '#f7ecd8', place: 'top', width: 0.86, spacing: 0.06 },
  morgenrot: { face: 'brush', lines: ['Pension', 'Morgenrot'], color: '#fff6ea', place: 'top', width: 0.74, shadow: '#5a3a70' },
  wintersaat: { face: 'serif', weight: 400, lines: ['WINTERSAAT'], sub: 'KOLONIE', color: '#eafff4', place: 'top', width: 0.82, spacing: 0.1, foot: '#10213c' },
};
