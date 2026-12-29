import type { ApiLibrary, LibraryKind } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api } from '../../lib/api.js';
import { clock, date } from '../../lib/format.js';
import { Button } from '../../ui/Button.js';
import { Dialog } from '../../ui/controls.js';
import { toastError } from '../../ui/toast.js';

export const adminKeys = {
  libraries: ['admin', 'libraries'] as const,
  providers: ['admin', 'providers'] as const,
  users: ['admin', 'users'] as const,
  unmatched: ['admin', 'unmatched'] as const,
};

export const useLibraries = () =>
  useQuery({
    queryKey: adminKeys.libraries,
    queryFn: () => api.get<ApiLibrary[]>('/admin/libraries'),
  });

export const KIND_LABEL: Record<LibraryKind, string> = {
  movies: 'Filme',
  shows: 'Serien',
  videos: 'Eigene Videos',
};

/** „gerade eben“, „vor 5 Min.“, sonst das Datum. */
export function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 2) return 'gerade eben';
  if (minutes < 60) return `vor ${String(minutes)} Min.`;
  if (new Date(at).toDateString() === new Date().toDateString())
    return `heute um ${clock(at)}`;
  return `am ${date(at)}`;
}

/** Platz halten, solange geladen wird, und Fehler mit neuem Versuch zeigen. */
export function Laden({
  error,
  retry,
  rows = 3,
}: {
  error: Error | null;
  retry: () => unknown;
  rows?: number;
}) {
  if (error)
    return (
      <div className="verwaltung-fehler" role="alert">
        <p>{error.message}</p>
        <Button
          icon="refresh"
          onClick={() => {
            void retry();
          }}
        >
          Noch einmal versuchen
        </Button>
      </div>
    );
  return (
    <div className="verwaltung-laedt" aria-busy="true" aria-label="Lädt">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

/** Rückfrage vor Schritten, die sich nicht zurücknehmen lassen. */
export function Bestaetigen({
  open,
  title,
  action,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  action: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <p className="verwaltung-leise">{children}</p>
      <div className="dialog-knoepfe">
        <Button onClick={onClose} data-zuerst="">
          Abbrechen
        </Button>
        <Button
          kind="danger"
          disabled={busy}
          onClick={() => {
            void run();
          }}
        >
          {action}
        </Button>
      </div>
    </Dialog>
  );
}
