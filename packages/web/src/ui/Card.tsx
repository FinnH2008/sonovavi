import type { CardItem } from '@sonovavi/core/browser';
import {
  memo,
  useRef,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { sized } from '../lib/api.js';
import { duration, episodeLabel, progress, years } from '../lib/format.js';
import { Link, reducedMotion } from '../lib/router.js';
import { claimMorph, morphName } from '../lib/morph.js';
import { cancelPreview, previewOnStage } from '../stage/stage.js';
import { Icon } from './Icon.js';
import { Lichtspur } from './Lichtspur.js';
import './card.css';

interface Props {
  item: CardItem;
  shape: 'poster' | 'wide';
  /** Eindeutig je Reihe, damit die Blende das richtige Bild findet. */
  slot: string;
  index?: number;
  /** Stellt den Titel beim Verweilen auf die Leinwand. */
  stage?: boolean;
  /** Angefangenes startet sofort, alles andere öffnet die Titelseite. */
  plays?: boolean;
  first?: boolean;
  caption?: string;
}

export function hrefOf(item: CardItem): string {
  if (item.type === 'collection') return `/reihe/${item.id}`;
  if (item.type === 'episode' || item.type === 'season')
    return item.seriesId
      ? `/titel/${item.seriesId}?folge=${item.id}`
      : `/titel/${item.id}`;
  return `/titel/${item.id}`;
}

function titleOf(item: CardItem): string {
  return item.type === 'episode' && item.seriesTitle
    ? item.seriesTitle
    : item.title;
}

function captionOf(item: CardItem): string {
  if (item.type === 'episode')
    return [episodeLabel(item), item.title].filter(Boolean).join(' · ');
  if (item.type === 'series') return years(item);
  if (item.type === 'collection')
    return item.childCount ? `${String(item.childCount)} Filme` : '';
  return [years(item), duration(item.runtimeMs)].filter(Boolean).join(' · ');
}

/** Neigung zur Hand hin und Glanz, der ihr folgt. */
function tilt(element: HTMLElement, x: number, y: number): void {
  element.style.setProperty('--kipp-y', `${((x - 0.5) * 13).toFixed(2)}deg`);
  element.style.setProperty('--kipp-x', `${((0.5 - y) * 11).toFixed(2)}deg`);
  element.style.setProperty('--glanz-x', `${(x * 100).toFixed(1)}%`);
  element.style.setProperty('--glanz-y', `${(y * 100).toFixed(1)}%`);
}

export const Card = memo(function Card({
  item,
  shape,
  slot,
  index = 0,
  stage = false,
  plays = false,
  first = false,
  caption,
}: Props) {
  const ref = useRef<HTMLAnchorElement>(null);
  const seen = progress(item);
  const image =
    shape === 'poster'
      ? (item.images.poster ?? item.images.thumb ?? item.images.backdrop)
      : (item.images.thumb ?? item.images.backdrop ?? item.images.poster);
  const key = `${slot}:${item.id}`;
  const title = titleOf(item);

  const onPointerMove = (event: PointerEvent<HTMLAnchorElement>) => {
    if (event.pointerType !== 'mouse' || reducedMotion()) return;
    const box = event.currentTarget.getBoundingClientRect();
    tilt(
      event.currentTarget,
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    );
  };
  const show = () => {
    if (stage) previewOnStage(item);
  };
  const onFocus = (event: FocusEvent<HTMLAnchorElement>) => {
    // Mit der Fernbedienung gibt es keinen Zeiger: Die Karte richtet sich auf.
    if (event.currentTarget.matches(':focus-visible'))
      tilt(event.currentTarget, 0.5, 0.18);
    show();
  };
  const onClick = (event: MouseEvent) => {
    cancelPreview();
    if (!event.metaKey && !event.ctrlKey && ref.current)
      claimMorph(key, item.id, ref.current.querySelector('.karte-bild'));
  };

  return (
    <Link
      ref={ref}
      to={
        plays && item.type !== 'series' ? `/abspielen/${item.id}` : hrefOf(item)
      }
      className="karte"
      data-form={shape}
      data-schluessel={key}
      data-zuerst={first ? '' : undefined}
      style={{ '--i': Math.min(index, 12) }}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') show();
      }}
      onPointerLeave={(event) => {
        cancelPreview();
        tilt(event.currentTarget, 0.5, 0.5);
      }}
      onPointerMove={onPointerMove}
      onFocus={onFocus}
      onBlur={(event) => {
        cancelPreview();
        tilt(event.currentTarget, 0.5, 0.5);
      }}
      onClick={onClick}
      aria-label={[title, captionOf(item)].filter(Boolean).join(', ')}
    >
      <span
        className="karte-bild"
        style={{
          viewTransitionName: morphName(key),
          background: `linear-gradient(160deg, ${item.colors[1] ?? '#2a2530'}, ${item.colors[0] ?? '#141217'})`,
        }}
      >
        {image ? (
          <img
            src={sized(image.url, shape === 'poster' ? 260 : 420)}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
          />
        ) : (
          <span className="karte-ersatz breitwand">{title}</span>
        )}
        <span className="karte-glanz" />
        {item.badges.includes('4K') && <span className="karte-4k">4K</span>}
        {item.played && item.type !== 'series' && (
          <span className="karte-gesehen" title="Gesehen">
            <Icon name="check" size={15} />
          </span>
        )}
        {(item.unplayedCount ?? 0) > 0 && item.type === 'series' && (
          <span className="karte-offen">{item.unplayedCount}</span>
        )}
        {plays && (
          <span className="karte-start">
            <Icon name="play" size={22} />
          </span>
        )}
      </span>
      <Lichtspur
        light={item.light}
        className="karte-spur"
        {...(seen > 0 && { progress: seen })}
      />
      <span className="karte-text">
        <strong>{title}</strong>
        <span>{caption ?? captionOf(item)}</span>
      </span>
    </Link>
  );
});
