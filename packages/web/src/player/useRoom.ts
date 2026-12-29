import type { Room, ServerEvent } from '@sonovavi/core/browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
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
) {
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
      if (Math.abs(video.currentTime - wanted) > 0.8)
        video.currentTime = wanted;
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
    api
      .post<Room>(`/rooms/${code}/join`)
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
      navigator.sendBeacon(`/api/rooms/${code}/leave`, '{}');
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
      const positionMs = Math.round(video.currentTime * 1000);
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
      const drift = target(now) - video.currentTime;
      if (Math.abs(drift) > 2.5) {
        applying.current = Date.now() + 700;
        video.currentTime = target(now);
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

  const react = (emoji: string) => {
    if (code)
      api.post(`/rooms/${code}/reaction`, { emoji }).catch(() => undefined);
  };
  return { room, reactions, react };
}
