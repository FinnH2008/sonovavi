import {
  FSK_STEPS,
  type ApiLibrary,
  type ApiUser,
} from '@sonovavi/core/browser';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.js';
import { useUser } from '../../lib/session.js';
import { Button } from '../../ui/Button.js';
import { Dialog, Field, Switch } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { Certificate } from '../Home.js';
import { Bestaetigen } from './gemeinsam.js';

/** Gedeckte Töne, auf denen der weiße Anfangsbuchstabe lesbar bleibt. */
const COLORS = [
  '#7a5c48',
  '#8a4b4b',
  '#7d4a6d',
  '#54528a',
  '#3f6282',
  '#356b68',
  '#4d6b45',
  '#6b6558',
];

/** Angebotene Grenzen in Mbit/s. */
const BITRATES = [1, 2, 3, 5, 8, 12, 20, 40];

/** Minuten seit Mitternacht ↔ „19:30“. */
const timeText = (minutes: number | undefined) =>
  minutes === undefined
    ? ''
    : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const toMinutes = (text: string) =>
  Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));

export default function KontoDialog({
  target,
  libraries,
  onClose,
  onChanged,
}: {
  target: 'neu' | ApiUser | null;
  libraries: readonly ApiLibrary[];
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={target === 'neu' ? 'Konto anlegen' : 'Konto bearbeiten'}
    >
      {target !== null && (
        <Form
          user={target === 'neu' ? undefined : target}
          libraries={libraries}
          onClose={onClose}
          onChanged={onChanged}
        />
      )}
    </Dialog>
  );
}

function Rate({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <select
      value={value ?? ''}
      onChange={(event) => {
        onChange(Number(event.target.value) || null);
      }}
    >
      <option value="">Ohne Grenze</option>
      {[
        ...new Set([
          ...BITRATES.map((mbit) => mbit * 1_000_000),
          ...(value ? [value] : []),
        ]),
      ]
        .sort((a, b) => a - b)
        .map((entry) => (
          <option key={entry} value={entry}>
            {(entry / 1_000_000).toLocaleString('de-DE')} Mbit/s
          </option>
        ))}
    </select>
  );
}

