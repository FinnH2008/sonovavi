/** Tafeln aus dem Untertitelmenü: Aussehen, Zeitversatz und Suche. */
import type { Preferences } from '@sonovavi/core/browser';
import { delayLabel } from '../lib/subtitleDelay.js';
import { useSavePreferences } from '../lib/session.js';
import { Button } from '../ui/Button.js';
import { Choice, Dialog } from '../ui/controls.js';
import { SubtitleSearch } from '../ui/SubtitleSearch.js';
import { toastError } from '../ui/toast.js';

export type Panel = 'look' | 'delay' | 'search';

const SIZES = [
  { value: 'small', label: 'Klein' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Groß' },
  { value: 'huge', label: 'Riesig' },
] as const;
const COLORS = [
  { value: 'white', label: 'Weiß' },
  { value: 'yellow', label: 'Gelb' },
  { value: 'green', label: 'Grün' },
  { value: 'cyan', label: 'Türkis' },
] as const;
const BACKGROUNDS = [
  { value: 'none', label: 'Ohne' },
  { value: 'soft', label: 'Zart' },
  { value: 'solid', label: 'Deckend' },
] as const;
const POSITIONS = [
  { value: 'bottom', label: 'Unten' },
  { value: 'raised', label: 'Etwas höher' },
  { value: 'middle', label: 'Mitte' },
  { value: 'top', label: 'Oben' },
] as const;

const STEPS = [-500, -100, 100, 500];

export function SubtitlePanels({
  panel,
  onClose,
  look,
  burned,
  delayMs,
  onDelay,
  itemId,
  mediaId,
  language,
  onLoaded,
}: {
  panel: Panel | undefined;
  onClose: () => void;
  look: Preferences;
  /** Die laufenden Untertitel sind Bilder im Film. */
  burned: boolean;
  delayMs: number;
  onDelay: (ms: number) => void;
  itemId: string;
  mediaId: string;
  language: string | null;
  onLoaded: (index: number) => void;
}) {
  const save = useSavePreferences();
  const change = (value: Partial<Preferences>) => {
    save.mutate(value, { onError: toastError });
  };
  // Dem Text nicht im Weg stehen.
  const place = look.subtitlePosition === 'top' ? 'bottom' : 'top';
  const close = (
    <div className="dialog-knoepfe">
      <Button kind="primary" onClick={onClose}>
        Fertig
      </Button>
    </div>
  );
  return (
    <>
      <Dialog
        open={panel === 'look'}
        onClose={onClose}
        title="Aussehen der Untertitel"
        clear={place}
      >
        <div className="untertitel-tafel">
          {burned && (
            <p>
              Die laufenden Untertitel sind Bilder und fest ins Bild gerechnet.
              Diese Einstellungen gelten nur für Text-Untertitel.
            </p>
          )}
          <span>Größe</span>
          <Choice
            label="Größe"
            options={SIZES}
            value={look.subtitleSize}
            onChange={(subtitleSize) => {
              change({ subtitleSize });
            }}
          />
          <span>Farbe</span>
          <Choice
            label="Farbe"
            options={COLORS}
            value={look.subtitleColor}
            onChange={(subtitleColor) => {
              change({ subtitleColor });
            }}
          />
          <span>Hintergrund</span>
          <Choice
            label="Hintergrund"
            options={BACKGROUNDS}
            value={look.subtitleBackground}
            onChange={(subtitleBackground) => {
              change({ subtitleBackground });
            }}
          />
          <span>Lage</span>
          <Choice
            label="Lage"
            options={POSITIONS}
            value={look.subtitlePosition}
            onChange={(subtitlePosition) => {
              change({ subtitlePosition });
            }}
          />
          <p>
            Gilt für dein Konto. In Bild-in-Bild und über AirPlay bestimmt der
            Browser das Aussehen.
          </p>
        </div>
        {close}
      </Dialog>

      <Dialog
        open={panel === 'delay'}
        onClose={onClose}
        title="Zeitversatz"
        clear={place}
      >
        <div className="untertitel-tafel">
          {burned ? (
            <p>
              Diese Untertitel sind Bilder und fest ins Bild gerechnet. Sie
              lassen sich nicht verschieben.
            </p>
          ) : (
            <p>
              Kommt der Text zu früh, stell ihn mit Plus später. Gemerkt für
              diese Datei auf diesem Gerät.
            </p>
          )}
          <strong aria-live="polite">{delayLabel(delayMs)}</strong>
          <div className="untertitel-versatz">
            {STEPS.map((step) => (
              <Button
                key={step}
                size="small"
                disabled={burned}
                onClick={() => {
                  onDelay(delayMs + step);
                }}
              >
                {delayLabel(step)}
              </Button>
            ))}
            <Button
              size="small"
              kind="plain"
              disabled={burned || delayMs === 0}
              onClick={() => {
                onDelay(0);
              }}
            >
              Zurücksetzen
            </Button>
          </div>
        </div>
        {close}
      </Dialog>

      <Dialog
        open={panel === 'search'}
        onClose={onClose}
        title="Untertitel suchen"
        width={640}
      >
        <SubtitleSearch
          itemId={itemId}
          mediaId={mediaId}
          preferred={language}
          onLoaded={onLoaded}
        />
        {close}
      </Dialog>
    </>
  );
}
