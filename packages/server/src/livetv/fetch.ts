import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { UpstreamError } from '@sonovavi/core';
import { webUrl } from './parse.js';

const unzip = promisify(gunzip);
const TIMEOUT_MS = 60_000;

/** Holt eine Liste mit Obergrenze, auch entpackt. */
export async function fetchText(url: string, limit: number): Promise<string> {
  const target = webUrl(url);
  if (!target) throw new UpstreamError('Nur http- und https-Adressen.');
  const tooBig = () => new UpstreamError('Die Antwort ist zu groß.');
  let data: Buffer;
  try {
    const response = await fetch(target, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new UpstreamError(`Die Quelle antwortet mit ${response.status}.`);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > limit) throw tooBig();
      chunks.push(chunk);
    }
    data = Buffer.concat(chunks);
    if (data[0] === 0x1f && data[1] === 0x8b) {
      data = await unzip(data, { maxOutputLength: limit });
    }
  } catch (cause) {
    if (cause instanceof UpstreamError) throw cause;
    if ((cause as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') {
      throw tooBig();
    }
    // Ohne die Adresse: Sie kann Zugangsdaten enthalten.
    throw new UpstreamError('Die Quelle ist nicht erreichbar.', { cause });
  }
  return data.toString('utf8');
}
