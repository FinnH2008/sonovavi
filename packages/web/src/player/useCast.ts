import { useCallback, useEffect, useState } from 'react';
import {
  castGlobals,
  loadCast,
  type CastContext,
  type CastSession,
} from '../lib/cast.js';

export interface Cast {
  context: CastContext | undefined;
  /** Mindestens ein Gerät ist in der Nähe. */
  available: boolean;
  session: CastSession | undefined;
  request: () => void;
  end: () => void;
}

/** Steht schon eine Verbindung, ist sie beim nächsten Titel sofort da. */
let ready: CastContext | undefined;

function read(context: CastContext | undefined) {
  const state = context?.getCastState();
  return {
    context,
    available: Boolean(state && state !== 'NO_DEVICES_AVAILABLE'),
    session:
      state === 'CONNECTED'
        ? (context?.getCurrentSession() ?? undefined)
        : undefined,
  };
}

export function useCast(): Cast {
  const [state, setState] = useState(() => read(ready));

  useEffect(() => {
    let gone = false;
    let off: (() => void) | undefined;
    void loadCast().then((context) => {
      if (gone || !context) return;
      ready = context;
      const update = () => {
        setState(read(context));
      };
      const types = castGlobals().cast.framework.CastContextEventType;
      const names = [types.CAST_STATE_CHANGED, types.SESSION_STATE_CHANGED];
      for (const name of names) context.addEventListener(name, update);
      off = () => {
        for (const name of names) context.removeEventListener(name, update);
      };
      update();
    });
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  const request = useCallback(() => {
    // Wer die Auswahl schließt, hat nichts falsch gemacht.
    void state.context?.requestSession().catch(() => undefined);
  }, [state.context]);
  const end = useCallback(() => {
    state.context?.endCurrentSession(true);
  }, [state.context]);

  return { ...state, request, end };
}
