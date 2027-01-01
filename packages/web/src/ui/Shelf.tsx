import type { CardItem } from '@sonovavi/core/browser';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from '../lib/router.js';
import { Button } from './Button.js';
import { Card } from './Card.js';
import { Icon } from './Icon.js';

/** Waagerechte Reihe mit Überschrift, Pfeilen und sanftem Rollen. */
export function Row({
  title,
  href,
  children,
  className = '',
}: {
  title?: ReactNode;
  href?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const element = track.current;
    if (!element) return;
    const start = element.scrollLeft < 8;
    const end =
      element.scrollLeft + element.clientWidth > element.scrollWidth - 8;
    setEdges((now) =>
      now.start === start && now.end === end ? now : { start, end },
    );
  }, []);
  useEffect(() => {
    measure();
    const element = track.current;
    if (!element) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [measure, children]);

  const page = (sign: number) => {
    const element = track.current;
    element?.scrollBy({
      left: sign * element.clientWidth * 0.8,
      behavior: 'smooth',
    });
  };

  return (
    <section className={`reihe ${className}`} data-anker="">
      {title !== undefined && (
        <header className="reihe-kopf">
          <h2>{title}</h2>
          {href && (
            <Link to={href}>
              Alle zeigen <Icon name="next" size={15} />
            </Link>
          )}
        </header>
      )}
      <div ref={track} className="reihe-bahn" data-reihe="" onScroll={measure}>
        {children}
      </div>
      <button
        type="button"
        tabIndex={-1}
        className="reihe-pfeil"
        data-seite="links"
        hidden={edges.start}
        aria-label="Zurückblättern"
        onClick={() => {
          page(-1);
        }}
      >
        <Icon name="back" />
      </button>
      <button
        type="button"
        tabIndex={-1}
        className="reihe-pfeil"
        data-seite="rechts"
        hidden={edges.end}
        aria-label="Weiterblättern"
        onClick={() => {
          page(1);
        }}
      >
        <Icon name="next" />
      </button>
    </section>
  );
}

export function Shelf({
  id,
  title,
  shape,
  items,
  href,
  stage = false,
  plays = false,
  remove,
}: {
  id: string;
  title: string;
  shape: 'poster' | 'wide';
  items: readonly CardItem[];
  href?: string | undefined;
  stage?: boolean;
  plays?: boolean;
  /** Gibt jeder Karte einen Knopf, der sie aus der Reihe nimmt. */
  remove?: ((item: CardItem) => void) | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <Row title={title} href={href}>
      {items.map((item, index) => {
        const card = (
          <Card
            key={item.id}
            item={item}
            shape={shape}
            slot={id}
            index={index}
            stage={stage}
            plays={plays}
          />
        );
        if (!remove) return card;
        return (
          <div key={item.id} className="karte-halter">
            {card}
            <Button
              kind="plain"
              size="small"
              icon="close"
              className="karte-weg"
              aria-label={`„${item.seriesTitle ?? item.title}“ aus Weiterschauen entfernen`}
              onClick={(event) => {
                // Der Platz der Fernbedienung wandert zur Nachbarkarte.
                const box = event.currentTarget.parentElement;
                (box?.nextElementSibling ?? box?.previousElementSibling)
                  ?.querySelector('a')
                  ?.focus({ preventScroll: true });
                remove(item);
              }}
            >
              Entfernen
            </Button>
          </div>
        );
      })}
    </Row>
  );
}
