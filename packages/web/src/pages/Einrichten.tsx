import type { ApiUser } from '@sonovavi/core/browser';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { useEffect, useState, type SubmitEvent } from 'react';
import { api } from '../lib/api.js';
import { useAppState } from '../lib/session.js';
import { navigate } from '../lib/router.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/controls.js';
import { Logo } from '../ui/Logo.js';
import { LOGO_BARS } from '../ui/logo-form.js';
import { Ordnerwahl, type NewLibrary } from './einstellungen/Ordnerwahl.js';
import { useReloadSession } from './einstellungen/sitzung.js';
import './einrichten.css';

const STEPS = ['konto', 'mediathek', 'angaben'] as const;

interface Keys {
  tmdb: string;
  omdb: string;
  mdblist: string;
  fanart: string;
}

const slide: Variants = {
  enter: (direction: number) => ({
    x: `${String(direction * 60)}%`,
    scaleX: 0.72,
    opacity: 0,
  }),
  show: { x: 0, scaleX: 1, opacity: 1 },
  leave: (direction: number) => ({
    x: `${String(direction * -40)}%`,
    scaleX: 0.86,
    opacity: 0,
  }),
};

export default function Einrichten() {
  const { data: state } = useAppState();
  const reload = useReloadSession();
  const [[step, direction], setStep] = useState<[number, number]>([0, 1]);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [libraries, setLibraries] = useState<NewLibrary[]>([]);
  const [providerKeys, setProviderKeys] = useState<Keys>({
    tmdb: '',
    omdb: '',
    mdblist: '',
    fanart: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = `Einrichtung · ${state?.appName ?? 'Sonovavi'}`;
  }, [state?.appName]);

  const go = (by: number) => {
    setError('');
    setStep(([current]) => [current + by, by]);
  };

  const finish = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post<ApiUser>('/setup', {
        name: name.trim(),
        password,
        libraries,
        keys: Object.fromEntries(
          Object.entries(providerKeys).filter(([, value]) => value.trim()),
        ),
      });
      navigate('/', { replace: true, instant: true });
      await reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '');
      setBusy(false);
    }
  };

  const current = STEPS[step];
  return (
    <main className="einrichten">
      <div className="einrichten-licht" aria-hidden="true">
        {[...LOGO_BARS, ...LOGO_BARS].map((bar, i) => (
          <span
            key={`${bar.color}-${String(i)}`}
            style={{ '--farbe': bar.color, '--i': i }}
          />
        ))}
      </div>

      <header className="einrichten-kopf">
        <Logo size={56} />
        <span className="breitwand entzerrt">{state?.appName}</span>
      </header>

      <div
        className="einrichten-fortschritt"
        role="progressbar"
        aria-label="Einrichtung"
        aria-valuemin={1}
        aria-valuemax={STEPS.length}
        aria-valuenow={step + 1}
      >
        <span
          style={{
            transform: `scaleX(${String((step + 1) / STEPS.length)})`,
          }}
        />
      </div>

      <div className="einrichten-buehne">
        <AnimatePresence mode="popLayout" initial={false} custom={direction}>
          <motion.section
            key={current}
            custom={direction}
            variants={slide}
            initial="enter"
            animate="show"
            exit="leave"
            transition={{ type: 'spring', stiffness: 220, damping: 30 }}
          >
            {current === 'konto' && (
              <Account
                name={name}
                password={password}
                onName={setName}
                onPassword={setPassword}
                onNext={() => {
                  go(1);
                }}
              />
            )}
            {current === 'mediathek' && (
              <>
                <h1 className="breitwand">Wo liegen deine Filme?</h1>
                <p>
                  Wähle die Ordner mit Filmen, Serien oder eigenen Videos. Du
                  kannst auch später noch welche hinzufügen.
                </p>
                <Ordnerwahl libraries={libraries} onChange={setLibraries} />
                <div className="einrichten-knoepfe">
                  <Button
                    kind="plain"
                    icon="back"
                    onClick={() => {
                      go(-1);
                    }}
                  >
                    Zurück
                  </Button>
                  <Button
                    kind={libraries.length ? 'primary' : 'quiet'}
                    onClick={() => {
                      go(1);
                    }}
                  >
                    {libraries.length ? 'Weiter' : 'Später hinzufügen'}
                  </Button>
                </div>
              </>
            )}
            {current === 'angaben' && (
              <Details
                values={providerKeys}
                onChange={setProviderKeys}
                busy={busy}
                error={error}
                onBack={() => {
                  go(-1);
                }}
                onFinish={() => {
                  void finish();
                }}
              />
            )}
          </motion.section>
        </AnimatePresence>
      </div>
    </main>
  );
}

