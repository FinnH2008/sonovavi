import {
  VERSION_PROFILES,
  type ApiVersionsQueued,
  type VersionProfileId,
} from '@sonovavi/core/browser';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { plural } from '../lib/format.js';
import { adminKeys } from '../lib/queries.js';
import { Button } from './Button.js';
import { Dialog } from './controls.js';
import { toast, toastError } from './toast.js';

export const PROFILE_OPTIONS = (
  Object.keys(VERSION_PROFILES) as VersionProfileId[]
).map((value) => ({ value, label: value }));

export function usePreTranscode() {
  const client = useQueryClient();
  return async (
    target: { itemId: string } | { libraryId: string },
    profile: VersionProfileId,
  ) => {
    try {
      const { queued, skipped } = await api.post<ApiVersionsQueued>(
        '/admin/versions',
        { ...target, profile },
      );
      toast(
        queued
          ? `${plural(queued, 'Datei', 'Dateien')} in der Warteschlange.`
          : skipped
            ? 'Nichts zu tun: schon vorhanden oder schon passend.'
            : 'Hier gibt es keine Datei.',
      );
      await client.invalidateQueries({ queryKey: adminKeys.versions });
    } catch (error) {
      toastError(error);
    }
  };
}

/** Auswahl der Güte für einen Titel, eine Staffel oder Serie. */
export function PreTranscodeDialog({
  itemId,
  title,
  open,
  onClose,
}: {
  itemId: string;
  title: string;
  open: boolean;
  onClose: () => void;
}) {
  const start = usePreTranscode();
  return (
    <Dialog open={open} onClose={onClose} title={`${title} vorab umwandeln`}>
      <p>
        Der Server rechnet im Hintergrund eine Fassung, die beim Abspielen ohne
        Umwandeln läuft. Die Originale bleiben unberührt.
      </p>
      <div className="dialog-knoepfe">
        <Button onClick={onClose}>Schließen</Button>
        {PROFILE_OPTIONS.map(({ value, label }) => (
          <Button
            key={value}
            kind="primary"
            onClick={() => {
              onClose();
              void start({ itemId }, value);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
