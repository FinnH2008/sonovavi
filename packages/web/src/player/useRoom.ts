import type { Room, ServerEvent } from '@sonovavi/core/browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { enterRoom, leaveRoom } from '../lib/rooms.js';
import { useServerEvent, useUser } from '../lib/session.js';

export interface Reaction {
  id: number;
  emoji: string;
  by: string;
}

/**
 * Gemeinsam schauen: Der Server kennt Stelle und Zustand mit Uhrzeit, jeder
 * Player rechnet daraus, wo er stehen müsste, und zieht unmerklich nach.
 */
export function useRoom(
  code: string | null,
  video: HTMLVideoElement | null,
  ready: boolean,
  /** Der Saal rechnet in der Zeit des ganzen Films, auch über Teile hinweg. */
  timeline: {
    position: () => number;
    seek: (seconds: number) => void;
  },
) {
  const film = useRef(timeline);
  film.current = timeline;
  const user = useUser();
  const [room, setRoom] = useState<Room>();
  const [reactions, setReactions] = useState<Reaction[]>([]);
  // Verzögerung und Uhrenabstand: Serverzeit = eigene Zeit + Versatz.
  const offset = useRef(0);
  const applying = useRef(0);
  const latest = useRef<Room>(undefined);
  const counter = useRef(0);

  const target = useCallback((now: Room) => {
    const elapsed = now.playing ? Date.now() + offset.current - now.at : 0;
    return (now.positionMs + Math.max(0, elapsed)) / 1000;
  }, []);

  const apply = useCallback(
    (next: Room) => {
      latest.current = next;
      if (!video || !ready) return;
      applying.current = Date.now() + 700;
      const wanted = target(next);
      if (Math.abs(film.current.position() - wanted) > 0.8)
        film.current.seek(wanted);
      if (next.playing && video.paused)
        void video.play().catch(() => undefined);
      if (!next.playing && !video.paused) video.pause();
    },
    [ready, target, video],
  );

  useEffect(() => {
    if (!code) return;
    const sent = Date.now();
    let left = false;
    enterRoom(code)
      .then((joined) => {
        if (left) return;
        const now = Date.now();
        // Steht der Saal, ist `at` alt; dann reicht die eigene Uhr.
        if (Math.abs(joined.at - now) < 3000)
          offset.current = joined.at - (sent + now) / 2;
        setRoom(joined);
        apply(joined);
      })
      .catch(() => undefined);
    return () => {
      left = true;
      leaveRoom(code);
    };
    // Beitreten hängt nur am Code, nicht am Zustand des Players.
  }, [code]);

  useEffect(() => {
    if (ready && latest.current) apply(latest.current);
    if (ready && code)
      api.post(`/rooms/${code}/ready`, { ready: true }).catch(() => undefined);
  }, [ready, code, apply]);

  useServerEvent(
    useCallback(
      (event: ServerEvent) => {
        if (event.type === 'room' && event.code === code && event.room) {
          setRoom(event.room);
          if (event.by !== user.id) apply(event.room);
          else latest.current = event.room;
        }
        if (event.type === 'reaction' && event.code === code) {
          counter.current += 1;
          const id = counter.current;
          setReactions((now) => [
            ...now.slice(-11),
            { id, emoji: event.emoji, by: event.by },
          ]);
          setTimeout(() => {
            setReactions((now) => now.filter((r) => r.id !== id));
          }, 3600);
        }
      },
      [apply, code, user.id],
    ),
  );

  // Eigene Bedienung an die anderen weitergeben.
  useEffect(() => {
    if (!code || !video || !ready) return;
    const tell = () => {
      if (Date.now() < applying.current) return;
      // Beim Wechsel zum nächsten Teil hält keiner für alle an.
      if (video.ended || video.readyState === 0) return;
      const positionMs = Math.round(film.current.position() * 1000);
      api
        .post(`/rooms/${code}/state`, { playing: !video.paused, positionMs })
        .catch(() => undefined);
    };
    video.addEventListener('play', tell);
    video.addEventListener('pause', tell);
    video.addEventListener('seeked', tell);
    // Kleine Abweichungen über das Tempo ausgleichen, ohne Sprung.
    const timer = setInterval(() => {
      const now = latest.current;
      if (!now?.playing || video.paused) return;
      const drift = target(now) - film.current.position();
      if (Math.abs(drift) > 2.5) {
        applying.current = Date.now() + 700;
        film.current.seek(target(now));
        video.playbackRate = 1;
      } else
        video.playbackRate =
          Math.abs(drift) < 0.12 ? 1 : 1 + Math.sign(drift) * 0.04;
    }, 1500);
    return () => {
      clearInterval(timer);
      video.playbackRate = 1;
      video.removeEventListener('play', tell);
      video.removeEventListener('pause', tell);
      video.removeEventListener('seeked', tell);
    };
  }, [code, ready, target, video]);

  /** Ein Sprung in einen anderen Teil, bevor dessen Datei geladen ist. */
  const jumped = useCallback(
    (positionMs: number) => {
      const now = latest.current;
      if (!code || !now) return;
      latest.current = {
        ...now,
        positionMs,
        at: Date.now() + offset.current,
      };
      api
        .post(`/rooms/${code}/state`, { playing: now.playing, positionMs })
        .catch(() => undefined);
    },
    [code],
  );

  const react = (emoji: string) => {
    if (code)
      api.post(`/rooms/${code}/reaction`, { emoji }).catch(() => undefined);
  };
  /** Nach dem Laden eines weiteren Teils wieder in den Takt. */
  const resync = useCallback(() => {
    if (latest.current) apply(latest.current);
  }, [apply]);

  return { room, reactions, react, jumped, resync };
}
