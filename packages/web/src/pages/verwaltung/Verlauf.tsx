import type {
  ApiUser,
  HistoryEntry,
  HistoryStats,
  NowPlaying,
} from '@sonovavi/core/browser';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import {
  clock,
  date,
  duration,
  episodeLabel,
  plural,
} from '../../lib/format.js';
import { Link } from '../../lib/router.js';
import { Button } from '../../ui/Button.js';
import { Field } from '../../ui/controls.js';
import { adminKeys, Laden } from './gemeinsam.js';
import { chartBars, dayInput, rangeOf } from './verlauf.js';

const METHOD: Record<NowPlaying['method'], string> = {
  direct: 'Originaldatei',
  remux: 'Neu verpackt',
  transcode: 'Umgerechnet',
};
const PAGE = 50;

const hours = (ms: number) =>
  `${(ms / 3_600_000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Std.`;

export default function Verlauf() {
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState(() =>
    dayInput(new Date(Date.now() - 29 * 86_400_000)),
  );
  const [to, setTo] = useState('');
  const filter = {
    ...(userId && { userId }),
    ...rangeOf(from, to),
  };

  const users = useQuery({
    queryKey: adminKeys.users,
    queryFn: () => api.get<ApiUser[]>('/admin/users'),
  });
  const stats = useQuery({
    queryKey: ['admin', 'history', 'stats', filter],
    queryFn: () => api.get<HistoryStats>('/admin/history/stats', filter),
    staleTime: 0,
  });
  const list = useInfiniteQuery({
    queryKey: ['admin', 'history', 'list', filter],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<HistoryEntry[]>('/admin/history', {
        ...filter,
        limit: PAGE,
        offset: pageParam,
      }),
    getNextPageParam: (last, pages) =>
      last.length === PAGE ? pages.length * PAGE : undefined,
    staleTime: 0,
  });
  const entries = list.data?.pages.flat();
  const data = stats.data;

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Verlauf</h2>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        Was alle Konten abgespielt haben. Notizen aus dem Filmtagebuch bleiben
        privat.
      </p>
      <div className="verlauf-filter">
        <Field label="Konto">
          <select
            value={userId}
            onChange={(event) => {
              setUserId(event.target.value);
            }}
          >
            <option value="">Alle Konten</option>
            {users.data?.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Von">
          <input
            type="date"
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
            }}
          />
        </Field>
        <Field label="Bis">
          <input
            type="date"
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
            }}
          />
        </Field>
      </div>

      {!data ? (
        <Laden error={stats.error} retry={stats.refetch} />
      ) : data.plays === 0 ? (
        <p className="verwaltung-leise">In diesem Zeitraum lief nichts.</p>
      ) : (
        <>
          <p>
            <strong>
              {plural(data.plays, 'Wiedergabe', 'Wiedergaben')},{' '}
              {hours(data.watchedMs)}
            </strong>
          </p>
          <Diagramm days={data.days} from={from} to={to} />
          <section className="verwaltung-gruppe">
            <h2>Je Konto</h2>
            <ul className="verlauf-liste">
              {data.accounts.map((account) => (
                <li key={account.userId}>
                  <p className="verwaltung-wer">
                    <i
                      style={{ background: account.color }}
                      aria-hidden="true"
                    />
                    {account.name}
                  </p>
                  <span>
                    {plural(account.plays, 'Wiedergabe', 'Wiedergaben')} ·{' '}
                    {hours(account.watchedMs)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className="verwaltung-gruppe">
            <h2>Am meisten gesehen</h2>
            <ol className="verlauf-liste">
              {data.titles.map((title) => (
                <li key={title.id}>
                  <Link to={`/titel/${title.id}`}>{title.title}</Link>
                  <span>
                    {plural(title.plays, 'Wiedergabe', 'Wiedergaben')} ·{' '}
                    {hours(title.watchedMs)}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}

      <section className="verwaltung-gruppe">
        <h2>Im Einzelnen</h2>
        {!entries ? (
          <Laden error={list.error} retry={list.refetch} />
        ) : (
          <ul className="verlauf-liste">
            {entries.map((entry) => (
              <li key={entry.id}>
                <div>
                  <Link to={`/titel/${entry.itemId}`}>
                    {entry.seriesTitle
                      ? `${entry.seriesTitle}: ${episodeLabel({
                          ...(entry.episode !== undefined && {
                            number: entry.episode,
                          }),
                          ...(entry.season !== undefined && {
                            seasonNumber: entry.season,
                          }),
                        })} ${entry.title}`
                      : entry.title}
                  </Link>
                  <p className="verwaltung-wer">
                    <i
                      style={{ background: entry.userColor }}
                      aria-hidden="true"
                    />
                    {entry.userName} · {entry.device} · {entry.client} ·{' '}
                    {METHOD[entry.method]}
                  </p>
                </div>
                <span>
                  {date(entry.startedAt)}, {clock(entry.startedAt)}
                  <br />
                  {duration(entry.watchedMs) || 'unter 1 Min.'}
                  {entry.completed && ' · zu Ende'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div>
            <Button
              disabled={list.isFetchingNextPage}
              onClick={() => {
                void list.fetchNextPage();
              }}
            >
              Mehr zeigen
            </Button>
          </div>
        )}
      </section>
    </>
  );
}

function Diagramm({
  days,
  from,
  to,
}: {
  days: HistoryStats['days'];
  from: string;
  to: string;
}) {
  const { weekly, bars } = chartBars(days, from, to);
  const max = Math.max(1, ...bars.map((bar) => bar.watchedMs));
  const label = (bar: (typeof bars)[number]) =>
    `${weekly ? 'Woche ab ' : ''}${date(`${bar.day}T12:00`)}: ${plural(bar.plays, 'Wiedergabe', 'Wiedergaben')}, ${hours(bar.watchedMs)}`;
  const first = bars[0];
  const last = bars.at(-1);
  return (
    <section className="verwaltung-gruppe">
      <h2>{weekly ? 'Je Woche' : 'Je Tag'}</h2>
      <p className="verwaltung-leise">
        Gesehene Stunden, der höchste Balken sind {hours(max)}.
      </p>
      <ul className="verlauf-diagramm">
        {bars.map((bar) => (
          <li key={bar.day} title={label(bar)}>
            <span className="sr-only">{label(bar)}</span>
            <i style={{ height: `${String((bar.watchedMs / max) * 100)}%` }} />
          </li>
        ))}
      </ul>
      {first && last && (
        <p className="verlauf-achse">
          <span>{date(`${first.day}T12:00`)}</span>
          <span>{date(`${last.day}T12:00`)}</span>
        </p>
      )}
    </section>
  );
}
