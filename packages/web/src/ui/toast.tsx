import { AnimatePresence, motion } from 'motion/react';
import { useSyncExternalStore } from 'react';

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'fehler';
  action?: { label: string; run: () => void };
}

let toasts: readonly Toast[] = [];
let counter = 0;
const subscribers = new Set<() => void>();
const set = (next: readonly Toast[]) => {
  toasts = next;
  for (const notify of subscribers) notify();
};
const drop = (id: number) => {
  set(toasts.filter((toast) => toast.id !== id));
};

export function toast(
  text: string,
  options: Partial<Pick<Toast, 'kind' | 'action'>> = {},
): void {
  counter += 1;
  const id = counter;
  set([...toasts.slice(-2), { id, text, kind: 'info', ...options }]);
  setTimeout(
    () => {
      drop(id);
    },
    options.action ? 7000 : 4200,
  );
}

export function toastError(error: unknown): void {
  toast(
    error instanceof Error ? error.message : 'Da ist etwas schiefgegangen.',
    { kind: 'fehler' },
  );
}

export function Toasts() {
  const list = useSyncExternalStore(
    (notify) => {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
    () => toasts,
  );
  return (
    <div className="meldungen" aria-live="polite">
      <AnimatePresence>
        {list.map((entry) => (
          <motion.div
            key={entry.id}
            layout
            className="meldung"
            data-art={entry.kind}
            initial={{ opacity: 0, y: 24, scaleX: 0.7 }}
            animate={{ opacity: 1, y: 0, scaleX: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          >
            {entry.text}
            {entry.action && (
              <button
                type="button"
                onClick={() => {
                  entry.action?.run();
                  drop(entry.id);
                }}
              >
                {entry.action.label}
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
