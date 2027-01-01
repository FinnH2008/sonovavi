/**
 * Signierte Adressen für den Chromecast. Er holt die Daten selbst und kennt
 * weder Anmeldung noch Cookie; deshalb steckt in der Adresse ein kurzlebiger
 * Nachweis für genau eine Vorstellung eines Titels.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface CastClaims {
  /** Vorstellung, mit deren Ende auch die Adressen erlöschen. */
  playId: string;
  userId: string;
  /** Anmeldung, von der aus übertragen wird. */
  loginId: string;
  itemId: string;
  fileId: string;
  expiresAt: number;
}

export interface CastSigner {
  sign(claims: CastClaims): string;
  /** Nichts, wenn die Signatur nicht passt oder die Zeit abgelaufen ist. */
  verify(token: string, now?: number): CastClaims | undefined;
}

/** Der Schlüssel lebt nur im Prozess, wie die Vorstellungen selbst. */
export function createCastSigner(secret = randomBytes(32)): CastSigner {
  const mac = (payload: string) =>
    createHmac('sha256', secret).update(payload).digest('base64url');
  return {
    sign(c) {
      const payload = Buffer.from(
        JSON.stringify([
          c.playId,
          c.userId,
          c.loginId,
          c.itemId,
          c.fileId,
          c.expiresAt,
        ]),
      ).toString('base64url');
      return `${payload}.${mac(payload)}`;
    },
    verify(token, now = Date.now()) {
      const [payload, signature, ...rest] = token.split('.');
      if (!payload || !signature || rest.length) return undefined;
      // Als Text verglichen: Beim Dekodieren gingen Abweichungen verloren.
      const want = Buffer.from(mac(payload));
      const got = Buffer.from(signature);
      if (want.length !== got.length || !timingSafeEqual(want, got)) {
        return undefined;
      }
      const [playId, userId, loginId, itemId, fileId, expiresAt] = JSON.parse(
        Buffer.from(payload, 'base64url').toString(),
      ) as [string, string, string, string, string, number];
      if (now >= expiresAt) return undefined;
      return { playId, userId, loginId, itemId, fileId, expiresAt };
    },
  };
}
