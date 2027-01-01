/**
 * Merkt sich die letzten Meldungen des Servers für die Verwaltung. Geschwärzt
 * wird schon beim Ablegen, damit Geheimnisse gar nicht erst liegen bleiben.
 */
import { LOG_LEVELS, type LogEntry, type LogLevel } from '@sonovavi/core';
import type { LogBuffer } from './context.js';

const MASK = '***';
/** Namen von Feldern, deren Inhalt niemand sehen soll. */
const SECRET_KEY =
  /pass(word|wd)?$|^pw$|^pin$|secret|token|api_?-?key|authorization|cookie|credential|hash$/i;
const NAMES =
  '(?:api[_-]?key|access[_-]?token|token|secret|password|passwd|pw|pin|authorization|cookie|x-emby-token|x-mediabrowser-token)';

const PATTERNS: [RegExp, string][] = [
  // Gespeicherte Passwörter.
  [/\$scrypt\$[^\s"']+/g, MASK],
  // Zugang in der Adresse: //name:passwort@rechner
  [/(\/\/)[^\s/:@"']+:[^\s/@"']+@/g, `$1${MASK}@`],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, `$1 ${MASK}`],
  [/(sonovavi_session=)[^;\s"']+/gi, `$1${MASK}`],
  // Token="…", api_key=…, password: '…', "secret":"…"
  [
    new RegExp(
      `(\\b${NAMES}\\\\?["']?\\s*[=:]\\s*)(\\\\?["'])[^"'\\\\]*`,
      'gi',
    ),
    `$1$2${MASK}`,
  ],
  [
    new RegExp(`(\\b${NAMES}\\s*[=:]\\s*)(?!["'\\\\*])[^&\\s,;"'}]+`, 'gi'),
    `$1${MASK}`,
  ],
];

export function redact(text: string, secrets: readonly string[] = []): string {
  let result = text;
  // Bekannte Schlüssel zuerst, egal in welcher Umgebung sie auftauchen.
  for (const secret of secrets) {
    if (secret.length >= 4) result = result.replaceAll(secret, MASK);
  }
  for (const [pattern, replacement] of PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function scrub(value: unknown, secrets: readonly string[], depth = 0): unknown {
  if (typeof value === 'string') return redact(value, secrets);
  if (typeof value !== 'object' || value === null) return value;
  if (depth > 6) return '…';
  if (Array.isArray(value))
    return value.slice(0, 50).map((v) => scrub(v, secrets, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      redact(key, secrets),
      SECRET_KEY.test(key) ? MASK : scrub(inner, secrets, depth + 1),
    ]),
  );
}

const LEVELS: Record<number, LogLevel> = {
  10: 'trace',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};
const rank = (level: LogLevel) => LOG_LEVELS.indexOf(level);

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)}…` : text;

export interface LogBufferOptions {
  secrets?: readonly string[];
  /** Wohin die Zeile außerdem unverändert geht. */
  output?: (line: string) => void;
  /** Höchstzahl je Gruppe: Warnungen und Fehler bzw. alles andere. */
  size?: number;
}

export function createLogBuffer(options: LogBufferOptions = {}): LogBuffer {
  const { secrets = [], output, size = 1000 } = options;
  // Getrennt, damit die vielen Anfragen keine Fehler verdrängen.
  const loud: LogEntry[] = [];
  const quiet: LogEntry[] = [];
  let next = 1;

  function parse(line: string): LogEntry {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch {
      data = { msg: line.trim() };
    }
    const { level, time, msg, pid: _pid, hostname: _host, ...rest } = data;
    const details = Object.keys(rest).length
      ? JSON.stringify(scrub(rest, secrets))
      : undefined;
    return {
      id: next++,
      time: typeof time === 'number' ? time : Date.now(),
      level: LEVELS[Number(level)] ?? 'info',
      message: cut(redact(typeof msg === 'string' ? msg : '', secrets), 1000),
      ...(details && { details: cut(details, 4000) }),
    };
  }

  return {
    write(line) {
      output?.(line);
      const entry = parse(line);
      const ring = rank(entry.level) >= rank('warn') ? loud : quiet;
      ring.push(entry);
      if (ring.length > size) ring.shift();
    },
    entries(minimum, limit = size * 2) {
      return [...loud, ...quiet]
        .filter((entry) => rank(entry.level) >= rank(minimum))
        .sort((a, b) => b.id - a.id)
        .slice(0, limit);
    },
  };
}