function Account({
  name,
  password,
  onName,
  onPassword,
  onNext,
}: {
  name: string;
  password: string;
  onName: (value: string) => void;
  onPassword: (value: string) => void;
  onNext: () => void;
}) {
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() && password.length >= 8) onNext();
  };
  return (
    <form onSubmit={submit}>
      <h1 className="breitwand">Licht aus, Film ab</h1>
      <p>
        Zuerst dein Konto. Es verwaltet den Server und kann später weitere
        Konten anlegen.
      </p>
      <Field label="Dein Name">
        <input
          value={name}
          required
          maxLength={40}
          autoFocus
          autoComplete="username"
          onChange={(event) => {
            onName(event.target.value);
          }}
        />
      </Field>
      <Field
        label="Passwort"
        hint="Mindestens 8 Zeichen. Dieses Konto verwaltet den Server."
      >
        <input
          type="password"
          value={password}
          required
          minLength={8}
          maxLength={200}
          autoComplete="new-password"
          onChange={(event) => {
            onPassword(event.target.value);
          }}
        />
      </Field>
      <div className="einrichten-knoepfe" data-nur-weiter="">
        <Button
          type="submit"
          kind="primary"
          disabled={!name.trim() || password.length < 8}
        >
          Weiter
        </Button>
      </div>
    </form>
  );
}

function Details({
  values,
  onChange,
  busy,
  error,
  onBack,
  onFinish,
}: {
  values: Keys;
  onChange: (values: Keys) => void;
  busy: boolean;
  error: string;
  onBack: () => void;
  onFinish: () => void;
}) {
  const field = (
    id: keyof Keys,
    label: string,
    url: string,
    linkText: string,
  ) => (
    <Field
      label={label}
      hint={
        <a href={url} target="_blank" rel="noreferrer">
          {linkText}
        </a>
      }
    >
      <input
        value={values[id]}
        maxLength={500}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => {
          onChange({ ...values, [id]: event.target.value });
        }}
      />
    </Field>
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onFinish();
      }}
    >
      <h1 className="breitwand">Plakate und Angaben</h1>
      <p>
        Beschreibungen und Bilder kommen von TVmaze, Wikidata, AniList und
        Wikipedia, ganz ohne Anmeldung. Mit einem kostenlosen Schlüssel von TMDB
        findet der Server mehr Filme, auch auf Deutsch.
      </p>
      {field(
        'tmdb',
        'TMDB-Schlüssel (freiwillig)',
        'https://www.themoviedb.org/settings/api',
        'Schlüssel bei TMDB holen',
      )}
      <details>
        <summary>Weitere Dienste</summary>
        <div>
          {field(
            'omdb',
            'OMDb-Schlüssel',
            'https://www.omdbapi.com/apikey.aspx',
            'Liefert Kritikerwertungen. Schlüssel bei OMDb holen',
          )}
          {field(
            'mdblist',
            'MDBList-Schlüssel',
            'https://mdblist.com/preferences/',
            'Liefert Wertungen von Kritik und Publikum. Schlüssel bei MDBList holen',
          )}
          {field(
            'fanart',
            'fanart.tv-Schlüssel',
            'https://fanart.tv/get-an-api-key/',
            'Liefert Titelschriftzüge. Schlüssel bei fanart.tv holen',
          )}
        </div>
      </details>
      {error && (
        <p className="einrichten-fehler" role="alert">
          {error}
        </p>
      )}
      <div className="einrichten-knoepfe">
        <Button kind="plain" icon="back" onClick={onBack}>
          Zurück
        </Button>
        <Button type="submit" kind="primary" disabled={busy}>
          {busy ? 'Wird eingerichtet …' : 'Einrichtung abschließen'}
        </Button>
      </div>
    </form>
  );
}
