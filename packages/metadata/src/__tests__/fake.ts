import { pacing } from '../http.js';

/** Wartezeiten werden nur mitgeschrieben, damit Tests sofort durchlaufen. */
export const sleeps: number[] = [];
pacing.sleep = async (ms) => {
  sleeps.push(ms);
};

export interface Call {
  url: URL;
  method: string;
  headers: Headers;
  body?: string;
}

/** Ein Antworter liefert JSON, eine fertige Antwort oder `undefined` (404). */
export type Route = (call: Call) => unknown;

export function fakeFetch(route: Route) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    const answer = route(call);
    if (answer instanceof Response) return answer;
    if (answer === undefined) return new Response('{}', { status: 404 });
    return Response.json(answer);
  }) satisfies typeof globalThis.fetch;
  return { fetch, calls };
}

export const status = (code: number, headers?: Record<string, string>) =>
  new Response('{}', { status: code, headers });
