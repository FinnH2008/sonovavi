import { useEffect, useRef } from 'react';

/**
 * Das Licht des Films fällt in den Raum: Ein winziges, weiches Abbild des
 * laufenden Bildes liegt hinter ihm und füllt die schwarzen Ränder.
 */
export function Ambient({ video }: { video: HTMLVideoElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const paint = (alpha: number) => {
      if (video.readyState < 2) return;
      context.globalAlpha = alpha;
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
      } catch {
        // Manche Decoder geben kein Bild heraus; dann bleibt es dunkel.
      }
    };
    // Langsames Überblenden, sonst flackert der Raum bei jedem Schnitt.
    const timer = setInterval(() => {
      if (!video.paused && !document.hidden) paint(0.2);
    }, 90);
    const now = () => {
      paint(0.8);
    };
    video.addEventListener('seeked', now);
    return () => {
      clearInterval(timer);
      video.removeEventListener('seeked', now);
    };
  }, [video]);
  return (
    <canvas
      ref={ref}
      className="raumlicht"
      width={32}
      height={18}
      aria-hidden="true"
    />
  );
}
