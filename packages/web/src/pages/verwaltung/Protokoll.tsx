import type { LogEntry, LogLevel } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { clock, date } from '../../lib/format.js';
import { Choice } from '../../ui/controls.js';
import { Laden } from './gemeinsam.js';

const LEVELS: { value: LogLevel; label: string }[] = [
  { value: 'debug', label: 'Alles' },
  { value: 'info', label: 'Ab Hinweis' },
  { value: 'warn', label: 'Ab Warnung' },
  { value: 'error', label: 'Nur Fehler' },
];

const LABEL: Record<LogLevel, string> = {
  trace: 'Spur',
  debug: 'Suche',
  info: 'Hinweis',
  warn: 'Warnung',
  error: 'Fehler',
  fatal: 'Absturz',
};

export default function Protokoll() {
  const [level, setLevel] = useState<LogLevel>('info');
  const { data, error, refetch } = useQuery({
    queryKey: ['admin', 'log', level],
    queryFn: () => api.get<LogEntry[]>('/admin/log', { level }),
    staleTime: 0,
    refetchInterval: 10_000,
  });

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Protokoll</h2>
        <div>
          <a
            className="verwaltung-laden"
            href={`/api/admin/log/download?level=${level}`}
            download
          >
            Herunterladen
          </a>
        </div>
      </header>
      <p className="verwaltung-leise verwaltung-vorwort">
        Die letzten Meldungen seit dem Start des Servers. Passwörter und
        Schlüssel sind geschwärzt.
      </p>
      <Choice
        label="Wie viel"
        value={level}
        options={LEVELS}
        onChange={setLevel}
      />
      {!data ? (
        <Laden error={error} retry={refetch} />
      ) : data.length === 0 ? (
        <p className="verwaltung-leise">Hier steht nichts.</p>
      ) : (
        <ol className="protokoll">
          {data.map((entry) => (
            <li key={entry.id} data-stufe={entry.level}>
              <time>
                {date(entry.time)} {clock(entry.time)}
              </time>
              <strong>{LABEL[entry.level]}</strong>
              <span>{entry.message}</span>
              {entry.details && (
                <details>
                  <summary>Einzelheiten</summary>
                  <code>{entry.details}</code>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
