import type { MatchCandidate } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.js';
import { Link } from '../../lib/router.js';
import { Button } from '../../ui/Button.js';
import { Dialog, Field } from '../../ui/controls.js';
import { toast, toastError } from '../../ui/toast.js';
import { serviceName } from '../Titel.js';
import { Laden } from './gemeinsam.js';

interface Target {
  id: string;
  title: string;
  year?: number;
}

export default function ZuordnenDialog({
  item,
  onClose,
  onDone,
}: {
  item: Target | null;
  onClose: () => void;
  onDone: () => void;
}) {
  return (
    <Dialog
      open={item !== null}
      onClose={onClose}
      title="Titel zuordnen"
      width={720}
    >
      {item && <Search item={item} onClose={onClose} onDone={onDone} />}
    </Dialog>
  );
}

function Search({
  item,
  onClose,
  onDone,
}: {
  item: Target;
  onClose: () => void;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [year, setYear] = useState(item.year ? String(item.year) : '');
  const [query, setQuery] = useState({ title, year });
  const [applying, setApplying] = useState<string>();
  const found = useQuery({
    queryKey: ['admin', 'match', item.id, query],
    queryFn: () => api.get<MatchCandidate[]>(`/items/${item.id}/match`, query),
    staleTime: 0,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (query.title === title && query.year === year) void found.refetch();
    else setQuery({ title, year });
  };
  const apply = async (candidate: MatchCandidate) => {
    setApplying(candidate.providerId);
    try {
      await api.post(`/items/${item.id}/match`, {
        provider: candidate.provider,
        providerId: candidate.providerId,
      });
      toast(`Zugeordnet: ${candidate.title}`);
      onDone();
      onClose();
    } catch (error) {
      toastError(error);
      setApplying(undefined);
    }
  };

  return (
    <>
      <form className="verwaltung-suche" onSubmit={submit}>
        <Field label="Titel">
          <input
            value={title}
            maxLength={300}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
          />
        </Field>
        <Field label="Jahr">
          <input
            value={year}
            inputMode="numeric"
            maxLength={4}
            onChange={(event) => {
              setYear(event.target.value.replace(/\D/g, ''));
            }}
          />
        </Field>
        <Button type="submit" icon="search">
          Suchen
        </Button>
      </form>
      {found.error || !found.data ? (
        <Laden error={found.error} retry={found.refetch} rows={2} />
      ) : found.data.length === 0 ? (
        <p className="verwaltung-leise verwaltung-nichts">
          Nichts gefunden. Versuch den Originaltitel oder lass das Jahr weg.
          Ohne Netz oder Schlüssel findet die Suche nichts; das prüfst du unter{' '}
          <Link to="/verwaltung/dienste">Dienste</Link>.
        </p>
      ) : (
        <ul className="verwaltung-treffer">
          {found.data.map((candidate) => (
            <li key={`${candidate.provider}-${candidate.providerId}`}>
              <span className="verwaltung-plakat">
                {candidate.poster && (
                  <img src={candidate.poster} alt="" loading="lazy" />
                )}
              </span>
              <div>
                <strong>
                  {candidate.title}
                  {candidate.year ? ` (${String(candidate.year)})` : ''}
                </strong>
                <span>
                  {serviceName(candidate.provider)} ·{' '}
                  {Math.round(candidate.confidence * 100)} % Treffer
                </span>
                <p>{candidate.overview}</p>
              </div>
              <Button
                disabled={applying !== undefined}
                aria-label={`${candidate.title} übernehmen`}
                onClick={() => {
                  void apply(candidate);
                }}
              >
                {applying === candidate.providerId ? 'Holt …' : 'Übernehmen'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-knoepfe">
        <Button onClick={onClose}>Schließen</Button>
      </div>
    </>
  );
}
