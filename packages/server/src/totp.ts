/** Einmalcodes nach RFC 6238 (TOTP) und Wiederherstellungscodes. */
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;
/** Ein Fenster davor und danach, für ungenaue Uhren und langsames Tippen. */
const DRIFT = 1;
const RECOVERY_CODES = 10;

/** Base32 nach RFC 4648, ohne Füllzeichen. */
export function base32Encode(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of data) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET.charAt((value >> bits) & 31);
    }
  }
  if (bits) text += ALPHABET.charAt((value << (5 - bits)) & 31);
  return text;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const letter of text.toUpperCase().replace(/[\s=]/g, '')) {
    const index = ALPHABET.indexOf(letter);
    if (index < 0) throw new Error('Kein Base32');
    value = ((value << 5) | index) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 255);
    }
  }
  return Buffer.from(bytes);
}

/** HOTP nach RFC 4226 mit HMAC-SHA1, wie Authenticator-Apps es erwarten. */
export function hotp(key: Buffer, counter: number, digits = DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(message).digest();
  const offset = (mac.at(-1) ?? 0) & 15;
  const number = mac.readUInt32BE(offset) & 0x7fff_ffff;
  return String(number % 10 ** digits).padStart(digits, '0');
}

export const stepAt = (now: number) => Math.floor(now / 1000 / STEP_SECONDS);

/** Zeitfenster, zu dem der Code passt, sonst undefined. */
export function totpStep(
  secret: string,
  code: string,
  now = Date.now(),
): number | undefined {
  const given = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return undefined;
  const key = base32Decode(secret);
  let found: number | undefined;
  for (let step = stepAt(now) - DRIFT; step <= stepAt(now) + DRIFT; step += 1) {
    if (timingSafeEqual(Buffer.from(hotp(key, step)), Buffer.from(given))) {
      found = step;
    }
  }
  return found;
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function otpauthUri(
  secret: string,
  issuer: string,
  account: string,
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
}

/** Die Codes haben 80 Bit Zufall, ein schneller Hash genügt. */
export const recoveryHash = (code: string) =>
  createHash('sha256')
    .update(code.toUpperCase().replace(/[^A-Z2-7]/g, ''))
    .digest('hex');

export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: RECOVERY_CODES }, () =>
    base32Encode(randomBytes(10)).replace(/(.{4})(?=.)/g, '$1-'),
  );
  return { codes, hashes: codes.map(recoveryHash) };
}
