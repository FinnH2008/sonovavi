/** Was zwischen PlaybackInfo, Stream und Fortschrittsmeldung bekannt bleiben muss. */
import type { TranscodeReason } from '@jellyfin/sdk/lib/generated-client/models';
import type { FastifyRequest } from 'fastify';
import type { HlsPlan } from '../context.js';
import { isHomeAddress, isRemote } from '../network.js';

export interface PlaySource {
  userId: string;
  itemId: string;
  plan?: HlsPlan;
  /** Untertitel, die in der Abspielliste angeboten werden. */
  playlistSubtitles: number[];
  subtitleIndex: number;
  reasons: TranscodeReason[];
  /** Grenze, mit der entschieden wurde. */
  limit?: number | undefined;
  hlsId?: string;
}

const MAX_SESSIONS = 500;
const GRANT_MS = 12 * 60 * 60_000;

/**
 * Hinter einem Proxy ohne `TRUST_PROXY` teilen sich alle eine Adresse. Dann
 * zählen die weitergereichten Adressen mit, sonst gälte eine Freigabe für jeden.
 */
export const grantAddress = (request: FastifyRequest): string =>
  isRemote(request) && isHomeAddress(request.ip)
    ? `${request.ip}|${String(request.headers['x-forwarded-for'])}`
    : request.ip;

export function createPlayState() {
  const sessions = new Map<string, Map<string, PlaySource>>();
  const grants = new Map<string, Map<string, number>>();
  const prune = () => {
    for (const [key, users] of grants) {
      for (const [userId, until] of users) {
        if (until < Date.now()) users.delete(userId);
      }
      if (!users.size) grants.delete(key);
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
     * `address` kommt aus `grantAddress`.
     */
    grant(address: string, itemId: string, userId: string) {
      prune();
      const key = `${address}|${itemId}`;
      const users = grants.get(key) ?? new Map<string, number>();
      grants.set(key, users.set(userId, Date.now() + GRANT_MS));
    },
    /** Wer von dieser Adresse aus angefragt hat; seine Grenzen gelten weiter. */
    granted: (address: string, itemId: string): string[] =>
      [...(grants.get(`${address}|${itemId}`) ?? [])]
        .filter(([, until]) => until > Date.now())
        .map(([userId]) => userId),
  };
}

export type PlayState = ReturnType<typeof createPlayState>;
