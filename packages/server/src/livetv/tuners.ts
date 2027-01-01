/** Wer gerade welche Verbindung zu einer Quelle belegt. */
export interface Hold {
  sourceId: string;
  kind: 'live' | 'recording';
  /** Räumt den Platz für eine Aufnahme; nicht gesetzt: unantastbar. */
  evictable(): boolean;
  evict(): Promise<void>;
}

export function createTuners() {
  const holds = new Set<Hold>();
  const used = (sourceId: string) =>
    [...holds].filter((hold) => hold.sourceId === sourceId).length;

  return {
    used,
    /** Belegt einen Platz oder liefert undefined, wenn alle vergeben sind. */
    take(hold: Hold, capacity: number): (() => void) | undefined {
      if (used(hold.sourceId) >= capacity) return undefined;
      holds.add(hold);
      return () => void holds.delete(hold);
    },
    /** Aufnahmen gehen vor: erst auslaufende Aufnahmen, dann Zuschauer. */
    async makeRoom(sourceId: string, capacity: number): Promise<void> {
      while (used(sourceId) >= capacity) {
        const open = [...holds].filter(
          (hold) => hold.sourceId === sourceId && hold.evictable(),
        );
        const victim =
          open.find((hold) => hold.kind === 'recording') ?? open[0];
        if (!victim) return;
        await victim.evict();
        holds.delete(victim);
      }
    },
  };
}
export type Tuners = ReturnType<typeof createTuners>;
