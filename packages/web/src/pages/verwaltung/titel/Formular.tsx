import { FSK_STEPS, type ItemDetail } from '@sonovavi/core/browser';
import { useId, type ReactNode } from 'react';
import { Icon } from '../../../ui/Icon.js';
import { serviceName } from '../../Titel.js';
import { errorsOf, type Angaben, type Field } from './angaben.js';
import type { Draft } from './entwurf.js';

export default function Formular({
  item,
  draft,
  original,
  onSubmit,
}: {
  item: ItemDetail;
  draft: Draft<Angaben>;
  original: Angaben;
  onSubmit: () => void;
}) {
  const errors = errorsOf(draft.value);
  const field = (
    name: Field,
    label: string,
    control: (props: {
      id: string;
      value: string;
      onChange: (event: { target: { value: string } }) => void;
      'aria-invalid': boolean;
    }) => ReactNode,
    hint?: string,
  ) => (
    <Zeile
      key={name}
      label={label}
      error={errors[name]}
      hint={
        draft.changes[name] !== undefined
          ? 'geändert'
          : (hint ??
            (item.sources[name] &&
              `von ${serviceName(item.sources[name]).replace(/^von /, '')}`))
      }
      locked={draft.value[`lock:${name}`]}
      onLock={(locked) => {
        draft.set({ [`lock:${name}`]: locked });
      }}
    >
      {(id) =>
        control({
          id,
          value: draft.value[name],
          'aria-invalid': errors[name] !== undefined,
          onChange: (event) => {
            const value = event.target.value;
            // Wer ändert, will die Änderung behalten; wer zurücknimmt, nicht.
            draft.set({
              [name]: value,
              [`lock:${name}`]:
                value === original[name] ? original[`lock:${name}`] : true,
            });
          },
        })
      }
    </Zeile>
  );

  const rating = draft.value.ratingLabel;
  const ratings = FSK_STEPS.map((step) => `FSK ${String(step)}`);
  if (rating && !ratings.includes(rating)) ratings.push(rating);

  return (
    <form
      className="bearbeiten-formular"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <p className="bearbeiten-erklaerung">
        Ein geschlossenes <Icon name="lock" size={15} /> Schloss heißt: Der
        Abgleich mit den Diensten lässt das Feld in Ruhe. Was du änderst, wird
        von selbst gesperrt.
      </p>
      {field('title', 'Titel', (p) => (
        <input {...p} maxLength={300} data-zuerst="" />
      ))}
      {field('originalTitle', 'Originaltitel', (p) => (
        <input {...p} maxLength={300} />
      ))}
      {field(
        'sortTitle',
        'Sortiert als',
        (p) => (
          <input {...p} maxLength={300} />
        ),
        'Leer lassen: folgt dem Titel',
      )}
      {field('tagline', 'Leitspruch', (p) => (
        <input {...p} maxLength={500} />
      ))}
      <div className="bearbeiten-breit">
        {field('overview', 'Inhalt', (p) => (
          <textarea {...p} rows={6} maxLength={8000} />
        ))}
      </div>
      {field('year', 'Jahr', (p) => (
        <input {...p} inputMode="numeric" maxLength={4} />
      ))}
      {field('premiereDate', 'Premiere', (p) => (
        <input {...p} type="date" />
      ))}
      {(item.type === 'series' || item.type === 'season') &&
        field('endDate', 'Letzte Ausstrahlung', (p) => (
          <input {...p} type="date" />
        ))}
      {item.type === 'season' &&
        field('number', 'Staffelnummer', (p) => (
          <input {...p} inputMode="numeric" />
        ))}
      {item.type === 'episode' &&
        field('seasonNumber', 'Staffel', (p) => (
          <input {...p} inputMode="numeric" />
        ))}
      {item.type === 'episode' &&
        field('number', 'Folge', (p) => <input {...p} inputMode="numeric" />)}
      {field('ratingLabel', 'Altersfreigabe', (p) => (
        <select {...p}>
          <option value="">keine Angabe</option>
          {ratings.map((label) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
        </select>
      ))}
      {field('score', 'Wertung (0 bis 10)', (p) => (
        <input {...p} inputMode="decimal" />
      ))}
      {field(
        'genres',
        'Genres',
        (p) => (
          <input {...p} />
        ),
        'Mit Komma trennen',
      )}
      {field(
        'studios',
        'Studios',
        (p) => (
          <input {...p} />
        ),
        'Mit Komma trennen',
      )}
      {field('trailerUrl', 'Trailer (Adresse)', (p) => (
        <input {...p} type="url" placeholder="https://" />
      ))}
      {/* Enter im Feld speichert. */}
      <button type="submit" hidden />
    </form>
  );
}

function Zeile({
  label,
  hint,
  error,
  locked,
  onLock,
  children,
}: {
  label: string;
  hint: string | undefined;
  error: string | undefined;
  locked: boolean;
  onLock: (locked: boolean) => void;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="feld bearbeiten-feld" data-fehler={error ? '' : undefined}>
      <span className="bearbeiten-kopf">
        <label htmlFor={id}>{label}</label>
        <button
          type="button"
          aria-pressed={locked}
          aria-label={`${label} sperren`}
          title={locked ? 'Gesperrt' : 'Der Abgleich darf überschreiben'}
          onClick={() => {
            onLock(!locked);
          }}
        >
          <Icon name={locked ? 'lock' : 'unlock'} size={18} />
        </button>
      </span>
      {children(id)}
      {error ? (
        <span className="feld-fehler" role="alert">
          {error}
        </span>
      ) : (
        <small>{hint ?? '\u00a0'}</small>
      )}
    </div>
  );
}
