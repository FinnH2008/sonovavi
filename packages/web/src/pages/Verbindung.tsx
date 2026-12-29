import type {
  CardItem,
  ConnectionPath,
  ItemDetail,
  Page as Results,
  PersonDetail,
} from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { api, ApiError, sized } from '../lib/api.js';
import { Link, navigate, useSearchState } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button } from '../ui/Button.js';
import { toast, toastError } from '../ui/toast.js';
import { Titelsuche, type Treffer } from './Titelsuche.js';
import './verbindung.css';

type Step = ConnectionPath['steps'][number];

interface Choice {
  id: string;
  name: string;
  detail: string;
  image?: string | undefined;
  kind: 'item' | 'person';
}

const PERSON = 'person:';
const bare = (value: string) => value.replace(PERSON, '');
const encode = (hit: Treffer) =>
  hit.kind === 'person' ? `${PERSON}${hit.id}` : hit.id;

async function lookUp(value: string): Promise<Choice> {
  if (!value.startsWith(PERSON)) {
    try {
      const item = await api.get<ItemDetail>(`/items/${value}`);
      return {
        id: item.id,
        kind: 'item',
        name: item.seriesTitle ?? item.title,
        detail: String(item.year ?? ''),
        image: item.images.poster?.url,
      };
    } catch (error) {
      // Ohne Vorsatz kann auch ein Mensch gemeint sein.
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
  }
  const person = await api.get<PersonDetail>(`/people/${bare(value)}`);
  return {
    id: person.id,
    kind: 'person',
    name: person.name,
    detail: 'Mensch',
    image: person.image,
  };
}

const COUNT = [
  'Null',
  'Ein',
  'Zwei',
  'Drei',
  'Vier',
  'Fünf',
  'Sechs',
  'Sieben',
  'Acht',
];

const nameOf = (step: Step | undefined): string =>
  !step ? '' : step.kind === 'item' ? `„${step.item.title}“` : step.name;

function headline(steps: Step[]): string {
  const hops = steps.length - 1;
  if (hops === 0) return 'Das ist dasselbe';
  if (hops === 1) return 'Direkt verbunden';
  return `${COUNT[hops] ?? String(hops)} Schritte auseinander`;
}

/** Je Glied ein Satz: wer die Nachbarn verbindet. */
function sentences(steps: Step[]): string[] {
  return steps.flatMap((step, index) => {
    const before = steps[index - 1];
    const after = steps[index + 1];
    if (step.kind === 'person' && before && after)
      return `${step.name} war an ${nameOf(before)} und an ${nameOf(after)} beteiligt.`;
    return [];
  });
}

export default function Verbindung() {
  const [from, setFrom] = useSearchState('von');
  const [to, setTo] = useSearchState('nach');
  const [busy, setBusy] = useState(false);
  const path = useQuery({
    queryKey: ['connect', from, to],
    enabled: Boolean(from && to),
    queryFn: () =>
      api.get<ConnectionPath>('/connect', { from: bare(from), to: bare(to) }),
  });
  const steps = path.data?.steps;
  const first = steps?.find((step) => step.kind === 'item');
  useQuietStage(first?.kind === 'item' ? first.item.colors : []);
  const noWay =
    path.error instanceof ApiError && path.error.status === 404
      ? path.error
      : undefined;

  const random = async () => {
    setBusy(true);
    try {
      const { items } = await api.get<Results<CardItem>>('/items', {
        type: 'movie',
        sort: 'random',
        limit: 2,
      });
      const [a, b] = items;
      if (a && b)
        navigate(`/verbindung?von=${a.id}&nach=${b.id}`, {
          replace: true,
          instant: true,
        });
      else toast('Dafür braucht es mindestens zwei Filme.');
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title="Verbindung"
      lead="Wie hängen zwei Filme zusammen? Wähle zwei Titel oder Menschen; der Weg führt über die, die daran mitgewirkt haben."
      actions={
        <Button
          icon="refresh"
          disabled={busy}
          onClick={() => {
            void random();
          }}
        >
          Zufällige zwei
        </Button>
      }
    >
      <div className="verbindung-wahl">
        <End label="Von" value={from} other={to} onChange={setFrom} />
        <End label="Nach" value={to} other={from} onChange={setTo} />
      </div>
      <div aria-live="polite">
        {noWay ? (
          <Empty icon="link" title="Kein Weg gefunden">
            In deiner Mediathek gibt es über höchstens acht Schritte keine
            gemeinsamen Mitwirkenden zwischen den beiden.
          </Empty>
        ) : path.error ? (
          <Empty
            icon="refresh"
            title="Die Suche hat nicht geklappt"
            action={
              <Button
                kind="primary"
                onClick={() => {
                  void path.refetch();
                }}
              >
                Noch einmal versuchen
              </Button>
            }
          >
            {path.error.message}
          </Empty>
        ) : from && to && !steps ? (
          <p className="verbindung-laedt">Der Weg wird gesucht …</p>
        ) : (
          steps && <Chain key={`${from}-${to}`} steps={steps} />
        )}
      </div>
    </Page>
  );
}

function End({
  label,
  value,
  other,
  onChange,
}: {
  label: string;
  value: string;
  other: string;
  onChange: (value: string | null) => void;
}) {
  const choice = useQuery({
    queryKey: ['auswahl', value],
    enabled: value !== '',
    queryFn: () => lookUp(value),
  });
  const chosen = value && choice.data;
  if (!value || choice.error)
    return (
      <Titelsuche
        label={label}
        placeholder="Film, Serie oder Name"
        people
        exclude={other ? [bare(other)] : []}
        onPick={(hit) => {
          onChange(encode(hit));
        }}
      />
    );
  return (
    <div className="verbindung-ende">
      <span className="verbindung-ende-titel">{label}</span>
      {chosen && (
        <div>
          <span className="verbindung-ende-bild" data-art={chosen.kind}>
            {chosen.image ? (
              <img src={sized(chosen.image, 80)} alt="" />
            ) : (
              chosen.kind === 'person' && chosen.name.slice(0, 1)
            )}
          </span>
          <span>
            <strong>{chosen.name}</strong>
            <small>{chosen.detail}</small>
          </span>
          <Button
            size="small"
            aria-label={`${chosen.name} ändern`}
            onClick={() => {
              onChange(null);
            }}
          >
            Ändern
          </Button>
        </div>
      )}
    </div>
  );
}

function Chain({ steps }: { steps: Step[] }) {
  const colorAt = (index: number): string => {
    // Die Linie trägt die Farbe des Films, an dem sie hängt.
    const step = [steps[index], steps[index - 1], steps[index + 1]].find(
      (entry) => entry?.kind === 'item',
    );
    return step?.kind === 'item'
      ? (step.item.colors[2] ?? '#f6f1e9')
      : '#f6f1e9';
  };
  return (
    <section className="kette-rahmen">
      <h2 className="breitwand entzerrt">{headline(steps)}</h2>
      <ol className="kette" data-reihe="">
        {steps.map((step, index) => (
          <Fragment key={step.kind === 'item' ? step.item.id : step.id}>
            {index > 0 && (
              <li
                className="kette-linie"
                aria-hidden="true"
                style={{
                  '--i': index,
                  '--a': colorAt(index - 1),
                  '--b': colorAt(index),
                }}
              />
            )}
            <li
              className="kette-glied"
              data-art={step.kind}
              style={{ '--i': index }}
            >
              <Link
                to={
                  step.kind === 'item'
                    ? `/titel/${step.item.id}`
                    : `/person/${step.id}`
                }
              >
                <span
                  className="kette-bild"
                  style={{
                    background:
                      step.kind === 'item' ? step.item.colors[0] : undefined,
                  }}
                >
                  {step.kind === 'item' ? (
                    step.item.images.poster && (
                      <img
                        src={sized(step.item.images.poster.url, 180)}
                        alt=""
                      />
                    )
                  ) : step.image ? (
                    <img src={sized(step.image, 130)} alt="" />
                  ) : (
                    <span className="breitwand">{step.name.slice(0, 1)}</span>
                  )}
                </span>
                <strong>
                  {step.kind === 'item' ? step.item.title : step.name}
                </strong>
                {step.kind === 'item' && <span>{step.item.year}</span>}
              </Link>
            </li>
          </Fragment>
        ))}
      </ol>
      <ul className="kette-worte">
        {sentences(steps).map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
    </section>
  );
}
