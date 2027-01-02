import { Field } from './controls.js';

/** Eingabe für den zweiten Faktor: App-Code oder Wiederherstellungscode. */
export function CodeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
}) {
  return (
    <Field
      label="Code"
      hint="Aus deiner Authenticator-App, oder ein Wiederherstellungscode."
      error={error}
    >
      <input
        value={value}
        required
        autoFocus
        maxLength={40}
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </Field>
  );
}
