import type { ApiProfile, ApiUser } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
import { api, ApiError } from '../lib/api.js';
import { useBackHandler } from '../lib/focus.js';
import { applyColors } from '../lib/light.js';
import { useAppState } from '../lib/session.js';
import { Button } from '../ui/Button.js';
import { CodeField } from '../ui/CodeField.js';
import { Field } from '../ui/controls.js';
import { Logo } from '../ui/Logo.js';
import { toastError } from '../ui/toast.js';
import { Profilbild } from './einstellungen/Profilbild.js';
import { useReloadSession } from './einstellungen/sitzung.js';
import './anmelden.css';

type Choice = ApiProfile | 'anderes';

/** Aus der Kontofarbe wird das Licht des Raums, dunkel nach hell. */
const roomLight = (color: string) => [
  `color-mix(in oklab, ${color} 24%, #08070a)`,
  `color-mix(in oklab, ${color} 52%, #141018)`,
  color,
];

/** Profile ohne Passwort, aber mit PIN, melden sich mit der PIN an. */
function secretLabel(profile: ApiProfile | undefined): string {
  if (!profile) return 'Passwort';
  return `${profile.hasPassword ? 'Passwort' : 'PIN'} für ${profile.name}`;
}

export default function Anmelden() {
  const { data: state } = useAppState();
  const reload = useReloadSession();
  const profiles = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<ApiProfile[]>('/auth/profiles'),
  });
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [lit, setLit] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsCode, setNeedsCode] = useState(false);

  const litColor =
    lit ?? (chosen && chosen !== 'anderes' ? chosen.color : undefined);
  useEffect(() => {
    applyColors(litColor ? roomLight(litColor) : []);
  }, [litColor]);
  useEffect(
    () => () => {
      applyColors([]);
    },
    [],
  );
  useEffect(() => {
    document.title = `Wer schaut? · ${state?.appName ?? 'Sonovavi'}`;
  }, [state?.appName]);

  const close = useCallback(() => {
    setChosen(null);
    setError('');
    setNeedsCode(false);
    return true;
  }, []);
  useBackHandler(close, chosen !== null);

  const login = async (
    name: string,
    password: string,
    code?: string,
    profile?: ApiProfile,
  ) => {
    setBusy(true);
    setError('');
    try {
      await api.post<ApiUser>('/auth/login', {
        name,
        password,
        ...(code && { code }),
      });
      await reload();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'totp_required') {
        // Auch ein Profil ohne Passwort braucht dann das Formular.
        if (profile) setChosen(profile);
        setNeedsCode(true);
      } else if (chosen === null && !profile) toastError(failure);
      else setError(failure instanceof Error ? failure.message : '');
      setBusy(false);
    }
  };

  const choose = (profile: ApiProfile) => {
    setError('');
    setNeedsCode(false);
    if (profile.hasPassword || profile.hasPin) setChosen(profile);
    else {
      setChosen(null);
      void login(profile.name, '', undefined, profile);
    }
  };

  return (
    <main className="anmelden">
      <div className="anmelden-marke">
        <Logo size={34} />
        <span className="breitwand">{state?.appName}</span>
      </div>
      <h1 className="breitwand entzerrt">Wer schaut?</h1>

      {profiles.error ? (
        <div className="anmelden-fehler" role="alert">
          <p>{profiles.error.message}</p>
          <Button
            icon="refresh"
            onClick={() => {
              void profiles.refetch();
            }}
          >
            Noch einmal versuchen
          </Button>
        </div>
      ) : (
        <ul
          className="anmelden-profile"
          data-reihe=""
          data-gewaehlt={chosen ? '' : undefined}
        >
          {profiles.data?.map((profile, i) => (
            <li
              key={profile.id}
              className="taucht-auf"
              style={{ '--i': i + 2 }}
            >
              <button
                type="button"
                className="anmelden-profil"
                data-zuerst={i === 0 ? '' : undefined}
                aria-pressed={chosen !== 'anderes' && chosen?.id === profile.id}
                disabled={busy}
                autoFocus={i === 0}
                onFocus={() => {
                  setLit(profile.color);
                }}
                onBlur={() => {
                  setLit(undefined);
                }}
                onPointerEnter={() => {
                  setLit(profile.color);
                }}
                onPointerLeave={() => {
                  setLit(undefined);
                }}
                onClick={() => {
                  choose(profile);
                }}
              >
                <Profilbild name={profile.name} color={profile.color} />
                <span>{profile.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="anmelden-unten">
        <AnimatePresence mode="wait">
          {chosen ? (
            <motion.div
              key={chosen === 'anderes' ? 'anderes' : chosen.id}
              initial={{ opacity: 0, y: -18, scaleX: 0.86 }}
              animate={{ opacity: 1, y: 0, scaleX: 1 }}
              exit={{ opacity: 0, y: -8, transition: { duration: 0.12 } }}
              transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            >
              <LoginForm
                profile={chosen === 'anderes' ? undefined : chosen}
                busy={busy}
                error={error}
                needsCode={needsCode}
                onCancel={close}
                onSubmit={(name, password, code) => {
                  void login(name, password, code);
                }}
              />
            </motion.div>
          ) : (
            !profiles.isPending && (
              <motion.div
                key="anderes-knopf"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
              >
                <Button
                  kind="plain"
                  onClick={() => {
                    setError('');
                    setNeedsCode(false);
                    setChosen('anderes');
                  }}
                >
                  Anderes Konto
                </Button>
              </motion.div>
            )
          )}
        </AnimatePresence>
      </div>
    </main>
  );
}

function LoginForm({
  profile,
  busy,
  error,
  needsCode,
  onSubmit,
  onCancel,
}: {
  profile: ApiProfile | undefined;
  busy: boolean;
  error: string;
  needsCode: boolean;
  onSubmit: (name: string, password: string, code: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    onSubmit(profile?.name ?? name, password, needsCode ? code : '');
  };
  return (
    <form className="anmelden-form" onSubmit={submit}>
      {!profile && (
        <Field label="Name">
          <input
            value={name}
            required
            autoFocus
            autoComplete="username"
            autoCapitalize="none"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
      )}
      <Field
        label={secretLabel(profile)}
        hint={profile ? undefined : 'Leer lassen, wenn das Konto keines hat.'}
        error={needsCode ? undefined : error || undefined}
      >
        <input
          type="password"
          inputMode={profile && !profile.hasPassword ? 'numeric' : undefined}
          value={password}
          autoFocus={Boolean(profile)}
          autoComplete="current-password"
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </Field>
      {needsCode && (
        <CodeField value={code} onChange={setCode} error={error || undefined} />
      )}
      <div className="anmelden-knoepfe">
        <Button type="submit" kind="primary" disabled={busy}>
          Anmelden
        </Button>
        <Button kind="plain" onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
