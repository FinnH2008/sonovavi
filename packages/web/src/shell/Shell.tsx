import { motion } from 'motion/react';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { lastCard } from '../lib/morph.js';
import { Link, useLocation } from '../lib/router.js';
import { useNotices } from '../lib/queries.js';
import { useAppState, useUser } from '../lib/session.js';
import { Stage } from '../stage/Stage.js';
import { Icon, type IconName } from '../ui/Icon.js';
import { Logo } from '../ui/Logo.js';
import './shell.css';

interface Tab {
  to: string;
  label: string;
  icon: IconName;
  /** Auf schmalen Bildschirmen nicht in der Leiste. */
  wideOnly?: boolean;
}

export function Shell({ children }: { children: ReactNode }) {
  const { path, back } = useLocation();
  const { data: state } = useAppState();
  const user = useUser();
  const unread = useNotices().data?.unread ?? 0;
  const [scrolled, setScrolled] = useState(false);
  const main = useRef<HTMLElement>(null);

  const kinds = new Set(state?.libraries.map((library) => library.kind));
  const tabs: Tab[] = [
    { to: '/', label: 'Start', icon: 'home' },
    ...(kinds.has('movies') || kinds.size === 0
      ? [{ to: '/filme', label: 'Filme', icon: 'film' } as const]
      : []),
    ...(kinds.has('shows')
      ? [{ to: '/serien', label: 'Serien', icon: 'tv' } as const]
      : []),
    ...(kinds.has('videos')
      ? [
          {
            to: '/videos',
            label: 'Videos',
            icon: 'play',
            wideOnly: true,
          } as const,
        ]
      : []),
    ...(kinds.has('photos')
      ? [{ to: '/fotos', label: 'Fotos', icon: 'photo' } as const]
      : []),
    ...(state?.liveTv
      ? [{ to: '/livetv', label: 'Live-TV', icon: 'cast' } as const]
      : []),
    { to: '/archiv', label: 'Archiv', icon: 'strips' },
    { to: '/abend', label: 'Abend', icon: 'moon' },
  ];
  const active = tabs.find((tab) =>
    tab.to === '/' ? path === '/' : path.startsWith(tab.to),
  )?.to;

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 60);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Nach dem Zurückgehen steht der Fokus wieder auf der Karte von vorhin.
  useEffect(() => {
    const key = back ? lastCard() : undefined;
    const card = key
      ? document.querySelector<HTMLElement>(
          `[data-schluessel="${CSS.escape(key)}"]`,
        )
      : null;
    if (card) card.focus({ preventScroll: true });
    else main.current?.focus({ preventScroll: true });
  }, [path, back]);

  return (
    <>
      <Stage />
      <a className="sprung" href="#inhalt">
        Zum Inhalt
      </a>
      <header className="kopf" data-gerollt={scrolled ? '' : undefined}>
        <Link to="/" className="kopf-marke" aria-label="Zur Startseite">
          <Logo size={34} />
          <span className="breitwand">{state?.appName}</span>
        </Link>
        <nav className="kopf-wege" aria-label="Hauptbereiche" data-reihe="">
          {tabs.map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              data-nur-breit={tab.wideOnly ? '' : undefined}
              aria-current={active === tab.to ? 'page' : undefined}
            >
              {active === tab.to && (
                <motion.span
                  className="kopf-marker"
                  layoutId="kopf-marker"
                  transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                />
              )}
              <Icon name={tab.icon} size={22} />
              <span>{tab.label}</span>
            </Link>
          ))}
        </nav>
        <div className="kopf-rechts">
          <Link
            to="/suche"
            className="kopf-knopf"
            aria-label="Suchen"
            aria-current={path === '/suche' ? 'page' : undefined}
          >
            <Icon name="search" size={22} />
          </Link>
          <Link
            to="/neues"
            className="kopf-knopf"
            aria-label={
              unread
                ? `Neue Folgen: ${String(unread)} ungelesen`
                : 'Neue Folgen'
            }
            aria-current={path === '/neues' ? 'page' : undefined}
          >
            <Icon name="bell" size={22} />
            {unread > 0 && <span className="kopf-neu" aria-hidden="true" />}
          </Link>
          <Link
            to="/einstellungen"
            className="kopf-ich"
            aria-label={`${user.name}: Einstellungen`}
            style={{ background: user.color }}
          >
            {user.name.slice(0, 1).toUpperCase()}
          </Link>
        </div>
      </header>
      <main id="inhalt" ref={main} tabIndex={-1}>
        <Suspense fallback={<div className="seite-laedt" />}>
          {children}
        </Suspense>
      </main>
    </>
  );
}

/** Seitenrahmen mit großer Überschrift, gemeinsam für alle Unterseiten. */
export function Page({
  title,
  lead,
  actions,
  children,
}: {
  title?: string;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (title) document.title = `${title} · Sonovavi`;
  }, [title]);
  return (
    <div className="seite">
      {title && (
        <header className="seite-kopf">
          <div>
            <h1 className="breitwand entzerrt" key={title}>
              {title}
            </h1>
            {lead && <p>{lead}</p>}
          </div>
          {actions && <div className="seite-aktionen">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="leer">
      <Icon name={icon} size={44} />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
