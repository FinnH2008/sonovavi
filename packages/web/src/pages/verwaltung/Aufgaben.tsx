import type {
  ApiTask,
  ApiTasks,
  TaskId,
  TaskSchedule,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { clock, date, duration } from '../../lib/format.js';
import { Button } from '../../ui/Button.js';
import { Dialog, Field } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { adminKeys, ago, Laden } from './gemeinsam.js';

const TASKS: Record<TaskId, { title: string; text: string }> = {
  scan: {
    title: 'Bibliotheken einlesen',
    text: 'Sucht nach neuen, geänderten und fehlenden Dateien.',
  },
  analysis: {
    title: 'Analyse',
    text: 'Misst Lichtspur, Vorschaubilder, Vorspann und Abspann, sobald etwas Neues da ist.',
  },
  metadata: {
    title: 'Angaben neu holen',
    text: 'Fragt die Dienste für alle Filme und Serien erneut.',
  },
  cleanup: {
    title: 'Aufräumen',
    text: 'Entfernt abgelaufene Anmeldungen, verkleinert den Bildspeicher und leert auf Wunsch den Papierkorb.',
  },
  backup: {
    title: 'Datenbank sichern',
    text: 'Legt eine Sicherung im Datenordner ab.',
  },
};

const WEEKDAYS = [
  'Sonntag',
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
];

function describe(task: ApiTask): string {
  const { schedule, window } = task;
  if (window !== undefined)
    return window ? `Nur von ${window.from} bis ${window.to} Uhr` : 'Jederzeit';
  if (!schedule || schedule.mode === 'off') return 'Nur von Hand';
  if (schedule.mode === 'interval') {
    const { minutes } = schedule;
    return minutes % 60
      ? `Alle ${String(minutes)} Minuten`
      : minutes === 60
        ? 'Stündlich'
        : `Alle ${String(minutes / 60)} Stunden`;
  }
  const day =
    schedule.weekday === null
      ? 'Täglich'
      : `Jeden ${WEEKDAYS[schedule.weekday] ?? ''}`;
  return `${day} um ${schedule.time} Uhr`;
}

export default function Aufgaben() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: adminKeys.tasks,
    queryFn: () => api.get<ApiTasks>('/admin/tasks'),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.tasks.some((task) => task.running) ? 2000 : 15_000,
  });
  const [editing, setEditing] = useState<ApiTask>();

  const start = async (id: TaskId) => {
    try {
      client.setQueryData(
        adminKeys.tasks,
        await api.post<ApiTasks>(`/admin/tasks/${id}/run`),
      );
      toast(`„${TASKS[id].title}“ gestartet.`);
    } catch (failure) {
      toastError(failure);
    }
  };

  return (
    <>
      <header className="verwaltung-titel">
        <h2>Aufgaben</h2>
      </header>
      {!data ? (
        <Laden error={error} retry={refetch} />
      ) : (
        <>
          <p className="verwaltung-leise verwaltung-vorwort">
            Uhrzeiten gelten in der Zeitzone des Servers ({data.timeZone}).
          </p>
          <ul>
            {data.tasks.map((task) => (
              <li className="verwaltung-zeile" key={task.id}>
                <div className="verwaltung-zeile-text">
                  <h3>
                    {TASKS[task.id].title}
                    <small>{task.running ? 'läuft' : describe(task)}</small>
                  </h3>
                  <p>{TASKS[task.id].text}</p>
                  <p className="verwaltung-pfad">
                    {task.unavailable ?? <Status task={task} />}
                  </p>
                </div>
                <div className="verwaltung-zeile-knoepfe">
                  <Button
                    size="small"
                    onClick={() => {
                      setEditing(task);
                    }}
                  >
                    Zeitplan
                  </Button>
                  <Button
                    size="small"
                    icon="play"
                    disabled={task.running || Boolean(task.unavailable)}
                    onClick={() => {
                      void start(task.id);
                    }}
                  >
                    Jetzt ausführen
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && (
        <Zeitplan
          task={editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </>
  );
}

const took = (ms: number): string =>
  ms < 60_000
    ? `${String(Math.max(1, Math.round(ms / 1000)))} s`
    : duration(ms);

function Status({ task }: { task: ApiTask }) {
  const { lastRun, nextRunAt } = task;
  return (
    <>
      {lastRun
        ? `Zuletzt ${ago(lastRun.at)}, ${took(lastRun.durationMs)}: ${lastRun.ok ? '' : 'Fehlgeschlagen – '}${lastRun.message}`
        : 'Noch nie gelaufen'}
      {nextRunAt !== null &&
        ` · Als Nächstes am ${date(nextRunAt)} um ${clock(nextRunAt)}`}
    </>
  );
}

const MODES: { value: TaskSchedule['mode']; label: string }[] = [
  { value: 'off', label: 'Nur von Hand' },
  { value: 'interval', label: 'In Abständen' },
  { value: 'daily', label: 'Zu einer Uhrzeit' },
];

function Zeitplan({ task, onClose }: { task: ApiTask; onClose: () => void }) {
  const client = useQueryClient();
  const { schedule, window } = task;
  const [mode, setMode] = useState(schedule?.mode ?? 'off');
  const [minutes, setMinutes] = useState(
    schedule?.mode === 'interval' ? schedule.minutes : 60,
  );
  const [time, setTime] = useState(
    schedule?.mode === 'daily' ? schedule.time : '03:00',
  );
  const [weekday, setWeekday] = useState(
    schedule?.mode === 'daily' ? schedule.weekday : null,
  );
  const [limited, setLimited] = useState(Boolean(window));
  const [from, setFrom] = useState(window?.from ?? '01:00');
  const [to, setTo] = useState(window?.to ?? '06:00');
  const [keep, setKeep] = useState(task.keep);
  const [trashDays, setTrashDays] = useState(task.trashDays);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const next: TaskSchedule =
      mode === 'off'
        ? { mode }
        : mode === 'interval'
          ? { mode, minutes }
          : { mode, time, weekday };
    try {
      client.setQueryData(
        adminKeys.tasks,
        await api.patch<ApiTasks>(
          `/admin/tasks/${task.id}`,
          window !== undefined
            ? { window: limited ? { from, to } : null }
            : { schedule: next, keep, trashDays },
        ),
      );
      onClose();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };

  const clockField = (
    label: string,
    value: string,
    change: (value: string) => void,
  ) => (
    <Field label={label}>
      <input
        type="time"
        required
        value={value}
        onChange={(event) => {
          change(event.target.value);
        }}
      />
    </Field>
  );
  const numberField = (
    label: string,
    value: number,
    change: (value: number) => void,
    min: number,
    max: number,
    hint?: string,
  ) => (
    <Field label={label} hint={hint}>
      <input
        type="number"
        required
        min={min}
        max={max}
        value={value}
        onChange={(event) => {
          change(Number(event.target.value));
        }}
      />
    </Field>
  );

  return (
    <Dialog open onClose={onClose} title={TASKS[task.id].title}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {window !== undefined ? (
          <>
            <Field label="Wann">
              <select
                value={limited ? 'window' : 'always'}
                onChange={(event) => {
                  setLimited(event.target.value === 'window');
                }}
              >
                <option value="always">Jederzeit</option>
                <option value="window">Nur in einem Zeitfenster</option>
              </select>
            </Field>
            {limited && (
              <>
                {clockField('Von', from, setFrom)}
                {clockField('Bis', to, setTo)}
                <p className="verwaltung-leise">
                  Eine begonnene Datei wird noch fertig.
                </p>
              </>
            )}
          </>
        ) : (
          <>
            <Field label="Wann">
              <select
                value={mode}
                onChange={(event) => {
                  setMode(event.target.value as TaskSchedule['mode']);
                }}
              >
                {MODES.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </Field>
            {mode === 'interval' &&
              numberField('Abstand in Minuten', minutes, setMinutes, 5, 43_200)}
            {mode === 'daily' && (
              <>
                <Field label="Tag">
                  <select
                    value={weekday ?? ''}
                    onChange={(event) => {
                      const { value } = event.target;
                      setWeekday(value === '' ? null : Number(value));
                    }}
                  >
                    <option value="">Jeden Tag</option>
                    {WEEKDAYS.map((label, index) => (
                      <option key={label} value={index}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                {clockField('Uhrzeit', time, setTime)}
              </>
            )}
          </>
        )}
        {keep !== undefined &&
          numberField(
            'Automatische Sicherungen behalten',
            keep,
            setKeep,
            1,
            100,
            'Ältere werden gelöscht. Selbst angelegte und hochgeladene bleiben.',
          )}
        {trashDays !== undefined &&
          numberField(
            'Papierkorb leeren nach Tagen',
            trashDays,
            setTrashDays,
            0,
            3650,
            '0 heißt nie. Was hier gelöscht wird, ist endgültig weg.',
          )}
        <div className="dialog-knoepfe">
          <Button onClick={onClose} data-zuerst="">
            Abbrechen
          </Button>
          <Button type="submit" kind="primary" disabled={busy}>
            Speichern
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
