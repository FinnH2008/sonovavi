import type {
  ApiRecoveryCodes,
  ApiTotpSetup,
  ApiTotpStatus,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { api } from '../../lib/api.js';
import { useUser } from '../../lib/session.js';
import { Button } from '../../ui/Button.js';
import { CodeField } from '../../ui/CodeField.js';
import { Dialog, Field } from '../../ui/controls.js';
import { toast } from '../../ui/toast.js';

const QUERY = ['zwei-faktor'];

export function ZweiFaktor() {
  const user = useUser();
  const client = useQueryClient();
  const status = useQuery({
    queryKey: QUERY,
    queryFn: () => api.get<ApiTotpStatus>('/me/totp'),
  });
  const [open, setOpen] = useState(false);
  const enabled = status.data?.enabled ?? false;
  const close = () => {
    setOpen(false);
    void client.invalidateQueries({ queryKey: QUERY });
  };
  return (
    <>
      <div className="einstellungen-zeile">
        <p>
          <strong>Zwei-Faktor-Anmeldung</strong>
          <small>
            {enabled
              ? `An. Noch ${String(status.data?.recoveryLeft ?? 0)} Wiederherstellungscodes.`
              : user.hasPassword
                ? 'Beim Anmelden zusätzlich ein Code aus einer App.'
                : 'Dafür brauchst du zuerst ein Passwort.'}
          </small>
        </p>
        <Button
          disabled={!status.data || !user.hasPassword}
          onClick={() => {
            setOpen(true);
          }}
        >
          {enabled ? 'Verwalten' : 'Einrichten'}
        </Button>
      </div>
      <Dialog open={open} onClose={close} title="Zwei-Faktor-Anmeldung">
        {enabled ? <Manage onDone={close} /> : <Setup onDone={close} />}
      </Dialog>
    </>
  );
}

function useAction() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '');
    }
    setBusy(false);
  };
  return { error, busy, run };
}

function Form({
  onSubmit,
  children,
}: {
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="einstellungen-form"
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

function PasswordInput({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
}) {
  return (
    <Field label="Dein Passwort" error={error}>
      <input
        type="password"
        value={value}
        required
        autoComplete="current-password"
        data-zuerst=""
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </Field>
  );
}

function Codes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="einstellungen-form">
      <p>
        Schreib diese Codes auf und bewahre sie getrennt vom Handy auf. Jeder
        gilt einmal, und sie werden nur jetzt gezeigt.
      </p>
      <ul className="einstellungen-codes">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="dialog-knoepfe">
        <Button kind="primary" onClick={onDone}>
          Ich habe sie gesichert
        </Button>
      </div>
    </div>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const { error, busy, run } = useAction();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<ApiTotpSetup>();
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>();

  if (codes) return <Codes codes={codes} onDone={onDone} />;
  if (!setup)
    return (
      <Form
        onSubmit={() => {
          void run(async () => {
            setSetup(
              await api.post<ApiTotpSetup>('/me/totp/setup', { password }),
            );
          });
        }}
      >
        <p>
          Danach braucht jede neue Anmeldung einen Code aus deiner
          Authenticator-App. Jellyfin-Apps meldest du dann über „Quick Connect“
          an. Andere Geräte werden beim Einschalten abgemeldet.
        </p>
        <PasswordInput
          value={password}
          onChange={setPassword}
          error={error || undefined}
        />
        <div className="dialog-knoepfe">
          <Button type="submit" kind="primary" disabled={busy}>
            Weiter
          </Button>
        </div>
      </Form>
    );
  return (
    <Form
      onSubmit={() => {
        void run(async () => {
          const result = await api.post<ApiRecoveryCodes>('/me/totp/enable', {
            code,
          });
          setCodes(result.recoveryCodes);
        });
      }}
    >
      <p>
        Lege in deiner Authenticator-App ein Konto an: Auf diesem Gerät geht das
        über <a href={setup.uri}>diesen Link</a>, sonst tippe den Schlüssel ab.
      </p>
      <p className="einstellungen-schluessel">
        {setup.secret.match(/.{1,4}/g)?.join(' ')}
      </p>
      <CodeField value={code} onChange={setCode} error={error || undefined} />
      <div className="dialog-knoepfe">
        <Button type="submit" kind="primary" disabled={busy}>
          Einschalten
        </Button>
      </div>
    </Form>
  );
}

function Manage({ onDone }: { onDone: () => void }) {
  const { error, busy, run } = useAction();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>();
  const proof = { password, code };
  const complete = password !== '' && code !== '';

  if (codes) return <Codes codes={codes} onDone={onDone} />;
  return (
    <Form
      onSubmit={() => {
        void run(async () => {
          const result = await api.post<ApiRecoveryCodes>(
            '/me/totp/recovery',
            proof,
          );
          setCodes(result.recoveryCodes);
        });
      }}
    >
      <PasswordInput value={password} onChange={setPassword} />
      <CodeField value={code} onChange={setCode} error={error || undefined} />
      <div className="dialog-knoepfe">
        <Button
          kind="danger"
          disabled={busy || !complete}
          onClick={() => {
            void run(async () => {
              await api.post('/me/totp/disable', proof);
              toast('Zwei-Faktor-Anmeldung ist aus.');
              onDone();
            });
          }}
        >
          Ausschalten
        </Button>
        <Button type="submit" kind="primary" disabled={busy}>
          Neue Codes
        </Button>
      </div>
    </Form>
  );
}
