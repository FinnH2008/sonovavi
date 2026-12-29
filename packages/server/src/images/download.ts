import { lookup } from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { UpstreamError } from '@sonovavi/core';

export interface HttpReply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Buffer>;
  close(): void;
}

export type Transport = (url: URL, signal: AbortSignal) => Promise<HttpReply>;

const MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 4;

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 0) return false;
  // Eingebettete IPv4-Adressen („::ffff:127.0.0.1“) prüft BlockList selbst.
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Geprüft wird beim Verbinden selbst: Eine Vorabfrage ließe sich durch einen
 * Namen umgehen, der beim zweiten Mal auf eine innere Adresse zeigt.
 */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 4);
    const [first] = addresses;
    if (!first || !addresses.every((entry) => isPublicAddress(entry.address))) {
      return callback(
        new UpstreamError('Bildadressen im eigenen Netz sind nicht erlaubt.'),
        '',
        4,
      );
    }
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
};

export const httpsTransport: Transport = (url, signal) =>
  new Promise((resolve, reject) => {
    const request = https.get(
      url,
      { lookup: publicLookup, signal },
      (response) => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: response,
          close: () => response.destroy(),
        });
      },
    );
    request.on('error', reject);
  });

function checkUrl(value: string, base?: URL): URL {
  const url = new URL(value, base);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:') {
    throw new UpstreamError('Bilder werden nur über https geladen.');
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    (net.isIP(host) !== 0 && !isPublicAddress(host))
  ) {
    throw new UpstreamError('Bildadressen im eigenen Netz sind nicht erlaubt.');
  }
  return url;
}

export async function downloadImage(
  address: string,
  transport: Transport = httpsTransport,
): Promise<Buffer> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = checkUrl(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const reply = await transport(url, signal);
    try {
      const { location } = reply.headers;
      if (reply.status >= 300 && reply.status < 400 && location) {
        url = checkUrl(String(location), url);
        continue;
      }
      if (reply.status !== 200) {
        throw new UpstreamError(`Bild nicht ladbar (Status ${reply.status}).`);
      }
      if (!String(reply.headers['content-type']).startsWith('image/')) {
        throw new UpstreamError('Die Adresse liefert kein Bild.');
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of reply.body) {
        size += chunk.length;
        if (size > MAX_BYTES) {
          throw new UpstreamError('Das Bild ist größer als 25 MB.');
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } finally {
      reply.close();
    }
  }
  throw new UpstreamError('Zu viele Weiterleitungen beim Laden des Bildes.');
}
