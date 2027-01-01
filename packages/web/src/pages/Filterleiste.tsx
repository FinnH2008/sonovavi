import type {
  FilterOptions,
  FilterRules,
  SavedFilter,
  SearchResults,
} from '@sonovavi/core/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { api } from '../lib/api.js';
import { isFiltered } from '../lib/filter.js';
import { languageName, plural } from '../lib/format.js';
import { navigate } from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Button } from '../ui/Button.js';
import { Dialog, Field, Menu } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { toast, toastError } from '../ui/toast.js';
import './sammlungen.css';

const STATUS = [
  { value: 'unwatched', label: 'Ungesehen' },
  { value: 'inprogress', label: 'Angefangen' },
  { value: 'watched', label: 'Gesehen' },
] as const;

const RESOLUTIONS = [
  { value: 'uhd', label: '4K' },
  { value: 'fhd', label: '1080p' },
  { value: 'hd', label: '720p' },
  { value: 'sd', label: 'SD' },
] as const;

interface Props {
  type: 'movie' | 'series' | 'video';
  rules: FilterRules;
  options: FilterOptions | undefined;
  onChange: (rules: FilterRules) => void;
  onApply: (rules: FilterRules) => void;
  /** Gesetzt, solange die Regeln dieser Sammlung geändert werden. */
  collection: string;
}

