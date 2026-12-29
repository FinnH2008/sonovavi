/** Antwortet auf die Suche der Jellyfin-Apps im eigenen Netz (UDP 7359). */
import dgram from 'node:dgram';
import os from 'node:os';
import type { AppContext } from '../context.js';

export const DISCOVERY_PORT = 7359;
const VIRTUAL =
  /^(docker|veth|br-|virbr|tun|tap|wg|zt|tailscale|utun|vmnet|vboxnet|vEthernet|cni|flannel)/i;

type Interfaces = ReturnType<typeof os.networkInterfaces>;

const toNumber = (ip: string) =>
  ip.split('.').reduce((value, part) => value * 256 + Number(part), 0);

/** Die eigene Adresse, unter der uns der Fragende erreicht. */
export function pickAddress(interfaces: Interfaces, remote: string): string {
  const candidates = Object.entries(interfaces).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter((entry) => entry.family === 'IPv4')
      .map((entry) => ({ ...entry, virtual: VIRTUAL.test(name) })),
  );
  const sameSubnet = candidates.filter((entry) => {
    const mask = toNumber(entry.netmask);
    const network = (ip: string) => (toNumber(ip) & mask) >>> 0;
    return network(entry.address) === network(remote);
  });
  const real = candidates.filter((entry) => !entry.internal && !entry.virtual);
  const best =
    sameSubnet.find((entry) => !entry.virtual) ?? sameSubnet[0] ?? real[0];
  return best?.address ?? '127.0.0.1';
}

export function startDiscovery(
  ctx: AppContext,
  options: { port?: number } = {},
): { stop(): void; ready: Promise<number | undefined> } {
  if (!ctx.config.DISCOVERY_ENABLED) {
    return { stop: () => undefined, ready: Promise.resolve(undefined) };
  }
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let open = true;
  const stop = () => {
    if (!open) return;
    open = false;
    socket.close();
  };

  socket.on('message', (message, remote) => {
    if (!/who is jellyfinserver\?/i.test(message.toString('utf8'))) return;
    const address = pickAddress(os.networkInterfaces(), remote.address);
    const reply = JSON.stringify({
      Address: `http://${address}:${ctx.config.PORT}`,
      Id: ctx.serverId,
      Name: ctx.config.APP_NAME,
      EndpointAddress: null,
    });
    socket.send(reply, remote.port, remote.address, (error) => {
      if (error) ctx.log.warn({ err: error }, 'Antwort auf Suche gescheitert');
    });
  });

  const ready = new Promise<number | undefined>((resolve) => {
    socket.on('error', (error) => {
      // Ohne Suche läuft der Server weiter; die Adresse tippt man dann ein.
      ctx.log.warn({ err: error }, 'Suche im Netz nicht verfügbar');
      stop();
      resolve(undefined);
    });
    socket.bind(options.port ?? DISCOVERY_PORT, () =>
      resolve(socket.address().port),
    );
  });

  return { stop, ready };
}
