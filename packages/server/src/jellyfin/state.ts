/** Was zwischen PlaybackInfo, Stream und Fortschrittsmeldung bekannt bleiben muss. */
import type { TranscodeReason } from '@jellyfin/sdk/lib/generated-client/models';
import type { HlsPlan } from '../context.js';

export interface PlaySource {
  userId: string;
  itemId: string;
  plan?: HlsPlan;
  /** Untertitel, die in der Abspielliste angeboten werden. */
  playlistSubtitles: number[];
  subtitleIndex: number;
  reasons: TranscodeReason[];
  hlsId?: string;
}

const MAX_SESSIONS = 500;
const GRANT_MS = 12 * 60 * 60_000;

export function createPlayState() {
  const sessions = new Map<string, Map<string, PlaySource>>();
  const grants = new Map<string, number>();
  const prune = () => {
    for (const [key, until] of grants) {
      if (until < Date.now()) grants.delete(key);
    }
  };
  return {
    remember(playSessionId: string, sourceId: string, source: PlaySource) {
      const known =
        sessions.get(playSessionId) ?? new Map<string, PlaySource>();
      known.set(sourceId, source);
      sessions.delete(playSessionId);
      sessions.set(playSessionId, known);
      const oldest = sessions.keys().next();
      if (sessions.size > MAX_SESSIONS && !oldest.done) {
        sessions.delete(oldest.value);
      }
    },
    source(playSessionId: string, sourceId?: string): PlaySource | undefined {
      const known = sessions.get(playSessionId);
      return sourceId ? known?.get(sourceId) : known?.values().next().value;
    },
    sources(playSessionId: string): PlaySource[] {
      return [...(sessions.get(playSessionId)?.values() ?? [])];
    },
    forget: (playSessionId: string) => void sessions.delete(playSessionId),

    /**
     * Manche Player (etwa in Findroid) holen die Datei ohne Anmeldung, so wie
     * es der Jellyfin-Server zulässt. Bei uns geht das nur für einen Titel,
     * den dieselbe Adresse gerade angemeldet angefragt hat.
     */
    grant(ip: string, itemId: string) {
      prune();
      grants.set(`${ip}|${itemId}`, Date.now() + GRANT_MS);
    },
    granted: (ip: string, itemId: string) =>
      (grants.get(`${ip}|${itemId}`) ?? 0) > Date.now(),
  };
}

export type PlayState = ReturnType<typeof createPlayState>;
