import type { ApiChannel, ApiLiveTicket } from '@sonovavi/core/browser';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { clock } from '../lib/format.js';
import { goBack } from '../lib/router.js';
import { Button } from '../ui/Button.js';
import './livetv.css';

/** Abschalten gibt den Tuner sofort frei, auch beim Schließen des Fensters. */
function leave(url: string) {
  void fetch(url.replace(/\/index\.m3u8$/, ''), {
    method: 'DELETE',
    keepalive: true,
  }).catch(() => undefined);
}

export default function LiveSender({ id = '' }: Record<string, string>) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(true);
  const { data } = useQuery({
    queryKey: ['livetv', 'channels'],
    queryFn: () => api.get<ApiChannel[]>('/livetv/channels'),
    refetchInterval: 60_000,
  });
  const channel = data?.find((entry) => entry.id === id);

  useEffect(() => {
    if (!video) return;
    let stopped = false;
    let url: string | undefined;
    let destroy: (() => void) | undefined;
    setError(undefined);
    setWaiting(true);
    const fail = (text: string) => {
      if (!stopped) setError(text);
    };
    const onError = () => {
      fail('Die Wiedergabe ist abgebrochen.');
    };
    const play = () => {
      void video.play().catch(() => undefined);
    };

    const attach = async (source: string) => {
      // Wie im Player: Chrome meldet HLS als abspielbar, scheitert aber daran.
      // Safaris eigenes HLS bleibt für AirPlay.
      const native =
        video.canPlayType('application/vnd.apple.mpegurl') !== '' &&
        (typeof MediaSource === 'undefined' ||
          'WebKitPlaybackTargetAvailabilityEvent' in window);
      if (native) {
        video.src = source;
        video.addEventListener('error', onError);
        play();
        return;
      }
      const { default: Hls } = await import('hls.js');
      if (stopped) return;
      const hls = new Hls({ liveSyncDurationCount: 3 });
      hls.on(Hls.Events.ERROR, (_event, info) => {
        if (info.fatal) fail('Die Wiedergabe ist abgebrochen.');
      });
      hls.on(Hls.Events.MANIFEST_PARSED, play);
      hls.loadSource(source);
      hls.attachMedia(video);
      destroy = () => {
        hls.destroy();
      };
    };

    api
      .post<ApiLiveTicket>(`/livetv/channels/${id}/watch`)
      .then((ticket) => {
        if (stopped) {
          leave(ticket.url);
          return;
        }
        url = ticket.url;
        return attach(ticket.url);
      })
      .catch((cause: unknown) => {
        fail(cause instanceof Error ? cause.message : 'Kein Empfang.');
      });

    const onHide = () => {
      if (url) leave(url);
    };
    // Aus dem Rücktaste-Speicher geholt, ist die Wiedergabe schon beendet.
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setAttempt((n) => n + 1);
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      stopped = true;
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
      video.removeEventListener('error', onError);
      destroy?.();
      video.removeAttribute('src');
      video.load();
      if (url) leave(url);
    };
  }, [video, id, attempt]);

  return (
    <div className="livetv-schirm" data-ebene="">
      <video
        ref={setVideo}
        controls
        playsInline
        autoPlay
        onPlaying={() => {
          setWaiting(false);
        }}
      />
      <header>
        <Button
          icon="back"
          onClick={() => {
            goBack();
          }}
          data-zuerst=""
        >
          Beenden
        </Button>
        <div>
          <strong>{channel?.name}</strong>
          {channel?.now && (
            <small>
              {channel.now.title} · bis {clock(channel.now.endMs)}
            </small>
          )}
        </div>
      </header>
      {(error !== undefined || waiting) && (
        <div className="livetv-meldung" role="status">
          <p>{error ?? 'Sender wird gesucht …'}</p>
          {error !== undefined && (
            <Button
              kind="primary"
              icon="refresh"
              onClick={() => {
                setAttempt((n) => n + 1);
              }}
            >
              Noch einmal versuchen
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
