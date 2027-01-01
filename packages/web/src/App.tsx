import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from 'react';
import { Intro, introDue, markIntroSeen } from './intro/Intro.js';
import { startFocusEngine } from './lib/focus.js';
import { goBack, matchPath, navigate, useLocation } from './lib/router.js';
import {
  useAppState,
  useLiveUpdates,
  usePreferences,
  queryClient,
} from './lib/session.js';
import { Empty, Shell } from './shell/Shell.js';
import { Button } from './ui/Button.js';
import { Toasts } from './ui/toast.js';
import Home from './pages/Home.js';

type PageComponent = ComponentType<Record<string, string>>;
const page = (
  load: () => Promise<{ default: ComponentType<never> }>,
): LazyExoticComponent<PageComponent> =>
  lazy(load as () => Promise<{ default: PageComponent }>);

const Player = page(() => import('./player/Player.js'));
const Welcome = lazy(() => import('./pages/Anmelden.js'));
const Setup = lazy(() => import('./pages/Einrichten.js'));

/** Teile hinter dem Doppelpunkt kommen als Eigenschaft in der Seite an. */
const ROUTES: [
  pattern: string,
  page: PageComponent | LazyExoticComponent<PageComponent>,
][] = [
  ['/', Home],
  ['/titel/:id', page(() => import('./pages/Titel.js'))],
  ['/filme', page(() => import('./pages/Filme.js'))],
  ['/serien', page(() => import('./pages/Serien.js'))],
  ['/videos', page(() => import('./pages/Videos.js'))],
  ['/sammlungen', page(() => import('./pages/Sammlungen.js'))],
  ['/reihe/:id', page(() => import('./pages/Reihe.js'))],
  ['/neues', page(() => import('./pages/Neues.js'))],
  ['/listen', page(() => import('./pages/Listen.js'))],
  ['/listen/:id', page(() => import('./pages/Liste.js'))],
  ['/archiv', page(() => import('./pages/Archiv.js'))],
  ['/abend', page(() => import('./pages/Abend.js'))],
  ['/suche', page(() => import('./pages/Suche.js'))],
  ['/karten', page(() => import('./pages/Karten.js'))],
  ['/person/:id', page(() => import('./pages/Person.js'))],
  ['/verbindung', page(() => import('./pages/Verbindung.js'))],
  ['/verbinden', page(() => import('./pages/Verbinden.js'))],
  ['/saal', page(() => import('./pages/Saal.js'))],
  ['/saal/:code', page(() => import('./pages/Saal.js'))],
  ['/einstellungen/*', page(() => import('./pages/Einstellungen.js'))],
  ['/verwaltung/titel/:id', page(() => import('./pages/TitelBearbeiten.js'))],
  ['/verwaltung/*', page(() => import('./pages/Verwaltung.js'))],
];
const ALIASES: Record<string, string> = {
  '/einstellungen': '/einstellungen/profil',
  '/verwaltung': '/verwaltung/mediathek',
};

export function App() {
  const { data: state, error, refetch } = useAppState();
  const { path } = useLocation();
  const preferences = usePreferences();
  const user = state?.user ?? null;
  useLiveUpdates(Boolean(user));

  useEffect(
    () =>
      startFocusEngine(() => {
        if (window.location.pathname !== '/') goBack();
      }),
    [],
  );
  useEffect(() => {
    document.documentElement.toggleAttribute(
      'data-ruhig',
      preferences.reduceMotion,
    );
  }, [preferences.reduceMotion]);
  useEffect(() => {
    // Die Sitzung ist abgelaufen: neu fragen, dann erscheint die Anmeldung.
    const onLogout = () => {
      if (user) void queryClient.invalidateQueries({ queryKey: ['state'] });
    };
    window.addEventListener('abgemeldet', onLogout);
    return () => {
      window.removeEventListener('abgemeldet', onLogout);
    };
  }, [user]);

  // Der Vorspann entscheidet sich einmal, sobald die Einstellungen da sind.
  const [intro, setIntro] = useState<'offen' | 'laeuft' | 'vorbei'>('offen');
  useEffect(() => {
    if (!state || intro !== 'offen') return;
    const direct = path.startsWith('/abspielen/');
    setIntro(
      !direct && introDue(preferences.introOnStart) ? 'laeuft' : 'vorbei',
    );
  }, [state, intro, preferences.introOnStart, path]);

  if (error)
    return (
      <Empty
        icon="refresh"
        title="Kein Bild"
        action={
          <Button
            kind="primary"
            onClick={() => {
              void refetch();
            }}
          >
            Noch einmal versuchen
          </Button>
        }
      >
        {error.message}
      </Empty>
    );
  if (!state || intro === 'offen') return null;

  return (
    <>
      <Suspense fallback={null}>
        {!state.setupDone ? (
          <Setup />
        ) : !user ? (
          <Welcome />
        ) : (
          <Routes key={user.id} path={path} />
        )}
      </Suspense>
      {intro === 'laeuft' && (
        <Intro
          sound={preferences.introSound}
          onDone={() => {
            markIntroSeen();
            setIntro('vorbei');
          }}
        />
      )}
      <Toasts />
    </>
  );
}

function Routes({ path }: { path: string }) {
  const target = ALIASES[path];
  useEffect(() => {
    if (target) navigate(target, { replace: true, instant: true });
  }, [target]);
  if (target) return null;

  const playing = matchPath('/abspielen/:id', path);
  if (playing) return <Player {...playing} />;

  for (const [pattern, View] of ROUTES) {
    const params = matchPath(pattern, path);
    if (params)
      return (
        <Shell>
          <View {...params} />
        </Shell>
      );
  }
  return (
    <Shell>
      <Empty
        icon="film"
        title="Hier läuft nichts"
        action={
          <Button
            kind="primary"
            onClick={() => {
              navigate('/');
            }}
          >
            Zur Startseite
          </Button>
        }
      >
        Diese Seite gibt es nicht oder nicht mehr.
      </Empty>
    </Shell>
  );
}
