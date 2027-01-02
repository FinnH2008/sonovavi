import { useMutation } from '@tanstack/react-query';
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { api, ApiError } from '../lib/api.js';
import { Page } from '../shell/Shell.js';
import { Button } from '../ui/Button.js';
import { CodeField } from '../ui/CodeField.js';
import { Icon } from '../ui/Icon.js';
import { toast } from '../ui/toast.js';
import './verbinden.css';

const LENGTH = 6;
const EMPTY: readonly string[] = Array.from({ length: LENGTH }, () => '');

interface Connected {
  client: string;
  deviceName: string;
}

export default function Verbinden() {
  const [digits, setDigits] = useState(EMPTY);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const focusBox = (at: number) => {
    boxes.current[Math.max(0, Math.min(LENGTH - 1, at))]?.focus();
  };
  // Zweiter Faktor: Erst der Server weiß, ob es einen braucht.
  const [totp, setTotp] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const connect = useMutation({
    mutationFn: (code: string) =>
      api.post<Connected>('/quickconnect', {
        code,
        ...(totp && { totp }),
      }),
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'totp_required')
        setNeedsTotp(true);
      else if (!needsTotp) focusBox(0);
    },
  });

  const update = (next: readonly string[]) => {
    setDigits(next);
    if (connect.error) connect.reset();
    const code = next.join('');
    if (code.length === LENGTH && !connect.isPending) connect.mutate(code);
  };

  /** Schreibt eine oder mehrere Ziffern ab `at`; so klappt auch Einfügen. */
  const write = (at: number, text: string) => {
    const typed = text.replace(/\D/g, '');
    if (!typed) return;
    const start = typed.length >= LENGTH ? 0 : at;
    const next = [...digits];
    for (const [i, digit] of [...typed].slice(0, LENGTH - start).entries())
      next[start + i] = digit;
    update(next);
    focusBox(start + typed.length);
  };

  const onKeyDown = (at: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      event.preventDefault();
      const target = digits[at] ? at : Math.max(0, at - 1);
      const next = [...digits];
      next[target] = '';
      update(next);
      focusBox(target);
    } else if (event.key === 'ArrowLeft' && at > 0) {
      event.preventDefault();
      focusBox(at - 1);
    } else if (event.key === 'ArrowRight' && at < LENGTH - 1) {
      event.preventDefault();
      focusBox(at + 1);
    }
  };

  const onPaste = (at: number, event: ClipboardEvent) => {
    event.preventDefault();
    write(at, event.clipboardData.getData('text'));
  };

  const done = connect.data;
  return (
    <Page
      title="Gerät verbinden"
      lead="Zeigt eine App auf dem Fernseher oder Handy einen Code bei „Quick Connect“, gib ihn hier ein."
    >
      <div className="verbinden">
        {done ? (
          <div className="verbinden-fertig" role="status">
            <span className="verbinden-haken">
              <Icon name="check" size={34} />
            </span>
            <h2 className="breitwand entzerrt">Verbunden</h2>
            <p>
              <strong>{done.client}</strong> auf{' '}
              <strong>{done.deviceName}</strong> ist jetzt mit deinem Konto
              angemeldet.
            </p>
            <Button
              onClick={() => {
                connect.reset();
                setDigits(EMPTY);
                setTotp('');
                setNeedsTotp(false);
              }}
              autoFocus
            >
              Weiteres Gerät verbinden
            </Button>
          </div>
        ) : (
          <form
            className="verbinden-code"
            onSubmit={(event) => {
              event.preventDefault();
              const code = digits.join('');
              if (code.length === LENGTH) connect.mutate(code);
            }}
          >
            <div
              className="verbinden-felder"
              role="group"
              aria-label="Sechsstelliger Code"
              data-fehler={connect.error ? '' : undefined}
              data-reihe=""
            >
              {digits.map((digit, i) => (
                <input
                  key={i}
                  ref={(element) => {
                    boxes.current[i] = element;
                  }}
                  value={digit}
                  inputMode="numeric"
                  pattern="\d*"
                  autoComplete={i === 0 ? 'one-time-code' : 'off'}
                  aria-label={`Ziffer ${String(i + 1)}`}
                  data-zuerst={i === 0 ? '' : undefined}
                  autoFocus={i === 0}
                  onFocus={(event) => {
                    event.target.select();
                  }}
                  onChange={(event) => {
                    // Beim Überschreiben steht die alte Ziffer noch daneben.
                    const value = event.target.value;
                    write(
                      i,
                      value.length === 2 && digit
                        ? value.replace(digit, '')
                        : value,
                    );
                  }}
                  onKeyDown={(event) => {
                    onKeyDown(i, event);
                  }}
                  onPaste={(event) => {
                    onPaste(i, event);
                  }}
                />
              ))}
            </div>
            <p className="verbinden-fehler" role="alert">
              {connect.error?.message}
            </p>
            {needsTotp && <CodeField value={totp} onChange={setTotp} />}
            <Button
              type="submit"
              kind="primary"
              size="large"
              disabled={digits.some((d) => !d) || connect.isPending}
            >
              {connect.isPending ? 'Verbinde …' : 'Gerät verbinden'}
            </Button>
          </form>
        )}
        <HowTo />
      </div>
    </Page>
  );
}

function HowTo() {
  const address = window.location.origin;
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  const field = useRef<HTMLParagraphElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, 2500);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copy = async () => {
    try {
      // Ohne HTTPS gibt es die Zwischenablage im Browser nicht.
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      if (field.current)
        window.getSelection()?.selectAllChildren(field.current);
      toast('Die Adresse ist markiert, du kannst sie jetzt kopieren.');
    }
  };

  return (
    <section className="verbinden-hilfe">
      <h2>So verbindest du eine App</h2>
      <p>
        Sonovavi arbeitet mit Apps für Jellyfin zusammen, zum Beispiel Swiftfin
        auf Apple TV und iPhone, „Jellyfin for Android TV“ auf dem Fernseher
        oder „Jellyfin“ auf dem Android-Handy.
      </p>
      <p>Gib in der App diese Serveradresse ein:</p>
      <div className="verbinden-adresse">
        <p ref={field}>{address}</p>
        <Button
          icon={copied ? 'check' : 'link'}
          onClick={() => {
            void copy();
          }}
        >
          {copied ? 'Kopiert' : 'Kopieren'}
        </Button>
      </div>
      {local && (
        <p className="verbinden-warnung">
          „localhost“ gilt nur auf diesem Rechner. Andere Geräte brauchen seine
          Adresse im Netz, etwa http://192.168.1.20:8096.
        </p>
      )}
      <p>
        Ohne eigene Domain läuft der Server auf Port 8096. Wähle dann in der App
        „Quick Connect“ und tippe den angezeigten Code oben ein. Bietet die App
        das nicht an, melde dich mit Name und Passwort an.
      </p>
    </section>
  );
}
