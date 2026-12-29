import type { FastifyBaseLogger } from 'fastify';
import type { ServerEvent } from '@sonovavi/core';
import type { EventHub } from './context.js';

export function createEventHub(log?: FastifyBaseLogger): EventHub {
  const listeners = new Set<(event: ServerEvent) => void>();
  return {
    emit(event) {
      for (const listener of listeners) {
        // Ein fehlerhafter Empfänger darf die anderen nicht mitreißen.
        try {
          listener(event);
        } catch (error) {
          log?.error({ err: error }, 'Ereignis konnte nicht zugestellt werden');
        }
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