function Form({
  user,
  libraries,
  onClose,
  onChanged,
}: {
  user: ApiUser | undefined;
  libraries: readonly ApiLibrary[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const me = useUser();
  const [name, setName] = useState(user?.name ?? '');
  const [color, setColor] = useState(user?.color ?? COLORS[0] ?? '#7a5c48');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [dropPassword, setDropPassword] = useState(false);
  const [dropPin, setDropPin] = useState(false);
  const [isAdmin, setAdmin] = useState(user?.isAdmin ?? false);
  const [maxAge, setMaxAge] = useState<number | null>(user?.maxAge ?? null);
  const [libraryIds, setLibraryIds] = useState(user?.libraryIds ?? null);
  const [canDownload, setCanDownload] = useState(user?.canDownload ?? true);
  const [blocked, setBlocked] = useState(user?.blockedTags.join(', ') ?? '');
  const [hideUnrated, setHideUnrated] = useState(user?.hideUnrated ?? false);
  const [minutes, setMinutes] = useState(String(user?.dailyMinutes ?? ''));
  const [from, setFrom] = useState(timeText(user?.watchWindow?.from));
  const [to, setTo] = useState(timeText(user?.watchWindow?.to));
  const [canWatchTogether, setWatchTogether] = useState(
    user?.canWatchTogether ?? true,
  );
  const [canEditPlaylists, setEditPlaylists] = useState(
    user?.canEditPlaylists ?? true,
  );
  // Unberührt folgt das Recht dem Kinderschutz.
  const [liveTv, setLiveTv] = useState<boolean>();
  const restricted =
    maxAge !== null || hideUnrated || blocked.split(',').some((e) => e.trim());
  const wasRestricted =
    user !== undefined &&
    (user.maxAge !== null || user.hideUnrated || user.blockedTags.length > 0);
  const [maxBitrate, setMaxBitrate] = useState(user?.maxBitrate ?? null);
  const [remoteAllowed, setRemoteAllowed] = useState(
    user?.remoteAllowed ?? true,
  );
  const [remoteBitrate, setRemoteBitrate] = useState(
    user?.remoteBitrate ?? null,
  );
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const pinWrong = pin !== '' && !/^\d{4,8}$/.test(pin);
  const colors = COLORS.includes(color) ? COLORS : [color, ...COLORS];
  const windowWrong =
    !isAdmin && ((from === '') !== (to === '') || (from !== '' && from === to));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const body = {
      name,
      color,
      isAdmin,
      ...(!isAdmin && {
        canDownload,
        canWatchTogether,
        canEditPlaylists,
        ...(liveTv !== undefined && { canLiveTv: liveTv }),
        hideUnrated,
        maxBitrate,
        remoteAllowed,
        remoteBitrate,
        blockedTags: blocked
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
        dailyMinutes: minutes ? Number(minutes) : null,
        watchWindow:
          from && to ? { from: toMinutes(from), to: toMinutes(to) } : null,
      }),
      maxAge: isAdmin ? null : maxAge,
      libraryIds: isAdmin ? null : libraryIds,
      ...(password
        ? { password }
        : dropPassword && !isAdmin && { password: null }),
      ...(pin ? { pin } : dropPin && { pin: null }),
    };
    try {
      if (user) await api.patch(`/admin/users/${user.id}`, body);
      else await api.post('/admin/users', body);
      toast(user ? 'Gespeichert.' : `Konto für ${name} angelegt.`);
      onChanged();
      onClose();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="verwaltung-formular"
      onSubmit={(event) => {
        void save(event);
      }}
    >
      <Field label="Name">
        <input
          value={name}
          required
          maxLength={40}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>

      <div className="verwaltung-feldgruppe">
        <strong>Farbe</strong>
        <div className="verwaltung-farben" role="radiogroup" aria-label="Farbe">
          {colors.map((entry, index) => (
            <button
              key={entry}
              type="button"
              role="radio"
              aria-checked={entry === color}
              aria-label={`Farbe ${String(index + 1)}`}
              style={{ background: entry }}
              onClick={() => {
                setColor(entry);
              }}
            />
          ))}
        </div>
      </div>

      <Field
        label={user?.hasPassword ? 'Neues Passwort' : 'Passwort'}
        hint={
          user?.hasPassword
            ? 'Leer lassen, um es zu behalten. Ein neues meldet andere Geräte ab.'
            : isAdmin
              ? 'Mindestens 8 Zeichen. Verwalterkonten brauchen ein Passwort.'
              : 'Ohne Passwort kann sich jeder im Netz in dieses Konto einloggen.'
        }
      >
        <input
          type="password"
          value={password}
          required={isAdmin && !user?.hasPassword}
          minLength={8}
          maxLength={200}
          autoComplete="new-password"
          disabled={dropPassword && !isAdmin}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </Field>
      {user?.hasPassword && !isAdmin && (
        <Switch
          label="Passwort entfernen"
          checked={dropPassword}
          onChange={(value) => {
            setDropPassword(value);
            setPassword('');
          }}
        />
      )}

      <Field
        label={user?.hasPin ? 'Neue PIN' : 'PIN'}
        hint="4 bis 8 Ziffern, zum schnellen Wechseln am Fernseher."
        error={pinWrong ? 'Die PIN braucht 4 bis 8 Ziffern.' : undefined}
      >
        <input
          type="password"
          inputMode="numeric"
          value={pin}
          maxLength={8}
          autoComplete="off"
          disabled={dropPin}
          onChange={(event) => {
            setPin(event.target.value);
          }}
        />
      </Field>
      {user?.hasPin && (
        <Switch
          label="PIN entfernen"
          checked={dropPin}
          onChange={(value) => {
            setDropPin(value);
            setPin('');
          }}
        />
      )}

      <Switch
        label="Darf den Server verwalten"
        hint="Bibliotheken, Konten und Dienste ändern. Sieht immer alles."
        checked={isAdmin}
        onChange={setAdmin}
      />

      {!isAdmin && (
        <>
          <Switch
            label="Darf herunterladen"
            hint="Filme, Folgen und Videos als Datei speichern."
            checked={canDownload}
            onChange={setCanDownload}
          />
          <Switch
            label="Darf gemeinsam schauen"
            hint="Säle eröffnen und betreten."
            checked={canWatchTogether}
            onChange={setWatchTogether}
          />
          <Switch
            label="Darf Wiedergabelisten ändern"
            hint="Eigene Listen anlegen, umsortieren und löschen."
            checked={canEditPlaylists}
            onChange={setEditPlaylists}
          />
          <Switch
            label="Darf Live-TV schauen"
            hint="Sender ansehen und aufnehmen. Mit Altersgrenze oder Sperren ist es anfangs aus."
            checked={
              liveTv ??
              (user && restricted === wasRestricted
                ? user.canLiveTv
                : !restricted)
            }
            onChange={setLiveTv}
          />
          <div className="verwaltung-feldgruppe">
            <strong>Altersgrenze</strong>
            <div
              className="verwaltung-alter"
              role="radiogroup"
              aria-label="Altersgrenze"
            >
              {[...FSK_STEPS, null].map((step) => (
                <button
                  key={String(step)}
                  type="button"
                  role="radio"
                  aria-checked={maxAge === step}
                  aria-label={
                    step === null ? 'Keine Grenze' : `FSK ${String(step)}`
                  }
                  onClick={() => {
                    setMaxAge(step);
                  }}
                >
                  {step === null ? (
                    'keine'
                  ) : (
                    <Certificate label={`FSK ${String(step)}`} />
                  )}
                </button>
              ))}
            </div>
          </div>
          <Switch
            label="Titel ohne Altersfreigabe verbergen"
            hint={
              maxAge === null
                ? 'Was keine Freigabe trägt, bleibt unsichtbar.'
                : 'Mit Altersgrenze sind sie immer verborgen.'
            }
            checked={maxAge !== null || hideUnrated}
            onChange={setHideUnrated}
          />
          <Field
            label="Gesperrte Genres und Schlagworte"
            hint="Mit Komma getrennt, etwa: Horror, Krieg."
          >
            <input
              value={blocked}
              autoComplete="off"
              onChange={(event) => {
                setBlocked(event.target.value);
              }}
            />
          </Field>
          <Field
            label="Höchste Übertragungsrate"
            hint="Größere Filme werden für dieses Konto verkleinert, auch in Jellyfin-Apps."
          >
            <Rate value={maxBitrate} onChange={setMaxBitrate} />
          </Field>
          <Switch
            label="Darf von unterwegs zugreifen"
            hint="Außerhalb des Heimnetzes anmelden und schauen."
            checked={remoteAllowed}
            onChange={setRemoteAllowed}
          />
          {remoteAllowed && (
            <Field
              label="Höchste Übertragungsrate unterwegs"
              hint="Gilt zusätzlich außerhalb des Heimnetzes; die kleinere Grenze zählt."
            >
              <Rate value={remoteBitrate} onChange={setRemoteBitrate} />
            </Field>
          )}
          <Field
            label="Minuten am Tag"
            hint="Leer heißt ohne Grenze. Gezählt wird nach der Uhr des Servers."
          >
            <input
              type="number"
              min={1}
              max={1440}
              value={minutes}
              onChange={(event) => {
                setMinutes(event.target.value);
              }}
            />
          </Field>
          <Field label="Fernsehzeit von" hint="Leer heißt rund um die Uhr.">
            <input
              type="time"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
              }}
            />
          </Field>
          <Field
            label="Fernsehzeit bis"
            error={
              windowWrong
                ? 'Anfang und Ende angeben, und verschiedene.'
                : undefined
            }
          >
            <input
              type="time"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
              }}
            />
          </Field>
          {libraries.length > 0 && (
            <div className="verwaltung-feldgruppe">
              <strong>Sichtbare Bibliotheken</strong>
              {libraries.some((library) => library.kind === 'photos') && (
                <p className="verwaltung-leise">
                  Mit Altersgrenze zeigt ein Konto Fotos nur aus einzeln
                  gewählten Fotobibliotheken, nicht über „Alle“.
                </p>
              )}
              <Switch
                label="Alle, auch künftige"
                checked={libraryIds === null}
                onChange={(all) => {
                  setLibraryIds(all ? null : libraries.map((l) => l.id));
                }}
              />
              {libraryIds !== null &&
                libraries.map((library) => (
                  <Switch
                    key={library.id}
                    label={library.name}
                    checked={libraryIds.includes(library.id)}
                    onChange={(on) => {
                      setLibraryIds(
                        on
                          ? [...libraryIds, library.id]
                          : libraryIds.filter((id) => id !== library.id),
                      );
                    }}
                  />
                ))}
            </div>
          )}
        </>
      )}

      {user?.totpEnabled && user.id !== me.id && (
        <div className="verwaltung-feldgruppe">
          <strong>Zwei-Faktor-Anmeldung</strong>
          <p className="verwaltung-leise">
            Zurücksetzen, wenn Handy und Wiederherstellungscodes weg sind. Das
            meldet alle Geräte des Kontos ab.
          </p>
          <Button
            kind="danger"
            onClick={() => {
              void api.delete(`/admin/users/${user.id}/totp`).then(() => {
                toast('Zwei-Faktor-Anmeldung zurückgesetzt.');
                onChanged();
                onClose();
              }, toastError);
            }}
          >
            Zurücksetzen
          </Button>
        </div>
      )}

      <div className="dialog-knoepfe">
        {user && user.id !== me.id && (
          <Button
            kind="danger"
            icon="trash"
            className="verwaltung-links"
            onClick={() => {
              setRemoving(true);
            }}
          >
            Löschen
          </Button>
        )}
        <Button onClick={onClose}>Abbrechen</Button>
        <Button
          kind="primary"
          type="submit"
          disabled={busy || !name.trim() || pinWrong || windowWrong}
        >
          {user ? 'Speichern' : 'Anlegen'}
        </Button>
      </div>

      {user && (
        <Bestaetigen
          open={removing}
          title={`Konto „${user.name}“ löschen?`}
          action="Konto löschen"
          onClose={() => {
            setRemoving(false);
          }}
          onConfirm={async () => {
            await api.delete(`/admin/users/${user.id}`);
            toast('Konto gelöscht.');
            onChanged();
            onClose();
          }}
        >
          Sehstand, Merkliste, Bewertungen und Tagebuch dieses Kontos gehen
          verloren.
        </Bestaetigen>
      )}
    </form>
  );
}
