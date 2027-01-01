import { motion } from 'motion/react';
import { useOffline } from '../lib/offline.js';
import { useUser } from '../lib/session.js';
import { Link } from '../lib/router.js';
import { Page } from '../shell/Shell.js';
import { ButtonLink } from '../ui/Button.js';
import { Geraete } from './einstellungen/Geraete.js';
import { Info } from './einstellungen/Info.js';
import { Profil } from './einstellungen/Profil.js';
import { Startseite } from './einstellungen/Startseite.js';
import { Vorspann } from './einstellungen/Vorspann.js';
import { Wiedergabe } from './einstellungen/Wiedergabe.js';
import './einstellungen/einstellungen.css';

const AREAS = [
  { id: 'profil', label: 'Profil', View: Profil },
  { id: 'wiedergabe', label: 'Wiedergabe', View: Wiedergabe },
  { id: 'startseite', label: 'Startseite', View: Startseite },
  { id: 'vorspann', label: 'Vorspann & Kino', View: Vorspann },
  { id: 'geraete', label: 'Geräte', View: Geraete },
  { id: 'info', label: 'Info', View: Info },
] as const;

export default function Einstellungen({ rest }: { rest: string }) {
  const user = useUser();
  const offline = useOffline().library?.entries.length ?? 0;
  const area = AREAS.find((entry) => entry.id === rest) ?? AREAS[0];
  return (
    <Page
      title="Einstellungen"
      actions={
        <>
          {offline > 0 && (
            <ButtonLink to="/offline" icon="download">
              Offline
            </ButtonLink>
          )}
          <ButtonLink to="/listen" icon="list">
            Listen
          </ButtonLink>
          {user.isAdmin && (
            <ButtonLink to="/verwaltung" icon="settings">
              Verwaltung
            </ButtonLink>
          )}
        </>
      }
    >
      <div className="einstellungen">
        <nav aria-label="Bereiche" data-reihe="">
          {AREAS.map((entry) => (
            <Link
              key={entry.id}
              to={`/einstellungen/${entry.id}`}
              replace
              aria-current={entry.id === area.id ? 'page' : undefined}
              data-zuerst={entry.id === area.id ? '' : undefined}
              ref={(element) => {
                // Schmal rollt die Liste: die Wahl muss sichtbar sein.
                if (entry.id === area.id)
                  element?.scrollIntoView({
                    block: 'nearest',
                    inline: 'nearest',
                  });
              }}
            >
              {entry.id === area.id && (
                <motion.span
                  className="einstellungen-marke"
                  layoutId="einstellungen-marke"
                  transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                />
              )}
              <span>{entry.label}</span>
            </Link>
          ))}
        </nav>
        <div className="einstellungen-inhalt" key={area.id}>
          <area.View />
        </div>
      </div>
    </Page>
  );
}
