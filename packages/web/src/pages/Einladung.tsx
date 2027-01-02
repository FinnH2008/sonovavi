import { useState, type SubmitEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { useAppState } from '../lib/session.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/controls.js';
import { Logo } from '../ui/Logo.js';
import { useReloadSession } from './einstellungen/sitzung.js';
import './anmelden.css';

/** Einlösen einer Einladung. Das Token steht hinter dem `#` und bleibt so im Browser. */
export default function Einladung() {
  const { data: state } = useAppState();
  const reload = useReloadSession();
  const [token] = useState(() => window.location.hash.slice(1));
  const check = useQuery({
    queryKey: ['einladung', token],
    queryFn: () => api.post('/invite/check', { token }),
    retry: false,
  });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const leave = () => {
    navigate('/', { replace: true, instant: true });
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (password !== repeat) {
      setError('Die beiden Passwörter sind verschieden.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/invite/accept', { token, name, password });
      leave();
      await reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '');
      setBusy(false);
    }
  };

  return (
    <main className="anmelden">
      <div className="anmelden-marke">
        <Logo size={34} />
        <span className="breitwand">{state?.appName}</span>
      </div>
      <h1 className="breitwand entzerrt">Willkommen</h1>
      <div className="anmelden-unten">
        {check.error ? (
          <div className="anmelden-fehler" role="alert">
            <p>{check.error.message}</p>
            <Button onClick={leave}>Zur Anmeldung</Button>
          </div>
        ) : (
          check.isSuccess && (
            <form
              className="anmelden-form"
              onSubmit={(event) => {
                void submit(event);
              }}
            >
              <Field label="Dein Name">
                <input
                  value={name}
                  required
                  autoFocus
                  maxLength={40}
                  autoComplete="username"
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              </Field>
              <Field label="Passwort" hint="Mindestens 8 Zeichen.">
                <input
                  type="password"
                  value={password}
                  required
                  minLength={8}
                  maxLength={200}
                  autoComplete="new-password"
                  onChange={(event) => {
                    setPassword(event.target.value);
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
              <div className="anmelden-knoepfe">
                <Button type="submit" kind="primary" disabled={busy}>
                  Konto anlegen
                </Button>
              </div>
            </form>
          )
        )}
      </div>
    </main>
  );
}
