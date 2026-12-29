import type { CardItem, QuoteResult } from '@sonovavi/core/browser';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { sized } from '../lib/api.js';
import { episodeLabel, plural, timecode } from '../lib/format.js';
import { useFilters, useHome } from '../lib/queries.js';
import { Link, useLocation, useSearchState } from '../lib/router.js';
import { Empty, Page } from '../shell/Shell.js';
import { useQuietStage } from '../stage/stage.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { Card } from '../ui/Card.js';
import { Icon } from '../ui/Icon.js';
import { Shelf, Row } from '../ui/Shelf.js';
import { Szenenbild } from '../ui/Szenenbild.js';
import { useDebounced, useSearch } from './Titelsuche.js';
import './suche.css';

export default function Suche() {
  const [q, setQ] = useSearchState('q');
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  const written = useRef(q);
  const settled = useDebounced(text.trim());
  const search = useSearch(settled);
  const data = settled ? search.data : undefined;
  useQuietStage(data?.items[0]?.colors ?? data?.quotes[0]?.item.colors);

  useEffect(() => {
    document.title = 'Suche · Sonovavi';
  }, []);
  useEffect(() => {
    if (settled === written.current) return;
    written.current = settled;
    setQ(settled || null);
  }, [settled, setQ]);
  // Zurück oder ein Verweis ändern die Adresse: Das Feld folgt ihr.
  useEffect(() => {
    if (q === written.current) return;
    written.current = q;
    setText(q);
  }, [q]);
  // Die App setzt den Fokus nach Seitenwechseln auf den Inhalt, auch beim
  // ersten Schreiben in die Adresse nach dem Zurückgehen; das Feld holt ihn wieder.
  const { back } = useLocation();
  const wasBack = useRef<boolean>(undefined);
  useEffect(() => {
    const arrived = wasBack.current === undefined;
    wasBack.current = back;
    if (back) return;
    const frame = requestAnimationFrame(() => {
      if (arrived || document.activeElement?.id === 'inhalt')
        input.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [back]);

  const empty =
    data && !data.items.length && !data.people.length && !data.quotes.length;
  const stale = text.trim() !== settled || search.isPlaceholderData;

  return (
    <Page>
      <h1 className="sr-only">Suche</h1>
      <div className="suche-feld">
        <Icon name="search" size={34} />
        <input
          ref={input}
          type="search"
          className="breitwand"
          value={text}
          aria-label="Titel, Menschen oder ein Satz aus einem Film"
          placeholder="Was suchst du?"
          autoComplete="off"
          enterKeyHint="search"
          data-zuerst=""
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        {text && (
          <Button
            kind="plain"
            icon="close"
            aria-label="Eingabe löschen"
            onClick={() => {
              setText('');
              input.current?.focus();
            }}
          />
        )}
      </div>

      {!text.trim() ? (
        <Ideas
          onPick={(value) => {
            setText(value);
          }}
        />
      ) : search.error ? (
        <Empty
          icon="refresh"
          title="Die Suche antwortet nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                void search.refetch();
              }}
            >
              Noch einmal versuchen
            </Button>
          }
        >
          {search.error.message}
        </Empty>
      ) : empty && !stale ? (
        <Empty icon="search" title={`Nichts zu „${settled}“`}>
          Weder ein Titel noch ein Name noch ein gesprochener Satz. Vielleicht
          reicht ein Teil davon.
        </Empty>
      ) : (
        data && (
          <div className="suche-ergebnis" data-alt={stale ? '' : undefined}>
            <Titles items={data.items} />
            {data.people.length > 0 && (
              <Row title="Menschen" className="suche-menschen">
                {data.people.map((person) => (
                  <Link
                    key={person.id}
                    to={`/person/${person.id}`}
                    className="suche-mensch"
                  >
                    <span className="suche-portrait">
                      {person.image ? (
                        <img
                          src={sized(person.image, 120)}
                          alt=""
                          loading="lazy"
                        />
                      ) : (
                        <span className="breitwand">
                          {person.name.slice(0, 1)}
                        </span>
                      )}
                    </span>
                    <strong>{person.name}</strong>
                    <span>{plural(person.count, 'Titel', 'Titel')}</span>
                  </Link>
                ))}
              </Row>
            )}
            {data.quotes.length > 0 && (
              <section className="zitate">
                <h2>Zitate</h2>
                <ul>
                  {data.quotes.map((quote, index) => (
                    <li
                      key={`${quote.fileId}-${String(quote.startMs)}`}
                      className="taucht-auf"
                      style={{ '--i': Math.min(index, 8) }}
                    >
                      <Quote quote={quote} query={settled} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )
      )}
    </Page>
  );
}

function Titles({ items }: { items: CardItem[] }) {
  const main = items.filter((item) => item.type !== 'episode');
  const episodes = items.filter((item) => item.type === 'episode');
  return (
    <>
      <Shelf id="suche-titel" title="Titel" shape="poster" items={main} />
      <Shelf id="suche-folgen" title="Folgen" shape="wide" items={episodes} />
    </>
  );
}

const fold = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Hebt die gesuchten Wörter hervor, ohne Rücksicht auf Akzente. */
function Marked({ text, query }: { text: string; query: string }) {
  const terms = fold(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  return (
    <>
      {text.split(/([\p{L}\p{M}\p{N}]+)/u).map((part, index) => {
        const word = fold(part);
        const term = terms.find((entry) => word.startsWith(entry));
        if (!term || index % 2 === 0) return part;
        return (
          <span key={`${String(index)}${part}`}>
            <mark>{part.slice(0, term.length)}</mark>
            {part.slice(term.length)}
          </span>
        );
      })}
    </>
  );
}

function Quote({ quote, query }: { quote: QuoteResult; query: string }) {
  const { item, trickplay } = quote;
  const frame = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => {
      observer.disconnect();
    };
  }, []);
  const still = item.images.thumb ?? item.images.backdrop;
  const name =
    item.type === 'episode'
      ? [item.seriesTitle, episodeLabel(item), item.title]
          .filter(Boolean)
          .join(' · ')
      : item.title;
  const from = Math.max(0, Math.floor(quote.startMs / 1000) - 2);
  return (
    <Link to={`/abspielen/${item.id}?ab=${String(from)}`} className="zitat">
      <span
        ref={frame}
        className="zitat-bild"
        style={{
          background: item.colors[0],
          // Breitwandfilme haben flachere Vorschaubilder als 16:9.
          ...(trickplay && {
            aspectRatio: trickplay.width / trickplay.height,
          }),
        }}
      >
        {trickplay && width > 0 ? (
          <Szenenbild
            trickplay={trickplay}
            timeMs={quote.startMs}
            width={width}
          />
        ) : (
          !trickplay && still && <img src={sized(still.url, 420)} alt="" />
        )}
        <span className="zitat-start">
          <Icon name="play" size={20} />
        </span>
      </span>
      <span className="zitat-text">
        <q>
          <Marked text={quote.text.replace(/\s+/g, ' ')} query={query} />
        </q>
        <span>
          {name}, bei {timecode(quote.startMs)}
        </span>
      </span>
    </Link>
  );
}

function Ideas({ onPick }: { onPick: (value: string) => void }) {
  const home = useHome();
  const filters = useFilters({});
  const titles = [
    ...new Map(
      (home.data?.shelves ?? [])
        .flatMap((shelf) => shelf.items)
        .filter((item) => item.type === 'movie' || item.type === 'series')
        .map((item) => [item.id, item]),
    ).values(),
  ].slice(0, 6);
  const genres = [...(filters.data?.genres ?? [])]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return (
    <div className="ideen">
      <p>
        Titel und Namen findest du hier, und auch Sätze, die im Film gesprochen
        werden: Tippe ein, woran du dich erinnerst, und du landest genau an der
        Stelle.
      </p>
      {titles.length > 0 && (
        <div className="ideen-reihe">
          <h2>Zum Ausprobieren</h2>
          <ul>
            {titles.slice(0, 3).map((item) => (
              <li key={item.id}>
                <Button
                  onClick={() => {
                    onPick(item.title);
                  }}
                >
                  {item.title}
                </Button>
              </li>
            ))}
            {genres.map((genre) => (
              <li key={genre.id}>
                <ButtonLink to={`/filme?genre=${genre.id}`} icon="film">
                  {genre.name}
                </ButtonLink>
              </li>
            ))}
          </ul>
        </div>
      )}
      {titles.length > 3 && (
        <ul className="ideen-plakate" aria-label="Aus deiner Mediathek">
          {titles.map((item) => (
            <li key={item.id}>
              <Card item={item} shape="poster" slot="suche-ideen" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
