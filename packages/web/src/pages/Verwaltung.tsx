import { useEffect, useRef } from 'react';
import { Link, navigate } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty, Page } from '../shell/Shell.js';
import { Button } from '../ui/Button.js';
import Aufgaben from './verwaltung/Aufgaben.js';
import Betrieb from './verwaltung/Betrieb.js';
import Dienste from './verwaltung/Dienste.js';
import LiveTv from './verwaltung/LiveTv.js';
import Konten from './verwaltung/Konten.js';
import Mediathek from './verwaltung/Mediathek.js';
import Medien from './verwaltung/Medien.js';
import Offen from './verwaltung/Offen.js';
import Protokoll from './verwaltung/Protokoll.js';
import Schnittstellen from './verwaltung/Schnittstellen.js';
import Sicherung from './verwaltung/Sicherung.js';
import Uebernahme from './verwaltung/Uebernahme.js';
import Verlauf from './verwaltung/Verlauf.js';
import Vorab from './verwaltung/Vorab.js';
import Zugriff from './verwaltung/Zugriff.js';
import './verwaltung/verwaltung.css';

const AREAS = [
  { id: 'mediathek', label: 'Mediathek', View: Mediathek },
  { id: 'medien', label: 'Medien', View: Medien },
  { id: 'vorab', label: 'Vorab', View: Vorab },
  { id: 'dienste', label: 'Dienste', View: Dienste },
  { id: 'livetv', label: 'Live-TV', View: LiveTv },
  { id: 'konten', label: 'Konten', View: Konten },
  { id: 'zugriff', label: 'Zugriff', View: Zugriff },
  { id: 'betrieb', label: 'Betrieb', View: Betrieb },
  { id: 'aufgaben', label: 'Aufgaben', View: Aufgaben },
  { id: 'sicherung', label: 'Sicherung', View: Sicherung },
  { id: 'uebernahme', label: 'Übernahme', View: Uebernahme },
  { id: 'schnittstellen', label: 'Schnittstellen', View: Schnittstellen },
  { id: 'verlauf', label: 'Verlauf', View: Verlauf },
  { id: 'protokoll', label: 'Protokoll', View: Protokoll },
  { id: 'offen', label: 'Offen', View: Offen },
] as const;

export default function Verwaltung({ rest }: { rest: string }) {
  const user = useUser();
  const area = AREAS.find((entry) => entry.id === rest) ?? AREAS[0];
  const nav = useRef<HTMLElement>(null);

  // Schmal ist die Reihe breiter als der Schirm: Der Bereich soll sichtbar sein.
  useEffect(() => {
    const row = nav.current;
    const current = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && current)
      row.scrollLeft = current.offsetLeft - row.clientWidth / 2;
  }, [area.id]);

  if (!user.isAdmin)
    return (
      <div className="seite">
        <Empty
          icon="key"
          title="Hier braucht es die Verwaltung"
          action={
            <Button
              kind="primary"
              onClick={() => {
                navigate('/einstellungen');
              }}
            >
              Zu deinen Einstellungen
            </Button>
          }
        >
          Bibliotheken, Konten und Dienste ändert nur, wer den Server verwaltet.
          Frag die Person, die ihn eingerichtet hat.
        </Empty>
      </div>
    );

  return (
    <Page title="Verwaltung">
      <div className="verwaltung">
        <nav
          ref={nav}
          className="verwaltung-bereiche"
          aria-label="Bereiche der Verwaltung"
          data-reihe=""
        >
          {AREAS.map((entry) => (
            <Link
              key={entry.id}
              to={`/verwaltung/${entry.id}`}
              replace
              aria-current={entry.id === area.id ? 'page' : undefined}
              data-zuerst={entry.id === area.id ? '' : undefined}
            >
              {entry.label}
            </Link>
          ))}
        </nav>
        <div className="verwaltung-inhalt" key={area.id}>
          <area.View />
        </div>
      </div>
    </Page>
  );
}
