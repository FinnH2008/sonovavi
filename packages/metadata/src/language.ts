/*
 * Wikipedia und TMDB fallen still auf Englisch zurück, ohne es zu sagen. Für
 * die Wahl der Beschreibung genügt es, häufige Wörter beider Sprachen zu
 * zählen; alles andere gilt als unbekannt.
 */
const MARKERS = {
  de: new Set(
    'der die das und ist nicht ein eine einen einem mit von zu den dem des im auf sich auch als für wird bei seine seinen ihre nach aus über um'.split(
      ' ',
    ),
  ),
  en: new Set(
    'the and is of to a an with his her for on that when he she they as from their who into after by be are'.split(
      ' ',
    ),
  ),
};

export function detectLanguage(text: string): 'de' | 'en' | undefined {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const count = (set: Set<string>) =>
    words.filter((word) => set.has(word)).length;
  // Umlaute kommen in englischen Texten praktisch nur in Namen vor.
  const german = count(MARKERS.de) + (/[äöüß]/i.test(text) ? 1 : 0);
  const english = count(MARKERS.en);
  if (german > english) return 'de';
  return english > german ? 'en' : undefined;
}
