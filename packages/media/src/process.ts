import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import type { Readable } from 'node:stream';
import { MediaError } from '@sonovavi/core';

export interface Tools {
  ffmpeg: string;
  ffprobe: string;
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Hintergrundarbeit läuft mit niedriger Priorität. */
  background?: boolean;
  timeoutMs?: number;
  onStdout?: (stream: Readable) => void;
  onStderrLine?: (line: string) => void;
}

/** Startet ein Programm ohne Shell und sammelt seine Ausgabe. */
export function run(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      // Abbrechen heißt sofort: ffmpeg soll nichts mehr zu Ende schreiben.
      ...(options.signal && {
        signal: options.signal,
        killSignal: 'SIGKILL',
      }),
    });
    if (options.background && child.pid) {
      try {
        os.setPriority(child.pid, 15);
      } catch {
        // Ohne Recht dazu läuft es eben mit normaler Priorität.
      }
    }
    const chunks: Buffer[] = [];
    let stderr = '';
    let partial = '';
    const timer = options.timeoutMs
      ? setTimeout(() => child.kill('SIGKILL'), options.timeoutMs)
      : undefined;

    if (child.stdout) {
      if (options.onStdout) options.onStdout(child.stdout);
      else child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    }
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => {
      stderr = (stderr + text).slice(-8000);
      if (!options.onStderrLine) return;
      partial += text;
      const lines = partial.split(/[\r\n]+/);
      partial = lines.pop() ?? '';
      for (const line of lines) options.onStderrLine(line);
    });
    child.once('error', (cause) => {
      clearTimeout(timer);
      reject(
        cause.name === 'AbortError'
          ? cause
          : new MediaError(`${command} ließ sich nicht starten.`, { cause }),
      );
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (partial && options.onStderrLine) options.onStderrLine(partial);
      if (code === 0) resolve({ stdout: Buffer.concat(chunks), stderr });
      else {
        const reason = stderr.trim().split('\n').slice(-3).join(' ');
        reject(new MediaError(`${command} brach ab (${code}): ${reason}`));
      }
    });
  });
}