/** Die Menüs, die gesetzten Filter als Marken und das Speichern. */
export function Filterleiste({
  type,
  rules,
  options,
  onChange,
  onApply,
  collection,
}: Props) {
  const user = useUser();
  const [dialog, setDialog] = useState<'person' | 'gespeichert' | 'smart'>();
  const close = () => {
    setDialog(undefined);
  };
  /** `undefined` nimmt den Filter heraus. */
  const set = <K extends keyof FilterRules>(
    key: K,
    value: FilterRules[K] | undefined,
  ) => {
    const others = Object.entries(rules).filter(([name]) => name !== key);
    onChange({
      ...(Object.fromEntries(others) as FilterRules),
      ...(value !== undefined && { [key]: value }),
    });
  };

  const genres = options?.genres ?? [];
  const studios = options?.studios ?? [];
  const decades = [...(options?.decades ?? [])].sort((a, b) => b - a);
  const languages = options?.audioLanguages ?? [];
  const chosen = rules.genres ?? [];
  const toggleGenre = (id: string) => {
    const next = chosen.includes(id)
      ? chosen.filter((entry) => entry !== id)
      : [...chosen, id];
    set('genres', next.length ? next : undefined);
  };
  const studioName = studios.find((entry) =>
    entry.ids.some((id) => rules.studios?.includes(id)),
  )?.name;

  const chips: { label: string; clear: () => void }[] = [
    ...chosen.map((id) => ({
      label: genres.find((entry) => entry.id === id)?.name ?? 'Genre',
      clear: () => {
        toggleGenre(id);
      },
    })),
    ...(rules.decade
      ? [
          {
            label: `${String(rules.decade)}er`,
            clear: () => {
              set('decade', undefined);
            },
          },
        ]
      : []),
    ...(rules.studios
      ? [
          {
            label: studioName ?? 'Studio',
            clear: () => {
              set('studios', undefined);
            },
          },
        ]
      : []),
    ...(rules.person
      ? [
          {
            label: options?.person?.name ?? 'Person',
            clear: () => {
              set('person', undefined);
            },
          },
        ]
      : []),
    ...(rules.resolution
      ? [
          {
            label:
              RESOLUTIONS.find((entry) => entry.value === rules.resolution)
                ?.label ?? '',
            clear: () => {
              set('resolution', undefined);
            },
          },
        ]
      : []),
    ...(rules.audio
      ? [
          {
            label: `Ton: ${languageName(rules.audio)}`,
            clear: () => {
              set('audio', undefined);
            },
          },
        ]
      : []),
  ];

  const save = async () => {
    try {
      await api.patch(`/collections/${collection}`, {
        rules: { ...rules, type },
      });
      toast('Regeln übernommen.');
      navigate(`/reihe/${collection}`);
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <>
      <Menu
        label="Stand"
        entries={STATUS.map((entry) => ({
          label: entry.label,
          checked: rules.status === entry.value,
          onSelect: () => {
            set(
              'status',
              rules.status === entry.value ? undefined : entry.value,
            );
          },
        }))}
        trigger={(props) => (
          <Button {...props} aria-pressed={Boolean(rules.status)}>
            {STATUS.find((entry) => entry.value === rules.status)?.label ??
              'Stand'}
          </Button>
        )}
      />
      {genres.length > 1 && (
        <Menu
          label="Genre"
          entries={genres.map((entry) => ({
            label: entry.name,
            checked: chosen.includes(entry.id),
            onSelect: () => {
              toggleGenre(entry.id);
            },
          }))}
          trigger={(props) => <Button {...props}>Genre</Button>}
        />
      )}
      {decades.length > 1 && (
        <Menu
          label="Jahrzehnt"
          entries={decades.map((value) => ({
            label: `${String(value)}er`,
            checked: rules.decade === value,
            onSelect: () => {
              set('decade', value);
            },
          }))}
          trigger={(props) => <Button {...props}>Jahrzehnt</Button>}
        />
      )}
      {studios.length > 0 && (
        <Menu
          label="Studio"
          entries={studios.map((entry) => ({
            label: entry.name,
            checked: entry.name === studioName,
            onSelect: () => {
              set('studios', entry.ids);
            },
          }))}
          trigger={(props) => <Button {...props}>Studio</Button>}
        />
      )}
      <Button
        onClick={() => {
          setDialog('person');
        }}
      >
        Person
      </Button>
      <Menu
        label="Auflösung"
        entries={RESOLUTIONS.map((entry) => ({
          label: entry.label,
          checked: rules.resolution === entry.value,
          onSelect: () => {
            set('resolution', entry.value);
          },
        }))}
        trigger={(props) => <Button {...props}>Auflösung</Button>}
      />
      {languages.length > 1 && (
        <Menu
          label="Tonsprache"
          entries={languages.map((code) => ({
            label: languageName(code),
            checked: rules.audio === code,
            onSelect: () => {
              set('audio', code);
            },
          }))}
          trigger={(props) => <Button {...props}>Tonsprache</Button>}
        />
      )}
      <Button
        aria-pressed={Boolean(rules.favorite)}
        onClick={() => {
          set('favorite', rules.favorite ? undefined : true);
        }}
      >
        Merkliste
      </Button>
      <Button
        aria-pressed={Boolean(rules.hdr)}
        onClick={() => {
          set('hdr', rules.hdr ? undefined : true);
        }}
      >
        HDR
      </Button>
      {chips.map((chip) => (
        <Button
          key={chip.label}
          aria-pressed="true"
          aria-label={`${chip.label}: Filter entfernen`}
          onClick={chip.clear}
        >
          {chip.label}
          <Icon name="close" size={15} />
        </Button>
      ))}
      <span className="bib-trenner" />
      <Button
        icon="list"
        onClick={() => {
          setDialog('gespeichert');
        }}
      >
        Gespeichert
      </Button>
      {user.isAdmin && isFiltered(rules) && (
        <Button
          icon="strips"
          onClick={() => {
            if (collection) void save();
            else setDialog('smart');
          }}
        >
          {collection ? 'Regeln übernehmen' : 'Als schlaue Sammlung'}
        </Button>
      )}

      <Dialog open={dialog === 'person'} onClose={close} title="Nach Person">
        <PersonSearch
          onPick={(id) => {
            set('person', id);
            close();
          }}
        />
      </Dialog>
      <Dialog
        open={dialog === 'gespeichert'}
        onClose={close}
        title="Gespeicherte Filter"
      >
        <Saved
          type={type}
          rules={rules}
          onApply={(next) => {
            onApply(next);
            close();
          }}
        />
      </Dialog>
      <Dialog
        open={dialog === 'smart'}
        onClose={close}
        title="Schlaue Sammlung"
      >
        <NewSmart rules={{ ...rules, type }} onClose={close} />
      </Dialog>
    </>
  );
}

function PersonSearch({ onPick }: { onPick: (id: string) => void }) {
  const [text, setText] = useState('');
  const wanted = text.trim();
  const found = useQuery({
    queryKey: ['search', 'personen', wanted],
    enabled: wanted.length > 1,
    queryFn: () => api.get<SearchResults>('/search', { q: wanted }),
  });
  const people = found.data?.people ?? [];
  return (
    <div className="sammlung-form">
      <Field label="Name">
        <input
          value={text}
          maxLength={200}
          data-zuerst=""
          placeholder="Schauspiel, Regie, …"
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </Field>
      <ul className="sammlung-wahl">
        {people.map((person) => (
          <li key={person.id}>
            <Button
              size="small"
              onClick={() => {
                onPick(person.id);
              }}
            >
              {person.name} ({plural(person.count, 'Titel', 'Titel')})
            </Button>
          </li>
        ))}
      </ul>
      {found.data && wanted.length > 1 && people.length === 0 && (
        <p>Niemand gefunden.</p>
      )}
    </div>
  );
}

function Saved({
  type,
  rules,
  onApply,
}: {
  type: Props['type'];
  rules: FilterRules;
  onApply: (rules: FilterRules) => void;
}) {
  const client = useQueryClient();
  const key = ['filters', 'gespeichert', type];
  const saved = useQuery({
    queryKey: key,
    queryFn: () => api.get<SavedFilter[]>('/filters/saved', { page: type }),
  });
  const [name, setName] = useState('');
  const store = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const next = await api.post<SavedFilter[]>('/filters/saved', {
        page: type,
        name: name.trim(),
        rules,
      });
      client.setQueryData(key, next);
      setName('');
    } catch (error) {
      toastError(error);
    }
  };
  const remove = async (id: string) => {
    try {
      await api.delete(`/filters/saved/${id}`);
      await client.invalidateQueries({ queryKey: key });
    } catch (error) {
      toastError(error);
    }
  };
  return (
    <div className="sammlung-form">
      {saved.data?.length === 0 && <p>Noch nichts gespeichert.</p>}
      <ul className="sammlung-wahl">
        {saved.data?.map((entry) => (
          <li key={entry.id}>
            <Button
              size="small"
              onClick={() => {
                onApply(entry.rules);
              }}
            >
              {entry.name}
            </Button>
            <Button
              size="small"
              kind="plain"
              icon="trash"
              aria-label={`${entry.name} löschen`}
              onClick={() => {
                void remove(entry.id);
              }}
            />
          </li>
        ))}
      </ul>
      {isFiltered(rules) && (
        <form
          className="sammlung-form"
          onSubmit={(event) => {
            void store(event);
          }}
        >
          <Field label="Aktuelle Filter speichern als">
            <input
              value={name}
              maxLength={60}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
          <div className="dialog-knoepfe">
            <Button type="submit" kind="primary" disabled={!name.trim()}>
              Speichern
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function NewSmart({
  rules,
  onClose,
}: {
  rules: FilterRules;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [title, setTitle] = useState('');
  const create = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    try {
      const { id } = await api.post<{ id: string }>('/collections', {
        title: title.trim(),
        rules,
      });
      await client.invalidateQueries({ queryKey: ['items'] });
      onClose();
      navigate(`/reihe/${id}`);
    } catch (error) {
      toastError(error);
    }
  };
  return (
    <form
      className="sammlung-form"
      onSubmit={(event) => {
        void create(event);
      }}
    >
      <p>
        Die Sammlung füllt sich selbst mit allem, was zu den gewählten Filtern
        passt. „Gesehen“ und „Merkliste“ gelten dabei für jedes Konto einzeln.
      </p>
      <Field label="Name">
        <input
          value={title}
          maxLength={200}
          data-zuerst=""
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </Field>
      <div className="dialog-knoepfe">
        <Button kind="plain" onClick={onClose}>
          Abbrechen
        </Button>
        <Button type="submit" kind="primary" disabled={!title.trim()}>
          Sammlung anlegen
        </Button>
      </div>
    </form>
  );
}
