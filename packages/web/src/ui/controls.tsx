import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../lib/focus.js';
import './controls.css';

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <label className="feld" data-fehler={error ? '' : undefined}>
      <span>{label}</span>
      {children}
      {error ? (
        <span className="feld-fehler" role="alert">
          {error}
        </span>
      ) : (
        hint && <small>{hint}</small>
      )}
    </label>
  );
}

export function Switch({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="schalter"
      disabled={disabled}
      onClick={() => {
        onChange(!checked);
      }}
    >
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <span className="schalter-bahn" />
    </button>
  );
}

export function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="wahl" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => {
            onChange(option.value);
          }}
        >
          {option.value === value && (
            <motion.span
              className="wahl-marke"
              layoutId={id}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            />
          )}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

function useReturnFocus(open: boolean, layer: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    const target =
      layer.current?.querySelector<HTMLElement>('[autofocus], [data-zuerst]') ??
      layer.current?.querySelector<HTMLElement>('input, button, a[href]');
    target?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, [open, layer]);
}

/** Im Vollbild ist nur sichtbar, was im Vollbildelement selbst steckt. */
const overlayHost = () => document.fullscreenElement ?? document.body;

export function Dialog({
  open,
  onClose,
  title,
  children,
  width,
  clear,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
  /** Ohne Abdunkeln, an den Rand gerückt: Das Bild dahinter bleibt sichtbar. */
  clear?: 'top' | 'bottom';
}) {
  const layer = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    onClose();
    return true;
  }, [onClose]);
  useBackHandler(close, open);
  useReturnFocus(open, layer);
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={layer}
          className="dialog-grund"
          data-frei={clear}
          data-ebene=""
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            style={width ? { '--dialog-breite': `${String(width)}px` } : {}}
            initial={{ y: 34, scaleX: 0.9, opacity: 0 }}
            animate={{ y: 0, scaleX: 1, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
          >
            <h2>{title}</h2>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    overlayHost(),
  );
}

export interface MenuEntry {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  checked?: boolean;
  danger?: boolean;
  /** Trennlinie darüber. */
  separated?: boolean;
}

export function Menu({
  trigger,
  entries,
  label,
}: {
  trigger: (props: {
    ref: RefObject<HTMLButtonElement | null>;
    onClick: () => void;
    'aria-expanded': boolean;
    'aria-haspopup': 'menu';
  }) => ReactNode;
  entries: readonly MenuEntry[];
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const close = useCallback(() => {
    setOpen(false);
    return true;
  }, []);
  useBackHandler(close, open);
  useReturnFocus(open, layer);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !layer.current) return;
    const box = anchor.current.getBoundingClientRect();
    // offset* statt der gemessenen Lage: Die Öffnung läuft noch.
    const width = layer.current.offsetWidth;
    const height = layer.current.offsetHeight;
    const below = box.bottom + 10;
    setPlace({
      left: Math.max(12, Math.min(box.left, window.innerWidth - width - 12)),
      top:
        below + height > window.innerHeight - 12
          ? Math.max(12, box.top - height - 10)
          : below,
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !layer.current?.contains(target) &&
        !anchor.current?.contains(target)
      )
        setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <>
      {trigger({
        ref: anchor,
        onClick: () => {
          setOpen((now) => !now);
        },
        'aria-expanded': open,
        'aria-haspopup': 'menu',
      })}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={layer}
              className="menue"
              role="menu"
              aria-label={label}
              data-ebene=""
              style={place}
              initial={{ opacity: 0, scale: 0.94, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 520, damping: 36 }}
            >
              {entries.map((entry) => (
                <div key={entry.label} role="none">
                  {entry.separated && <hr />}
                  <button
                    type="button"
                    role={
                      entry.checked === undefined ? 'menuitem' : 'menuitemradio'
                    }
                    aria-checked={entry.checked}
                    data-art={entry.danger ? 'danger' : undefined}
                    onClick={() => {
                      setOpen(false);
                      entry.onSelect();
                    }}
                  >
                    {entry.icon}
                    {entry.label}
                  </button>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        overlayHost(),
      )}
    </>
  );
}
