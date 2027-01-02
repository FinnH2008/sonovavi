import type { ApiProfile } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { clearOffline, syncProgress } from '../../lib/offline.js';
import { api, ApiError } from '../../lib/api.js';
import { navigate } from '../../lib/router.js';
import { useUser } from '../../lib/session.js';
import { Button } from '../../ui/Button.js';
import { Dialog, Field } from '../../ui/controls.js';
import { Icon } from '../../ui/Icon.js';
import { toast, toastError } from '../../ui/toast.js';
import { Profilbild } from './Profilbild.js';
import { ZweiFaktor } from './ZweiFaktor.js';
import { CodeField } from '../../ui/CodeField.js';
import { useReloadSession, useSaveMe } from './sitzung.js';

const COLORS = [
  { value: '#d9a566', label: 'Bernstein' },
  { value: '#ff6a3d', label: 'Glut' },
  { value: '#d94b5c', label: 'Samtrot' },
  { value: '#e58fb0', label: 'Morgenrosa' },
  { value: '#a98be0', label: 'Dämmerung' },
  { value: '#6c8ee8', label: 'Nachtblau' },
  { value: '#45a9c9', label: 'Lagune' },
  { value: '#6fbf8b', label: 'Waldgrün' },
  { value: '#c2c46a', label: 'Olive' },
  { value: '#e8e0d2', label: 'Silberleinwand' },
];

type Open = 'passwort' | 'pin' | 'wechseln' | null;

export function Profil() {
  const user = useUser();
  const reload = useReloadSession();
  const [open, setOpen] = useState<Open>(null);
  const close = () => {
    setOpen(null);
  };

  const logout = async () => {
    try {
      // Erst nachmelden, dann räumen: Nach dem Abmelden ginge beides nicht.
      await syncProgress(user.id);
      await clearOffline();
      await api.post('/auth/logout');
      navigate('/', { replace: true, instant: true });
      await reload();
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <>
      <section className="einstellungen-ich">
        <Profilbild name={user.name} color={user.color} />
        <div>
          <h2>{user.name}</h2>
          <p>{user.isAdmin ? 'Verwaltet den Server' : 'Konto'}</p>
        </div>
      </section>

      <section>
        <h2>Deine Farbe</h2>
        <ColorChoice value={user.color} />
      </section>

      <section>
        <h2>Schutz</h2>
        <div className="einstellungen-zeile">
          <p>
            <strong>Passwort</strong>
            <small>
              {user.hasPassword
                ? 'Wird beim Anmelden gefragt.'
                : 'Keines. Jeder im Netz kann sich als du anmelden.'}
            </small>
          </p>
          <Button
            onClick={() => {
              setOpen('passwort');
            }}
          >
            {user.hasPassword ? 'Ändern' : 'Festlegen'}
          </Button>
        </div>
        <div className="einstellungen-zeile">
          <p>
            <strong>PIN</strong>
            <small>
              {user.hasPin
                ? 'Wird beim Wechsel auf dein Profil gefragt.'
                : 'Vier bis acht Ziffern für den schnellen Profilwechsel.'}
            </small>
          </p>
          <Button
            onClick={() => {
              setOpen('pin');
            }}
          >
            {user.hasPin ? 'Ändern' : 'Festlegen'}
          </Button>
        </div>
        <ZweiFaktor />
      </section>

      <section>
        <h2>Wer sieht, was du schaust</h2>
        <p className="einstellungen-leise">
          Wer den Server verwaltet, sieht den Wiedergabeverlauf aller Konten:
          was, wann, wie lange und auf welchem Gerät. Deine Notizen im
          Filmtagebuch siehst nur du. Was du aus dem Tagebuch löschst,
          verschwindet auch aus dem Verlauf.
        </p>
      </section>

      <section className="einstellungen-knoepfe">
        <Button
          icon="people"
          onClick={() => {
            setOpen('wechseln');
          }}
        >
          Profil wechseln
        </Button>
        <Button
          icon="logout"
          kind="plain"
          onClick={() => {
            void logout();
          }}
        >
          Abmelden
        </Button>
      </section>

      <Dialog open={open === 'passwort'} onClose={close} title="Passwort">
        <PasswordForm onDone={close} />
      </Dialog>
      <Dialog open={open === 'pin'} onClose={close} title="PIN">
        <PinForm onDone={close} />
      </Dialog>
      <Dialog
        open={open === 'wechseln'}
        onClose={close}
        title="Profil wechseln"
      >
        <SwitchProfile onDone={close} />
      </Dialog>
    </>
  );
}

function ColorChoice({ value }: { value: string }) {
  const save = useSaveMe();
  const [own, setOwn] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const current = (own ?? value).toLowerCase();
  const preset = COLORS.some((color) => color.value === current);
  return (
    <div
      className="farbwahl"
      role="radiogroup"
      aria-label="Farbe"
      data-reihe=""
    >
      {COLORS.map((color) => (
        <button
          key={color.value}
          type="button"
          role="radio"
          aria-checked={color.value === current}
          aria-label={color.label}
          title={color.label}
          style={{ background: color.value }}
          onClick={() => {
            clearTimeout(timer.current);
            setOwn(undefined);
            save.mutate({ color: color.value });
          }}
        />
      ))}
      <label
        className="farbwahl-eigene"
        data-gewaehlt={preset ? undefined : ''}
        style={preset ? undefined : { background: current }}
        title="Eigene Farbe"
      >
        <input
          type="color"
          value={current}
          aria-label="Eigene Farbe"
          onChange={(event) => {
            // Der Farbwähler meldet jede Mausbewegung.
            const color = event.target.value;
            setOwn(color);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              save.mutate({ color });
            }, 400);
          }}
        />
        {preset && <Icon name="plus" size={20} />}
      </label>
    </div>
  );
}

