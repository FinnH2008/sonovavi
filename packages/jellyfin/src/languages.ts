import { normalizeLanguage } from '@sonovavi/core';

/** ISO 639-2 (B und T) → 639-1, für die Namen aus `Intl`. */
const TWO_LETTER: Record<string, string> = {
  ger: 'de',
  deu: 'de',
  eng: 'en',
  fre: 'fr',
  fra: 'fr',
  spa: 'es',
  ita: 'it',
  jpn: 'ja',
  kor: 'ko',
  chi: 'zh',
  zho: 'zh',
  dut: 'nl',
  nld: 'nl',
  cze: 'cs',
  ces: 'cs',
  gre: 'el',
  ell: 'el',
  ice: 'is',
  isl: 'is',
  rum: 'ro',
  ron: 'ro',
  slo: 'sk',
  slk: 'sk',
  per: 'fa',
  fas: 'fa',
  por: 'pt',
  rus: 'ru',
  pol: 'pl',
  swe: 'sv',
  nor: 'no',
  dan: 'da',
  fin: 'fi',
  tur: 'tr',
  hun: 'hu',
  ara: 'ar',
  hin: 'hi',
  heb: 'he',
  tha: 'th',
  ukr: 'uk',
};

const NAMES = new Intl.DisplayNames(['de'], { type: 'language' });

export function languageName(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const lower = code.toLowerCase();
  const key = TWO_LETTER[lower] ?? lower;
  if (!/^[a-z]{2,3}$/.test(key) || key === 'und') return undefined;
  return NAMES.of(key);
}

/** Gleicht „ger“, „deu“ und „de-DE“ an. */
export function sameLanguage(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const key = (value: string | null | undefined) => {
    const three = normalizeLanguage(value ?? undefined);
    return three && (TWO_LETTER[three] ?? three);
  };
  const a = key(left);
  return a !== undefined && a === key(right);
}

export interface Culture {
  Name: string;
  DisplayName: string;
  TwoLetterISOLanguageName: string;
  ThreeLetterISOLanguageName: string;
  ThreeLetterISOLanguageNames: string[];
}

/** Sprachen für die Auswahllisten der Apps. */
export function cultures(): Culture[] {
  const byTwo = new Map<string, string[]>();
  for (const [three, two] of Object.entries(TWO_LETTER)) {
    byTwo.set(two, [...(byTwo.get(two) ?? []), three]);
  }
  return [...byTwo]
    .flatMap(([two, threes]) => {
      const name = NAMES.of(two);
      const first = normalizeLanguage(two) ?? threes[0];
      if (!name || !first) return [];
      return [
        {
          Name: name,
          DisplayName: name,
          TwoLetterISOLanguageName: two,
          ThreeLetterISOLanguageName: first,
          ThreeLetterISOLanguageNames: [...new Set([first, ...threes])],
        },
      ];
    })
    .sort((a, b) => a.DisplayName.localeCompare(b.DisplayName, 'de'));
}
