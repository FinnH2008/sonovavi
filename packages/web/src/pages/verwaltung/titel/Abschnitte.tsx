import type { ItemDetail } from '@sonovavi/core/browser';
import { useState } from 'react';
import { timecode } from '../../../lib/format.js';
import { Button } from '../../../ui/Button.js';
import { Choice } from '../../../ui/controls.js';
import { Lichtwelle } from '../../../ui/Lichtwelle.js';
import { Szenenbild } from '../../../ui/Szenenbild.js';
import type { Draft } from './entwurf.js';
import { PARTS, toSegments, type SegmentForm, type Times } from './zeiten.js';

export default function Abschnitte({
  item,
  draft,
  busy,
  onSave,
}: {
  item: ItemDetail;
  draft: Draft<SegmentForm>;
  busy: boolean;
  onSave: () => void;
}) {
  const [fileId, setFileId] = useState(item.files[0]?.id ?? '');
  const [mark, setMark] = useState(0);
  const file = item.files.find((entry) => entry.id === fileId) ?? item.files[0];
  if (!file) return null;
  const times = draft.value[file.id];
  if (!times) return null;
  const { segments, errors } = toSegments(file, times);
  const first = file.id === item.files[0]?.id;
  const trickplay = first ? item.trickplay : undefined;

  const change = (next: Times) => {
    draft.set({ [file.id]: next });
  };

  return (
    <div className="bearbeiten-abschnitte">
      <p className="verwaltung-leise">
        Vorspann und Abspann lassen sich beim Schauen überspringen. Tipp auf die
        Lichtwelle, um eine Stelle zu wählen, und übernimm sie als Anfang oder
        Ende.
      </p>
      {item.files.length > 1 && (
        <div>
          <Choice
            label="Fassung"
            value={file.id}
            options={item.files.map((entry) => ({
              value: entry.id,
              label: entry.label,
            }))}
            onChange={setFileId}
          />
        </div>
      )}
      <Lichtwelle
        label="Stelle wählen"
        colors={item.lightTrack?.colors}
        tempo={item.lightTrack?.tempoCurve}
        durationMs={file.durationMs}
        timeMs={mark}
        showsProgress={false}
        segments={segments.map((entry) => ({ ...entry, source: 'manual' }))}
        {...(trickplay && { trickplay })}
        previewWidth={window.innerWidth < 760 ? 180 : 260}
        onSeek={setMark}
      />
      <div className="bearbeiten-stelle">
        {trickplay && (
          <Szenenbild trickplay={trickplay} timeMs={mark} width={160} />
        )}
        <p>
          Gewählte Stelle{' '}
          <strong className="breitwand">{timecode(mark)}</strong>
        </p>
      </div>
      <ul className="bearbeiten-zeiten">
        {PARTS.map(({ kind, label }) => (
          <li key={kind}>
            <strong>{label}</strong>
            {(['start', 'end'] as const).map((edge) => {
              const name = edge === 'start' ? 'Von' : 'Bis';
              return (
                <div key={edge} className="bearbeiten-zeit">
                  <label>
                    <span>{name}</span>
                    <input
                      value={times[kind][edge]}
                      placeholder="–:––"
                      aria-label={`${label} ${name.toLowerCase()}`}
                      aria-invalid={errors[kind] !== undefined}
                      onChange={(event) => {
                        change({
                          ...times,
                          [kind]: {
                            ...times[kind],
                            [edge]: event.target.value,
                          },
                        });
                      }}
                    />
                  </label>
                  <Button
                    size="small"
                    aria-label={`Gewählte Stelle als ${label} ${name.toLowerCase()}`}
                    onClick={() => {
                      change({
                        ...times,
                        [kind]: { ...times[kind], [edge]: timecode(mark) },
                      });
                    }}
                  >
                    Hier
                  </Button>
                </div>
              );
            })}
            <Button
              kind="plain"
              icon="close"
              aria-label={`${label} entfernen`}
              disabled={!times[kind].start && !times[kind].end}
              onClick={() => {
                change({ ...times, [kind]: { start: '', end: '' } });
              }}
            />
            {errors[kind] && (
              <p className="feld-fehler" role="alert">
                {errors[kind]}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div>
        <Button
          kind="primary"
          disabled={busy || !draft.dirty || Object.keys(errors).length > 0}
          onClick={onSave}
        >
          Abschnitte speichern
        </Button>
      </div>
    </div>
  );
}