/** Speichert Passwort oder PIN und lädt danach das Konto neu. */
function useSecret(onDone: () => void) {
  const reload = useReloadSession();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (body: object, message: string) => {
    setBusy(true);
    setError('');
    try {
      await api.patch('/me', body);
      await reload();
      toast(message);
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '');
      setBusy(false);
    }
  };
  return { error, setError, busy, save };
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const user = useUser();
  const { error, setError, busy, save } = useSecret(onDone);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (next !== repeat) {
      setError('Die beiden neuen Passwörter sind verschieden.');
      return;
    }
    void save(
      { currentPassword: current, password: next },
      'Passwort gespeichert.',
    );
  };
  return (
    <form className="einstellungen-form" onSubmit={submit}>
      <p>Andere Geräte werden dabei abgemeldet.</p>
      {user.hasPassword && (
        <Field label="Bisheriges Passwort">
          <input
            type="password"
            value={current}
            autoComplete="current-password"
            data-zuerst=""
            onChange={(event) => {
              setCurrent(event.target.value);
            }}
          />
        </Field>
      )}
      <Field label="Neues Passwort" hint="Mindestens 8 Zeichen.">
        <input
          type="password"
          value={next}
          required
          minLength={8}
          maxLength={200}
          autoComplete="new-password"
          onChange={(event) => {
            setNext(event.target.value);
          }}
        />
      </Field>
      <Field label="Noch einmal" error={error || undefined}>
        <input
          type="password"
          value={repeat}
          required
          maxLength={200}
          autoComplete="new-password"
          onChange={(event) => {
            setRepeat(event.target.value);
          }}
        />
      </Field>
      <div className="dialog-knoepfe">
        {user.hasPassword && !user.isAdmin && (
          <Button
            kind="danger"
            disabled={busy}
            onClick={() => {
              void save(
                { currentPassword: current, password: null },
                'Passwort entfernt.',
              );
            }}
          >
            Passwort entfernen
          </Button>
        )}
        <Button type="submit" kind="primary" disabled={busy}>
          Passwort speichern
        </Button>
      </div>
    </form>
  );
}

const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 8);

