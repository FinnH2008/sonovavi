/**
 * Woher eine Anfrage kommt: aus dem Heimnetz oder von unterwegs, und welche
 * Adresse dem Reverse Proxy zu glauben ist.
 */
import type { IncomingHttpHeaders } from 'node:http';
import { BlockList, isIP } from 'node:net';

/** Private Netze, Loopback, Link-local und CGNAT (auch Tailscale). */
const HOME = new BlockList();
for (const [net, prefix] of [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['100.64.0.0', 10],
] as const) {
  HOME.addSubnet(net, prefix, 'ipv4');
}
HOME.addAddress('::1', 'ipv6');
HOME.addSubnet('fc00::', 7, 'ipv6');
HOME.addSubnet('fe80::', 10, 'ipv6');

/** Ohne Zonenangabe und ohne die IPv6-Verpackung von IPv4. */
const plain = (address: string) =>
  address
    .trim()
    .replace(/%.*$/, '')
    .replace(/^::ffff:(?=\d+\.)/i, '');

export function isHomeAddress(address: string): boolean {
  const ip = plain(address);
  const family = isIP(ip);
  return family !== 0 && HOME.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Für `TRUST_PROXY`: Geglaubt wird nur dem unmittelbaren Gegenüber, und nur,
 * wenn es selbst im Heimnetz steht. Damit gilt der letzte Eintrag in
 * `X-Forwarded-For`, den der Proxy angehängt hat; alles davor kann der Client
 * erfunden haben.
 */
export const trustHomeProxy = (address: string, hop: number): boolean =>
  hop === 0 && isHomeAddress(address);

const values = (header: string | string[] | undefined): string[] =>
  [header ?? []]
    .flat()
    .flatMap((entry) => entry.split(','))
    .map((entry) => entry.trim())
    .filter(Boolean);

/** Adressen mit Port, wie sie manche Proxys schreiben. */
const withoutPort = (entry: string) =>
  /^\[(.+)\](?::\d+)?$/.exec(entry)?.[1] ??
  /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(entry)?.[1] ??
  entry;

/**
 * Unterwegs ist, wessen Adresse nicht aus dem Heimnetz stammt. Nennen die
 * Proxy-Köpfe irgendwo eine fremde Adresse, gilt das auch ohne `TRUST_PROXY`:
 * Sonst sähe hinter einem Proxy jeder wie zu Hause aus. Wer solche Köpfe
 * erfindet, macht sich damit nur selbst zum Fremden.
 */
export function isRemoteClient(
  ip: string,
  headers: IncomingHttpHeaders,
): boolean {
  return (
    !isHomeAddress(ip) ||
    [...values(headers['x-forwarded-for']), ...values(headers['x-real-ip'])]
      .map(withoutPort)
      .some((entry) => !isHomeAddress(entry))
  );
}

export const isRemote = (request: {
  ip: string;
  headers: IncomingHttpHeaders;
}): boolean => isRemoteClient(request.ip, request.headers);

/** Die Adresse des Clients ohne Fastify, etwa beim WebSocket. */
export function clientAddress(
  socketAddress: string,
  headers: IncomingHttpHeaders,
  trustProxy: boolean,
): string {
  const forwarded = values(headers['x-forwarded-for']).at(-1);
  return trustProxy && forwarded && isHomeAddress(socketAddress)
    ? forwarded
    : socketAddress;
}
