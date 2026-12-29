import type { SearchResults } from '@sonovavi/core/browser';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, sized } from '../lib/api.js';
import { Field } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import './titelsuche.css';

export function useDebounced<T>(value: T, ms = 220): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [value, ms]);
  return settled;
}

export const useSearch = (q: string) =>
  useQuery({
    queryKey: ['search', q],
    enabled: q !== '',
    queryFn: () => api.get<SearchResults>('/search', { q }),
    placeholderData: keepPreviousData,
  });

export interface Treffer {
  kind: 'item' | 'person';
  id: string;
  name: string;
  detail: string;
  image?: string | undefined;
}

/** Feld mit Trefferliste, um einen Titel oder Menschen auszuwählen. */
export function Titelsuche({
  label,
  placeholder,
  people = false,
  exclude = [],
  onPick,
}: {
  label: string;
  placeholder: string;
  people?: boolean;
  exclude?: readonly string[];
  onPick: (hit: Treffer) => void;
}) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const { data } = useSearch(q);
  const hits: Treffer[] =
    text.trim() === '' || !data
      ? []
      : [
          ...data.items
            .filter(
              (item) =>
                item.type === 'movie' ||
                item.type === 'series' ||
                (!people && item.type === 'video'),
            )
            .slice(0, 6)
            .map((item) => ({
              kind: 'item' as const,
              id: item.id,
              name: item.title,
              detail: [item.type === 'series' ? 'Serie' : 'Film', item.year]
                .filter(Boolean)
                .join(', '),
              image: item.images.poster?.url,
            })),
          ...(people ? data.people.slice(0, 4) : []).map((person) => ({
            kind: 'person' as const,
            id: person.id,
            name: person.name,
            detail: 'Mensch',
            image: person.image,
          })),
        ].filter((hit) => !exclude.includes(hit.id));

  return (
    <div className="titelsuche">
      <Field label={label}>
        <input
          type="search"
          value={text}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </Field>
      {hits.length > 0 && (
        <ul>
          {hits.map((hit) => (
            <li key={hit.id}>
              <button
                type="button"
                onClick={() => {
                  setText('');
                  onPick(hit);
                }}
              >
                <span className="titelsuche-bild" data-art={hit.kind}>
                  {hit.image ? (
                    <img src={sized(hit.image, 40)} alt="" loading="lazy" />
                  ) : (
                    <Icon
                      name={hit.kind === 'person' ? 'people' : 'film'}
                      size={18}
                    />
                  )}
                </span>
                <span>
                  <strong>{hit.name}</strong>
                  <small>{hit.detail}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q !== '' && data && hits.length === 0 && text.trim() === q && (
        <p className="titelsuche-leer">Nichts gefunden.</p>
      )}
    </div>
  );
}
