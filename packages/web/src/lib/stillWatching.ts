/**
 * „Schaust du noch?“: Nach drei Titeln, die ohne jede Eingabe von selbst
 * gestartet sind, fragt der Player nach. Der Zähler lebt außerhalb der Seite,
 * weil jede Folge den Player neu aufbaut.
 */
export function autoplayCounter(limit = 3) {
  let count = 0;
  return {
    /** Taste, Tipp oder Mausbewegung: Da sitzt noch jemand. */
    input(): void {
      count = 0;
    },
    /** Darf der nächste Titel von selbst starten? Dann zählt er gleich mit. */
    advance(): boolean {
      if (count >= limit) return false;
      count += 1;
      return true;
    },
  };
}

export const autoplay = autoplayCounter();
