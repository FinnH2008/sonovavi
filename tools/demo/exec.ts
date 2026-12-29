import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const FFMPEG = process.env['FFMPEG_PATH'] || 'ffmpeg';

export async function ffmpeg(args: readonly string[]): Promise<void> {
  await execute(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    maxBuffer: 8 * 1024 * 1024,
  });
}

export type Limit = <T>(task: () => Promise<T>) => Promise<T>;

/** Lässt einen Kern frei, damit der Rechner nebenher benutzbar bleibt. */
export function limiter(
  slots = Math.max(1, os.availableParallelism() - 1),
): Limit {
  let free = slots;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
