/** Verwaltung „Zugriff“: wie der Server diese Anfrage sieht, und was auffällt. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AccessReport } from '@sonovavi/core';
import { mayAccessRemotely, type UserRow } from '@sonovavi/db';
import type { AppContext } from '../context.js';
import { isHomeAddress, isRemote } from '../network.js';

const HEADERS = [
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-real-ip',
  'forwarded',
];

function warnings(
  ctx: AppContext,
  request: FastifyRequest,
  proxied: boolean,
): AccessReport['warnings'] {
  const found: AccessReport['warnings'] = [];
  const add = (title: string, text: string) => found.push({ title, text });
  const socket = request.raw.socket.remoteAddress ?? '';
  const trust = ctx.config.TRUST_PROXY;

  if (proxied && !trust) {
    add(
      'Proxy ohne TRUST_PROXY',
      'Die Anfrage kam über einen Proxy, dem der Server nicht glaubt. Alle erscheinen mit dessen Adresse: Die Sperre nach falschen Passwörtern trifft dann alle zugleich. Setze TRUST_PROXY auf true und starte neu.',
    );
  }
  if (proxied && trust && !isHomeAddress(socket)) {
    add(
      'Proxy außerhalb des Heimnetzes',
      'Der Proxy selbst hat eine öffentliche Adresse. Seinen Angaben glaubt der Server nicht, alle gelten als unterwegs.',
    );
  }
  if (trust && !proxied) {
    add(
      'Ohne Proxy angekommen',
      'TRUST_PROXY ist an, diese Anfrage kam aber direkt. Ist der Port neben dem Proxy offen, können Geräte im Heimnetz ihre Adresse selbst angeben. Öffne nach außen nur den Proxy.',
    );
  }
  if (isRemote(request) && request.protocol !== 'https') {
    add(
      'Unverschlüsselt von unterwegs',
      'Passwörter und Anmeldungen gehen im Klartext über das Internet. Richte HTTPS ein.',
    );
  }

  const open = ctx.store.users.list().filter(mayAccessRemotely);
  const names = (filter: (user: UserRow) => boolean) =>
    open
      .filter(filter)
      .map((user) => user.name)
      .join(', ');
  const bare = names((u) => u.password_hash === null && u.pin_hash === null);
  if (bare) {
    add(
      'Konten ohne Passwort',
      `${bare}: Wer den Server erreicht, kommt ohne Passwort hinein. Vergib Passwörter oder schalte den Zugriff von unterwegs ab.`,
    );
  }
  const pinOnly = names((u) => u.password_hash === null && u.pin_hash !== null);
  if (pinOnly) {
    add(
      'Konten nur mit PIN',
      `${pinOnly}: Eine PIN ist für den Fernseher gedacht und leichter zu erraten als ein Passwort.`,
    );
  }
  return found;
}

export function accessRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/admin/access', (request): AccessReport => {
    ctx.auth.requireAdmin(request);
    const headers = HEADERS.flatMap((name) => {
      const value = [request.headers[name] ?? []].flat().join(', ');
      return value ? [{ name, value }] : [];
    });
    return {
      address: request.ip,
      socketAddress: request.raw.socket.remoteAddress ?? '',
      remote: isRemote(request),
      protocol: request.protocol === 'https' ? 'https' : 'http',
      trustProxy: ctx.config.TRUST_PROXY,
      headers,
      warnings: warnings(ctx, request, headers.length > 0),
    };
  });
}
