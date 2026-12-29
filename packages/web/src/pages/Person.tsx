import type { CreditKind, PersonDetail } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, sized } from '../lib/api.js';
import { date, plural } from '../lib/format.js';
import { goBack } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { Card } from '../ui/Card.js';
import { Row } from '../ui/Shelf.js';
import './person.css';

const GROUPS: { title: string; kinds: CreditKind[] }[] = [
  { title: 'Schauspiel', kinds: ['actor', 'guest'] },
  { title: 'Regie', kinds: ['director'] },
  { title: 'Idee', kinds: ['creator'] },
  { title: 'Drehbuch', kinds: ['writer'] },
  { title: 'Produktion', kinds: ['producer'] },
  { title: 'Musik', kinds: ['composer'] },
  { title: 'Kamera', kinds: ['camera'] },
  { title: 'Schnitt', kinds: ['editor'] },
];
const BIOGRAPHY_LIMIT = 420;

/** Alter in vollen Jahren am Stichtag. */
function age(birthday: string, until: Date): number | undefined {
  const born = new Date(birthday);
  if (Number.isNaN(born.getTime()) || Number.isNaN(until.getTime())) return;
  const before =
    until.getMonth() < born.getMonth() ||
    (until.getMonth() === born.getMonth() && until.getDate() < born.getDate());
  return until.getFullYear() - born.getFullYear() - (before ? 1 : 0);
}

function lifeLine(person: PersonDetail): string[] {
  const { birthday, deathday, birthplace } = person;
  const years =
    birthday && age(birthday, deathday ? new Date(deathday) : new Date());
  const born =
    birthday &&
    `Geboren am ${date(birthday)}${birthplace ? ` in ${birthplace}` : ''}${
      !deathday && years ? `, ${String(years)} Jahre alt` : ''
    }`;
  const died =
    deathday &&
    `Gestorben am ${date(deathday)}${years ? ` mit ${String(years)} Jahren` : ''}`;
  return [born, died].filter((line): line is string => Boolean(line));
}

export default function Person({ id }: { id: string }) {
  const { data, error } = useQuery({
    queryKey: ['person', id],
    queryFn: () => api.get<PersonDetail>(`/people/${id}`),
  });
  if (error)
    return (
      <div className="seite">
        <Empty
          icon="people"
          title="Diesen Menschen gibt es hier nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                goBack();
              }}
            >
              Zurück
            </Button>
          }
        >
          {error.message}
        </Empty>
      </div>
    );
  if (!data) return <div className="seite-laedt" />;
  return <Loaded key={data.id} person={data} />;
}

function Loaded({ person }: { person: PersonDetail }) {
  const [full, setFull] = useState(false);
  useQuietStage(person.works[0]?.item.colors);
  useEffect(() => {
    document.title = `${person.name} · Sonovavi`;
  }, [person.name]);
  const long = (person.biography?.length ?? 0) > BIOGRAPHY_LIMIT;
  const groups = GROUPS.map((group) => ({
    ...group,
    works: person.works
      .filter((work) => work.kinds.some((kind) => group.kinds.includes(kind)))
      .sort((a, b) => (a.item.year ?? 0) - (b.item.year ?? 0)),
  })).filter((group) => group.works.length > 0);

  return (
    <Page>
      <header className="person-kopf">
        <div className="person-portrait">
          {person.image ? (
            <img src={sized(person.image, 320)} alt="" />
          ) : (
            <span className="breitwand">{person.name.slice(0, 1)}</span>
          )}
        </div>
        <div>
          <h1 className="breitwand entzerrt">{person.name}</h1>
          {lifeLine(person).map((line) => (
            <p key={line} className="person-daten">
              {line}
            </p>
          ))}
          <p className="person-daten">
            {plural(person.works.length, 'Titel', 'Titel')} in deiner Mediathek
          </p>
          {person.biography && (
            <div className="person-leben">
              <p data-kurz={long && !full ? '' : undefined}>
                {person.biography}
              </p>
              {long && (
                <button
                  type="button"
                  aria-expanded={full}
                  onClick={() => {
                    setFull(!full);
                  }}
                >
                  {full ? 'weniger' : 'weiterlesen'}
                </button>
              )}
            </div>
          )}
          <ButtonLink
            to={`/verbindung?von=person:${person.id}`}
            kind="primary"
            icon="link"
            first
          >
            Verbindung suchen
          </ButtonLink>
        </div>
      </header>
      {groups.map((group) => (
        <Row key={group.title} title={group.title} className="person-strahl">
          {group.works.map((work, index) => (
            <div key={work.item.id} className="strahl-halt">
              <span
                className="strahl-jahr breitwand"
                // Gleiche Jahre stehen nur einmal am Strahl.
                data-gleich={
                  group.works[index - 1]?.item.year === work.item.year
                    ? ''
                    : undefined
                }
              >
                {work.item.year ?? 'ohne Jahr'}
              </span>
              <Card
                item={work.item}
                shape="poster"
                slot={`person-${group.title}`}
                {...(group.title === 'Schauspiel' &&
                  work.role && { caption: `als ${work.role}` })}
              />
            </div>
          ))}
        </Row>
      ))}
    </Page>
  );
}
