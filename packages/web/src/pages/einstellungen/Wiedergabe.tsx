import type { Preferences, SubtitleMode } from '@sonovavi/core/browser';
import { castSupport } from '../../lib/cast.js';
import { languageName } from '../../lib/format.js';
import {
  usePreferences,
  useSavePreferences,
  useUser,
} from '../../lib/session.js';
import { Field, Switch } from '../../ui/controls.js';
import { Icon } from '../../ui/Icon.js';
import { toastError } from '../../ui/toast.js';
import { useSaveMe } from './sitzung.js';

const LANGUAGES = [
  'de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'da', 'sv', 'no', 'fi', 'pl',
  'cs', 'tr', 'ru', 'uk', 'el', 'ar', 'he', 'hi', 'zh', 'ja', 'ko',
]; // prettier-ignore

const CAST_HINTS = {
  https:
    'Zum Übertragen braucht Chrome eine sichere Verbindung. Diese Seite läuft über http; rufe Sonovavi über https auf, dann erscheint im Player das Cast-Zeichen.',
  browser: 'Übertragen geht mit Chrome oder Edge, nicht mit diesem Browser.',
  ready:
    'Sobald ein Gerät in der Nähe ist, erscheint im Player das Cast-Zeichen. Dafür lädt der Player einen Baustein von Google (gstatic.com).',
};

const MODES: { value: SubtitleMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Aus', hint: 'Du schaltest sie selbst ein.' },
  {
    value: 'smart',
    label: 'Bei fremder Sprache',
    hint: 'Nur, wenn der Ton nicht in deiner Sprache läuft.',
  },
  { value: 'always', label: 'Immer', hint: 'Auch wenn du alles verstehst.' },
  {
    value: 'forced',
    label: 'Nur Schilder und Einschübe',
    hint: 'Übersetzt, was im Film in fremder Sprache steht oder gesagt wird.',
  },
];

export function useSavePreference() {
  const save = useSavePreferences();
  return (change: Partial<Preferences>) => {
    save.mutate(change, { onError: toastError });
  };
}

function Language({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const codes =
    value && !LANGUAGES.includes(value) ? [value, ...LANGUAGES] : LANGUAGES;
  return (
    <Field label={label}>
      <select
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.target.value || null);
        }}
      >
        <option value="">Keine Vorliebe</option>
        {codes.map((code) => (
          <option key={code} value={code}>
            {languageName(code)}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Wiedergabe() {
  const user = useUser();
  const preferences = usePreferences();
  const saveMe = useSaveMe();
  const save = useSavePreference();
  return (
    <>
      <section>
        <h2>Sprache</h2>
        <div className="einstellungen-paar">
          <Language
            label="Ton"
            value={user.audioLanguage}
            onChange={(audioLanguage) => {
              saveMe.mutate({ audioLanguage });
            }}
          />
          <Language
            label="Untertitel"
            value={user.subtitleLanguage}
            onChange={(subtitleLanguage) => {
              saveMe.mutate({ subtitleLanguage });
            }}
          />
        </div>
      </section>

      <section>
        <h2>Untertitel zeigen</h2>
        <div role="radiogroup" aria-label="Untertitel zeigen">
          {MODES.map((mode) => (
            <button
              key={mode.value}
              type="button"
              role="radio"
              aria-checked={user.subtitleMode === mode.value}
              className="einstellungen-option"
              onClick={() => {
                saveMe.mutate({ subtitleMode: mode.value });
              }}
            >
              <span>
                <strong>{mode.label}</strong>
                <small>{mode.hint}</small>
              </span>
              <Icon name="check" size={22} />
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2>Klang</h2>
        <Switch
          label="Dialoge anheben"
          hint="Gesprochenes tritt vor Musik und Effekte. Der Server wandelt den Ton dafür um."
          checked={preferences.dialogBoost}
          onChange={(dialogBoost) => {
            save({ dialogBoost });
          }}
        />
        <Switch
          label="Lautstärke angleichen"
          hint="Leise und laute Titel klingen ähnlich laut. Gilt in der Web-App; der Server wandelt den Ton um."
          checked={preferences.normalizeVolume}
          onChange={(normalizeVolume) => {
            save({ normalizeVolume });
          }}
        />
      </section>

      <section>
        <h2>Chromecast</h2>
        <p>{CAST_HINTS[castSupport(window)]}</p>
      </section>

      <section>
        <h2>Beim Schauen</h2>
        <Switch
          label="Nächste Folge von selbst starten"
          checked={preferences.autoplayNext}
          onChange={(autoplayNext) => {
            save({ autoplayNext });
          }}
        />
        <Switch
          label="Vorspann von Serien überspringen"
          hint="Ohne Nachfrage, sobald er erkannt ist."
          checked={preferences.autoSkipIntro}
          onChange={(autoSkipIntro) => {
            save({ autoSkipIntro });
          }}
        />
        <Switch
          label="Raumlicht"
          hint="Die Farben des Bildes leuchten über den Rand der Leinwand hinaus."
          checked={preferences.ambientLight}
          onChange={(ambientLight) => {
            save({ ambientLight });
          }}
        />
        <Switch
          label="Weniger Bewegung"
          hint="Blenden und Animationen in der App fallen weg."
          checked={preferences.reduceMotion}
          onChange={(reduceMotion) => {
            save({ reduceMotion });
          }}
        />
      </section>
    </>
  );
}
