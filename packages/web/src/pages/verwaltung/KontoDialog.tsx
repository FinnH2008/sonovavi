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
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const pinWrong = pin !== '' && !/^\d{4,8}$/.test(pin);
  const colors = COLORS.includes(color) ? COLORS : [color, ...COLORS];

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const body = {
      name,
      color,
      isAdmin,
      ...(!isAdmin && { canDownload }),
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
          {libraries.length > 0 && (
            <div className="verwaltung-feldgruppe">
              <strong>Sichtbare Bibliotheken</strong>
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
          disabled={busy || !name.trim() || pinWrong}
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
