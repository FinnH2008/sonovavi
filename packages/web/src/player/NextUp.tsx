import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { sized } from '../lib/api.js';
import { episodeLabel } from '../lib/format.js';
import type { QueueItem } from '../lib/queue.js';
import { Button } from '../ui/Button.js';

/** Die nächste Folge oder der nächste Titel der Liste schiebt sich herein. */
export function NextUp({
  item,
  from,
  auto,
  ended,
  onPlay,
  onTimeout,
}: {
  item: QueueItem;
  /** Aus welcher Liste, und die wievielte Stelle. */
  from?: string;
  auto: boolean;
  ended: boolean;
  onPlay: () => void;
  /** Der Countdown ist abgelaufen. */
  onTimeout: () => void;
}) {
  const [closed, setClosed] = useState(false);
  const [left, setLeft] = useState(12);
  const counting = (auto || ended) && !closed;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => {
      setLeft((value) => value - 1);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [counting]);
  useEffect(() => {
    if (left === 0) onTimeout();
  }, [left, onTimeout]);
  if (closed) return null;
  const image = item.images.thumb ?? item.images.backdrop ?? item.images.poster;
  return (
    <motion.aside
      className="karte-naechste"
      initial={{ opacity: 0, x: 60 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: 'spring', stiffness: 260, damping: 30 }}
    >
      {image && <img src={sized(image.url, 360)} alt="" />}
      <div>
        <p>Als Nächstes {episodeLabel(item)}</p>
        <strong>{item.title}</strong>
        {from && <p>{[item.seriesTitle, from].filter(Boolean).join(' · ')}</p>}
        <div>
          <Button size="small" kind="primary" icon="play" onClick={onPlay}>
            {counting ? `In ${String(Math.max(0, left))} s` : 'Abspielen'}
          </Button>
          <Button
            size="small"
            onClick={() => {
              setClosed(true);
            }}
          >
            Abspann ansehen
          </Button>
        </div>
      </div>
      {counting && (
        <span
          className="karte-naechste-zeit"
          style={{ transform: `scaleX(${String(1 - left / 12)})` }}
        />
      )}
    </motion.aside>
  );
}
