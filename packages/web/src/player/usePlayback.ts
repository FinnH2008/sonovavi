import type {
  PlayRequest,
  PlayTicket,
  ServerEvent,
} from '@sonovavi/core/browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useServerEvent } from '../lib/session.js';
import { capabilities } from './capabilities.js';

/**
 * Holt eine Vorstellung vom Server und hängt sie an das Videoelement. Ein
 * Wechsel von Tonspur, Fassung oder Güte ist eine neue Vorstellung an
 * derselben Stelle.
 */
export function usePlayback(
  video: HTMLVideoElement | null,
  itemId: string,
  initial: Partial<PlayRequest>,
) {
  const [ticket, setTicket] = useState<PlayTicket>();
  const [error, setError] = useState<string>();
  const request = useRef<Partial<PlayRequest>>(initial);
  const attached = useRef<() => void>(undefined);
  const wantsPlay = useRef(false);
  const open = useRef<PlayTicket>(undefined);
  /** Nur die jüngste Anfrage zählt, etwa beim raschen Springen. */
  const latest = useRef(0);
  /** Von der Verwaltung beendet, mit ihrer Nachricht. */
  const [stopped, setStopped] = useState<{ message?: string }>();

  const halt = useCallback(
    (reason: { message?: string }) => {
      wantsPlay.current = false;
      video?.pause();
      attached.current?.();
      setStopped(reason);
    },
    [video],
  );
  useServerEvent(
    useCallback(
      (event: ServerEvent) => {
        if (
          event.type === 'stopped' &&
          event.sessionId === open.current?.sessionId
        )
          halt(event);
      },
      [halt],
    ),
  );

  const load = useCallback(
    async (change: Partial<PlayRequest> = {}) => {
      request.current = { ...request.current, ...change };
      setError(undefined);
      setStopped(undefined);
      const turn = (latest.current += 1);
      try {
        const next = await api.post<PlayTicket>(`/play/${itemId}`, {
          capabilities: capabilities(),
          ...request.current,
        });
        if (turn !== latest.current) return;
        open.current = next;
        // Spurnummern gelten je Datei: bei mehreren Teilen die gelieferten merken.
        if (next.parts) {
          const { audioIndex, subtitleIndex } = request.current;
          request.current = {
            ...request.current,
            fileId: next.file.id,
            ...(audioIndex !== undefined &&
              next.audioIndex !== undefined && { audioIndex: next.audioIndex }),
            ...(subtitleIndex !== undefined &&
              next.subtitleIndex !== undefined && {
                subtitleIndex: next.subtitleIndex,
              }),
          };
        }
        setTicket(next);
      } catch (cause) {
        if (turn !== latest.current) return;
        setError(
          cause instanceof Error
            ? cause.message
            : 'Der Film ließ sich nicht starten.',
        );
      }
    },
    [itemId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!video || !ticket) return;
    let stopped = false;
    const seekToStart = () => {
      if (ticket.startMs > 0) video.currentTime = ticket.startMs / 1000;
      if (wantsPlay.current) void video.play().catch(() => undefined);
    };
    const fail = (text: string) => {
      if (!stopped) setError(text);
    };
    const onError = () => {
      // Direkt abspielen kann trotz Zusage scheitern: Dann wandelt der Server.
      if (ticket.method === 'direct' && !request.current.maxBitrate) {
        void load({
          startMs:
            (ticket.offsetMs ?? 0) +
            (Math.round(video.currentTime * 1000) || ticket.startMs),
          maxBitrate: 20_000_000,
          maxHeight: 1080,
        });
        return;
      }
      fail('Der Browser kann diese Datei nicht abspielen.');
    };

    let destroy: (() => void) | undefined;
    // AirPlay braucht Safaris eigenes HLS; mit hls.js bliebe der Fernseher leer.
    const native =
      video.canPlayType('application/vnd.apple.mpegurl') !== '' &&
      (typeof MediaSource === 'undefined' ||
        'WebKitPlaybackTargetAvailabilityEvent' in window);
    if (!ticket.isHls || native) {
      video.src = ticket.url;
      video.addEventListener('loadedmetadata', seekToStart, { once: true });
      video.addEventListener('error', onError);
    } else {
      void import('hls.js').then(({ default: Hls }) => {
        if (stopped) return;
        const hls = new Hls({
          startPosition: ticket.startMs / 1000,
          maxBufferLength: 40,
          backBufferLength: 60,
          // Der Server rechnet Segmente erst auf Anfrage; das darf dauern.
          fragLoadingTimeOut: 60_000,
        });
        let recovered = false;
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            hls.recoverMediaError();
          } else fail('Die Wiedergabe ist abgebrochen.');
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (wantsPlay.current) void video.play().catch(() => undefined);
        });
        hls.loadSource(ticket.url);
        hls.attachMedia(video);
        destroy = () => {
          hls.destroy();
        };
      });
    }
    attached.current = () => {
      stopped = true;
      destroy?.();
      video.removeEventListener('loadedmetadata', seekToStart);
      video.removeEventListener('error', onError);
      video.removeAttribute('src');
      video.load();
    };
    return () => {
      attached.current?.();
      attached.current = undefined;
    };
  }, [video, ticket, load]);

  /** Stand melden; beim Verlassen per Beacon, das überlebt das Schließen. */
  useEffect(() => {
    if (!video || !ticket) return;
    const path = `/api/play/session/${ticket.sessionId}`;
    let begun = false;
    // Beim Wechsel ist die Quelle schon entfernt, dann zählt die letzte Stelle.
    let last = 0;
    const track = () => {
      if (video.readyState > 0) last = video.currentTime;
    };
    const body = () => ({
      positionMs: Math.round(
        (video.readyState > 0 ? video.currentTime : last) * 1000,
      ),
      paused: video.paused,
      ...(ticket.audioIndex !== undefined && { audioIndex: ticket.audioIndex }),
    });
    const send = () => {
      if (!begun) return;
      api
        .post<{ stopped?: { message?: string } }>(
          `/play/session/${ticket.sessionId}/progress`,
          body(),
        )
        // Falls das Ereignis unterwegs verloren ging.
        .then((result) => {
          if (result.stopped) halt(result.stopped);
        })
        .catch(() => undefined);
    };
    const onPlay = () => {
      begun = true;
      send();
    };
    const timer = setInterval(() => {
      if (!video.paused) send();
    }, 10_000);
    const stop = () => {
      navigator.sendBeacon(`${path}/stop`, JSON.stringify(body()));
    };
    video.addEventListener('timeupdate', track);
    video.addEventListener('playing', onPlay);
    video.addEventListener('pause', send);
    video.addEventListener('seeked', send);
    window.addEventListener('pagehide', stop);
    return () => {
      clearInterval(timer);
      video.removeEventListener('timeupdate', track);
      video.removeEventListener('playing', onPlay);
      video.removeEventListener('pause', send);
      video.removeEventListener('seeked', send);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [video, ticket, halt]);

  const start = useCallback(() => {
    wantsPlay.current = true;
    return video?.play().catch(() => undefined);
  }, [video]);

  /** Eine Wahl, die ohne neue Vorstellung gilt, beim nächsten Laden behalten. */
  const remember = useCallback((change: Partial<PlayRequest>) => {
    request.current = { ...request.current, ...change };
  }, []);

  return { ticket, error, stopped, load, start, remember };
}