function PinForm({ onDone }: { onDone: () => void }) {
  const user = useUser();
  const { error, busy, save } = useSecret(onDone);
  const [pin, setPin] = useState('');
  const [current, setCurrent] = useState('');
  const proof = user.hasPassword ? { currentPassword: current } : {};
  return (
    <form
      className="einstellungen-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save({ ...proof, pin }, 'PIN gespeichert.');
      }}
    >
      {user.hasPassword && (
        <Field label="Dein Passwort">
          <input
            type="password"
            value={current}
            required
            autoComplete="current-password"
            onChange={(event) => {
              setCurrent(event.target.value);
            }}
          />
        </Field>
      )}
      <Field
        label="Neue PIN"
        hint="Vier bis acht Ziffern."
        error={error || undefined}
      >
        <input
          type="password"
          inputMode="numeric"
          value={pin}
          autoComplete="off"
          data-zuerst=""
          onChange={(event) => {
            setPin(digitsOnly(event.target.value));
          }}
        />
      </Field>
      <div className="dialog-knoepfe">
        {user.hasPin && (
          <Button
            kind="danger"
            disabled={busy}
            onClick={() => {
              void save({ ...proof, pin: null }, 'PIN entfernt.');
            }}
          >
            PIN entfernen
          </Button>
        )}
        <Button type="submit" kind="primary" disabled={busy || pin.length < 4}>
          PIN speichern
        </Button>
      </div>
    </form>
  );
}

function SwitchProfile({ onDone }: { onDone: () => void }) {
  const user = useUser();
  const reload = useReloadSession();
  const profiles = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<ApiProfile[]>('/auth/profiles'),
  });
  const [target, setTarget] = useState<ApiProfile>();
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState('');
  const others = profiles.data?.filter((profile) => profile.id !== user.id);

  const change = async (profile: ApiProfile, value?: string) => {
    setError('');
    try {
      await api.post('/auth/switch', {
        userId: profile.id,
        ...(value !== undefined &&
          (profile.hasPin ? { pin: value } : { password: value })),
        ...(needsCode && { code }),
      });
      onDone();
      navigate('/', { replace: true, instant: true });
      await reload();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'totp_required') {
        setTarget(profile);
        setNeedsCode(true);
      } else if (value === undefined && !needsCode) toastError(failure);
      else setError(failure instanceof Error ? failure.message : '');
    }
  };

  if (profiles.error) return <p role="alert">{profiles.error.message}</p>;
  if (target)
    return (
      <form
        className="einstellungen-form"
        onSubmit={(event) => {
          event.preventDefault();
          // Konten ohne PIN und Passwort schicken nur den Code.
          void change(
            target,
            target.hasPin || target.hasPassword ? secret : undefined,
          );
        }}
      >
        <Field
          label={`${target.hasPin ? 'PIN' : 'Passwort'} von ${target.name}`}
          error={needsCode ? undefined : error || undefined}
        >
          <input
            type="password"
            value={secret}
            autoFocus
            required
            inputMode={target.hasPin ? 'numeric' : 'text'}
            autoComplete="off"
            onChange={(event) => {
              setSecret(
                target.hasPin
                  ? digitsOnly(event.target.value)
                  : event.target.value,
              );
            }}
          />
        </Field>
        {needsCode && (
          <CodeField
            value={code}
            onChange={setCode}
            error={error || undefined}
          />
        )}
        <div className="dialog-knoepfe">
          <Button
            kind="plain"
            onClick={() => {
              setTarget(undefined);
              setCode('');
              setNeedsCode(false);
              setSecret('');
              setError('');
            }}
          >
            Zurück
          </Button>
          <Button type="submit" kind="primary">
            Wechseln
          </Button>
        </div>
      </form>
    );
  if (others?.length === 0)
    return (
      <p className="einstellungen-leise">
        Es gibt kein weiteres sichtbares Konto.
        {user.isAdmin && ' Neue Konten legst du in der Verwaltung an.'}
      </p>
    );
  return (
    <ul className="wechsel-liste">
      {others?.map((profile) => (
        <li key={profile.id}>
          <button
            type="button"
            onClick={() => {
              if (profile.hasPin || profile.hasPassword) setTarget(profile);
              else void change(profile);
            }}
          >
            <Profilbild name={profile.name} color={profile.color} />
            <span>{profile.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
