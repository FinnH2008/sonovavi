import type {
  ApiCredit,
  ApiFile,
  CardItem,
  ItemDetail,
  Money,
  ShownRating,
} from '@sonovavi/core/browser';
import { groupRatings } from '@sonovavi/core/browser';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, sized } from '../lib/api.js';
import {
  bytes,
  clock,
  countryName,
  date,
  duration,
  episodeLabel,
  languageName,
  plural,
  progress,
  timecode,
  years,
} from '../lib/format.js';
import { cameFrom } from '../lib/morph.js';
import { useEpisodes, useItem, useMark } from '../lib/queries.js';
import { episodesOf } from '../lib/queue.js';
import {
  goBack,
  Link,
  navigate,
  useLocation,
  useSearchState,
} from '../lib/router.js';
import { useUser } from '../lib/session.js';
import { Empty } from '../shell/Shell.js';
import { backdropOf, setStage } from '../stage/stage.js';
import { AddToList } from '../ui/AddToList.js';
import { Button, ButtonLink } from '../ui/Button.js';
import { Download } from '../ui/Download.js';
import { PreTranscodeDialog } from '../ui/PreTranscode.js';
import { Choice, Menu, type MenuEntry } from '../ui/controls.js';
import { Icon } from '../ui/Icon.js';
import { Lichtspur } from '../ui/Lichtspur.js';
import { Lichtwelle } from '../ui/Lichtwelle.js';
import { PlayAll } from '../ui/PlayAll.js';
import { Row, Shelf } from '../ui/Shelf.js';
import { Stars } from '../ui/Stars.js';
import { toast, toastError } from '../ui/toast.js';
import { Certificate } from './Home.js';
import './titel.css';

export default function Titel({ id }: { id: string }) {
  const { data: item, error } = useItem(id);
  if (error)
    return (
      <div className="seite">
        <Empty
          icon="film"
          title="Diesen Titel gibt es hier nicht"
          action={
            <Button
              kind="primary"
              onClick={() => {
                goBack();
              }}
            >
              Zurück
            </Button>
          }
        >
          {error.message}
        </Empty>
      </div>
    );
  if (!item) return <div className="seite-laedt" />;
  return <Loaded key={item.id} item={item} />;
}

function Loaded({ item }: { item: ItemDetail }) {
  const user = useUser();
  const mark = useMark();
  const [showsAll, setShowsAll] = useState(false);
  const [listing, setListing] = useState(false);
  const [converting, setConverting] = useState(false);
  const logo = item.images.logo;
  const target = item.playTarget;
  const runs = item.type !== 'series' && item.type !== 'season';
  const rest = (item.runtimeMs ?? 0) - item.positionMs;
  const light = item.lightTrack;
  const trailer = item.extras.find((extra) => extra.extraKind === 'trailer');

  useEffect(() => {
    document.title = `${item.title} · Sonovavi`;
    setStage({ image: backdropOf(item), colors: item.colors, dim: 0 });
    const onScroll = () => {
      setStage({ dim: window.scrollY > window.innerHeight * 0.42 ? 0.78 : 0 });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, [item]);

  const makers = useMemo(() => byRole(item.credits), [item.credits]);
  const cast = item.credits.filter(
    (credit) => credit.kind === 'actor' || credit.kind === 'guest',
  );

  const refresh = async () => {
    try {
      await api.post(`/items/${item.id}/refresh`);
      toast('Angaben werden neu geholt.');
    } catch (error) {
      toastError(error);
    }
  };
  const share = async () => {
    try {
      const room = await api.post<{ code: string }>('/rooms', {
        itemId: target?.id ?? item.id,
      });
      navigate(`/saal/${room.code}`);
    } catch (error) {
      toastError(error);
    }
  };
  const more: MenuEntry[] = [
    {
      label: item.played ? 'Als ungesehen markieren' : 'Als gesehen markieren',
      icon: <Icon name="check" size={19} />,
      onSelect: () => {
        mark.mutate({ id: item.id, flag: 'played', value: !item.played });
      },
    },
    {
      label: 'Zu Liste hinzufügen',
      icon: <Icon name="list" size={19} />,
      onSelect: () => {
        setListing(true);
      },
    },
    {
      label: 'Gemeinsam schauen',
      icon: <Icon name="people" size={19} />,
      onSelect: () => {
        void share();
      },
    },
    {
      label: 'Verbindung suchen',
      icon: <Icon name="link" size={19} />,
      onSelect: () => {
        navigate(`/verbindung?von=${item.id}`);
      },
    },
    ...(user.isAdmin
      ? [
          {
            label: 'Angaben bearbeiten',
            icon: <Icon name="edit" size={19} />,
            separated: true,
            onSelect: () => {
              navigate(`/verwaltung/titel/${item.id}`);
            },
          },
          {
            label: 'Vorab umwandeln',
            icon: <Icon name="speed" size={19} />,
            onSelect: () => {
              setConverting(true);
            },
          },
          {
            label: 'Angaben neu holen',
            icon: <Icon name="refresh" size={19} />,
            onSelect: () => {
              void refresh();
            },
          },
        ]
      : []),
  ];

  return (
    <article className="titel">
      <section className="titel-buehne">
        {cameFrom(item.id) && <div className="titel-ziel" aria-hidden="true" />}
        <div className="titel-text">
          {logo ? (
            <h1 className="held-logo entzerrt">
              <img src={sized(logo.url, 560)} alt={item.title} />
            </h1>
          ) : (
            <h1
              className="breitwand entzerrt"
              data-lang={item.title.length > 22 ? '' : undefined}
            >
              {item.title}
            </h1>
          )}
          <p className="held-daten taucht-auf" style={{ '--i': 3 }}>
            {years(item) && <span>{years(item)}</span>}
            {item.type === 'series' ? (
              <span>{plural(item.seasons.length, 'Staffel', 'Staffeln')}</span>
            ) : (
              item.runtimeMs && <span>{duration(item.runtimeMs)}</span>
            )}
            {item.ratingLabel && <Certificate label={item.ratingLabel} />}
            {item.badges.map((badge) => (
              <span key={badge} className="held-marke">
                {badge}
              </span>
            ))}
            {light && (
              <span className="titel-licht">
                <i style={{ background: item.colors[2] ?? 'currentColor' }} />
                {light.words.join(', ')}
              </span>
            )}
          </p>
          <HeroRatings ratings={item.ratings} />
          {item.tagline && (
            <p className="titel-spruch taucht-auf" style={{ '--i': 4 }}>
              {item.tagline}
            </p>
          )}
          <p className="titel-inhalt taucht-auf" style={{ '--i': 5 }}>
            {showsAll || !item.overview || item.overview.length < 300 ? (
              item.overview
            ) : (
              <>
                {item.overview.slice(0, 260).replace(/\s+\S*$/, '')} …{' '}
                <button
                  type="button"
                  onClick={() => {
                    setShowsAll(true);
                  }}
                >
                  weiterlesen
                </button>
              </>
            )}
          </p>
          <div className="held-knoepfe taucht-auf" style={{ '--i': 6 }}>
            {target && (
              <ButtonLink
                to={`/abspielen/${target.id}`}
                kind="primary"
                size="large"
                icon="play"
                first
              >
                {target.label}
              </ButtonLink>
            )}
            {!runs && (
              <PlayAll
                name={
                  item.type === 'season' && item.seriesTitle
                    ? `${item.seriesTitle}: ${item.title}`
                    : item.title
                }
                size="large"
                load={() => episodesOf(item.id)}
              />
            )}
            {item.type !== 'series' &&
              item.type !== 'extra' &&
              (item.type === 'season' || item.files.length > 0) && (
                <Download
                  itemId={item.id}
                  title={item.title}
                  label="Herunterladen"
                />
              )}
            {runs && item.positionMs > 0 && (
              <ButtonLink
                to={`/abspielen/${item.id}?ab=0`}
                size="large"
                icon="replay"
              >
                Von vorn
              </ButtonLink>
            )}
            {trailer ? (
              <ButtonLink to={`/abspielen/${trailer.id}`} size="large">
                Trailer
              </ButtonLink>
            ) : (
              item.trailerUrl && (
                <a
                  className="knopf"
                  data-art="quiet"
                  data-groesse="large"
                  href={item.trailerUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span>Trailer</span>
                </a>
              )
            )}
            <Button
              size="large"
              icon={item.favorite ? 'check' : 'plus'}
              aria-pressed={item.favorite}
              aria-label={
                item.favorite ? 'Von der Merkliste nehmen' : 'Auf die Merkliste'
              }
              title={item.favorite ? 'Auf der Merkliste' : 'Merken'}
              onClick={() => {
                mark.mutate({
                  id: item.id,
                  flag: 'favorite',
                  value: !item.favorite,
                });
              }}
            />
            <Menu
              label="Weitere Aktionen"
              entries={more}
              trigger={(props) => (
                <button
                  type="button"
                  className="knopf"
                  data-art="quiet"
                  data-groesse="large"
                  data-nur-zeichen=""
                  aria-label="Weitere Aktionen"
                  {...props}
                >
                  <Icon name="more" />
                </button>
              )}
            />
            {runs && rest > 0 && (
              <span className="held-ende">
                endet um {clock(Date.now() + rest)}
              </span>
            )}
          </div>
        </div>
      </section>

      {light && item.runtimeMs && (
        <section className="titel-spur" data-anker="">
          <header>
            <h2>Der Film im Licht</h2>
            <p>
              Jeder Strich ist ein Moment in seiner Farbe, die Höhe zeigt das
              Schnitttempo. Zeig auf eine Stelle und spring hinein.
            </p>
          </header>
          <Lichtwelle
            label={`Stellen in ${item.title}`}
            colors={light.colors}
            tempo={light.tempoCurve}
            durationMs={
              item.timelineMs ?? item.files[0]?.durationMs ?? item.runtimeMs
            }
            {...(item.parts && { parts: item.parts })}
            timeMs={item.positionMs}
            showsProgress={item.positionMs > 0}
            segments={item.segments}
            chapters={item.chapters}
            {...(light.stingerMs !== undefined && {
              stingerMs: light.stingerMs,
            })}
            {...(item.trickplay && { trickplay: item.trickplay })}
            previewWidth={window.innerWidth < 760 ? 200 : 320}
            onSeek={(ms) => {
              navigate(
                `/abspielen/${item.id}?ab=${String(Math.round(ms / 1000))}`,
              );
            }}
          />
          {light.stingerMs !== undefined && (
            <p className="titel-stinger">
              Bleib sitzen: Nach dem Abspann kommt bei{' '}
              {timecode(light.stingerMs)} noch eine Szene.
            </p>
          )}
        </section>
      )}

      {item.type === 'series' && <Seasons item={item} />}

      {cast.length > 0 && <Cast credits={cast} />}

      <div className="titel-reihen">
        <Shelf
          id="extras"
          title="Extras"
          shape="wide"
          items={item.extras}
          plays
        />
        {item.collections.map((collection) => (
          <Shelf
            key={collection.id}
            id={`reihe-${collection.id}`}
            title={collection.title}
            shape="poster"
            items={collection.items}
            href={`/reihe/${collection.id}`}
          />
        ))}
        {item.looksLike.length > 0 && (
          <section data-anker="">
            <Row title="Sieht ähnlich aus">
              {item.looksLike.map((entry) => (
                <LookCard key={entry.item.id} {...entry} own={item} />
              ))}
            </Row>
          </section>
        )}
        <Shelf
          id="aehnlich"
          title="Könnte dir auch gefallen"
          shape="poster"
          items={item.similar}
        />
      </div>

      <Facts item={item} makers={makers} />
      <AddToList
        open={listing}
        onClose={() => {
          setListing(false);
        }}
        itemId={item.id}
        title={item.title}
      />
      {user.isAdmin && (
        <PreTranscodeDialog
          itemId={item.id}
          title={item.title}
          open={converting}
          onClose={() => {
            setConverting(false);
          }}
        />
      )}
    </article>
  );
}

const ROLE: Partial<Record<ApiCredit['kind'], string>> = {
  director: 'Regie',
  creator: 'Idee',
  writer: 'Drehbuch',
  composer: 'Musik',
  camera: 'Kamera',
  editor: 'Schnitt',
  producer: 'Produktion',
};

function byRole(credits: readonly ApiCredit[]) {
  return (Object.keys(ROLE) as ApiCredit['kind'][])
    .map((kind) => ({
      kind,
      label: ROLE[kind] ?? kind,
      people: credits.filter((credit) => credit.kind === kind).slice(0, 4),
    }))
    .filter((group) => group.people.length > 0);
}

/** Zwei Lichtspuren übereinander: Man sieht, warum die Filme verwandt sind. */
function LookCard({
  item,
  similarity,
  own,
}: {
  item: CardItem;
  similarity: number;
  own: CardItem;
}) {
  const image = item.images.thumb ?? item.images.backdrop ?? item.images.poster;
  return (
    <Link to={`/titel/${item.id}`} className="blick">
      <span className="blick-bild">
        {image && <img src={sized(image.url, 360)} alt="" loading="lazy" />}
      </span>
      <span className="blick-spuren">
        <Lichtspur light={own.light} />
        <Lichtspur light={item.light} />
      </span>
      <strong>{item.title}</strong>
      <span>
        {years(item)} · zu {Math.round(similarity * 100)} % ähnlich
      </span>
    </Link>
  );
}

function Cast({ credits }: { credits: readonly ApiCredit[] }) {
  return (
    <Row title="Besetzung" className="besetzung">
      {credits.slice(0, 40).map((credit) => (
        <Link
          key={`${credit.personId}${credit.role ?? ''}`}
          to={`/person/${credit.personId}`}
          className="person"
        >
          <Portrait name={credit.name} image={credit.image} />
          <strong>{credit.name}</strong>
          <span>{credit.role}</span>
        </Link>
      ))}
    </Row>
  );
}

export function Portrait({
  name,
  image,
}: {
  name: string;
  image?: string | undefined;
}) {
  const initials = name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .slice(0, 2)
    .join('');
  return (
    <span className="portraet">
      {image ? (
        <img src={sized(image, 160)} alt="" loading="lazy" />
      ) : (
        <span>{initials}</span>
      )}
    </span>
  );
}

function Seasons({ item }: { item: ItemDetail }) {
  const { search } = useLocation();
  const wanted = search.get('folge');
  const [picked, setPicked] = useSearchState('staffel');
  const numbers = item.seasons.map((season) => season.number ?? 1);
  const nextSeason = item.seasons.find(
    (season) => (season.unplayedCount ?? 0) > 0 && season.number !== 0,
  )?.number;
  const season = picked ? Number(picked) : (nextSeason ?? numbers[0]);
  const { data: episodes } = useEpisodes(item.id, season);
  const list = useRef<HTMLDivElement>(null);
  const focusId =
    wanted ??
    (item.playTarget && item.playTarget.id !== item.id
      ? item.playTarget.id
      : undefined);

  // Die Reihe steht gleich bei der Folge, die als Nächstes dran ist.
  useEffect(() => {
    if (!episodes || !focusId) return;
    const card = list.current?.querySelector<HTMLElement>(
      `[data-folge="${CSS.escape(focusId)}"]`,
    );
    const track = card?.parentElement;
    if (card && track)
      track.scrollTo({ left: card.offsetLeft - track.clientWidth * 0.06 });
  }, [episodes, focusId]);

  const [listing, setListing] = useState(false);
  const current = item.seasons.find((entry) => (entry.number ?? 1) === season);

  if (season === undefined) return null;
  return (
    <section className="staffeln" ref={list}>
      <header>
        <h2>Folgen</h2>
        {numbers.length > 1 && (
          <Choice
            label="Staffel"
            value={season}
            options={item.seasons.map((entry) => ({
              value: entry.number ?? 1,
              label:
                entry.number === 0
                  ? 'Specials'
                  : `Staffel ${String(entry.number ?? 1)}`,
            }))}
            onChange={(value) => {
              setPicked(String(value));
            }}
          />
        )}
        {current && (
          <Button
            size="small"
            icon="list"
            onClick={() => {
              setListing(true);
            }}
          >
            Staffel zu Liste
          </Button>
        )}
        {current && (
          <Download
            key={current.id}
            itemId={current.id}
            title={`${item.title}: ${current.title}`}
            label="Staffel herunterladen"
            size="small"
          />
        )}
      </header>
      {current && (
        <AddToList
          open={listing}
          onClose={() => {
            setListing(false);
          }}
          itemId={current.id}
          title={`${item.title}: ${current.title}`}
        />
      )}
      <Row>
        {(episodes ?? []).map((episode, index) => (
          <Episode key={episode.id} episode={episode} index={index} />
        ))}
      </Row>
    </section>
  );
}

function Episode({ episode, index }: { episode: CardItem; index: number }) {
  const image =
    episode.images.thumb ?? episode.images.backdrop ?? episode.images.poster;
  const seen = progress(episode);
  return (
    <Link
      to={`/abspielen/${episode.id}`}
      className="folge"
      data-folge={episode.id}
      style={{ '--i': Math.min(index, 10) }}
    >
      <span
        className="folge-bild"
        style={{ background: episode.colors[1] ?? 'var(--saal-hell)' }}
      >
        {image && <img src={sized(image.url, 400)} alt="" loading="lazy" />}
        {episode.played && (
          <span className="karte-gesehen">
            <Icon name="check" size={15} />
          </span>
        )}
        <span className="karte-start">
          <Icon name="play" size={22} />
        </span>
      </span>
      <Lichtspur
        light={episode.light}
        className="karte-spur"
        {...(seen > 0 && { progress: seen })}
      />
      <span className="folge-text">
        <strong>
          {episode.number}. {episode.title}
        </strong>
        <span>{duration(episode.runtimeMs)}</span>
        <span className="folge-inhalt">{episode.overview}</span>
      </span>
      <span className="sr-only">{episodeLabel(episode)}</span>
    </Link>
  );
}

const SERVICE: Record<string, string> = {
  tmdb: 'TMDB',
  tvmaze: 'TVmaze',
  anilist: 'AniList',
  omdb: 'OMDb',
  mdblist: 'MDBList',
  imdb: 'IMDb',
  rottentomatoes: 'Rotten Tomatoes',
  metacritic: 'Metacritic',
  fanart: 'fanart.tv',
  wikidata: 'Wikidata',
  wikipedia: 'Wikipedia',
  nfo: 'eigene NFO-Datei',
  local: 'eigene Dateien',
  file: 'Dateiname',
  user: 'von dir',
  trakt: 'Trakt',
};
export const serviceName = (id: string): string =>
  SERVICE[id.toLowerCase()] ?? id;

/** Vorgeschriebener Hinweis, sobald Wertungen aus dem Datensatz stammen. */
const IMDB_NOTICE =
  'Information courtesy of IMDb (https://www.imdb.com). Used with permission.';

/** Die bekanntesten Wertungen gleich oben; alle stehen weiter unten. */
function HeroRatings({ ratings }: { ratings: ItemDetail['ratings'] }) {
  const { critics, audience } = groupRatings(ratings);
  const top = [...critics.slice(0, 2), ...audience.slice(0, 2)];
  if (top.length === 0) return null;
  return (
    <ul className="titel-wertungen taucht-auf" style={{ '--i': 3 }}>
      {top.map((rating) => (
        <li key={rating.source}>
          <strong>{rating.text}</strong>
          <span>
            {rating.label}
            {rating.source === 'Rotten Tomatoes Audience' && ' Publikum'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Ratings({ ratings }: { ratings: ItemDetail['ratings'] }) {
  const { critics, audience } = groupRatings(ratings);
  return (
    <>
      <RatingGroup title="Kritik" ratings={critics} />
      <RatingGroup title="Publikum" ratings={audience} />
      {ratings.some((rating) => rating.provider === 'imdb') && (
        <p className="wertungen-hinweis" lang="en">
          {IMDB_NOTICE}
        </p>
      )}
    </>
  );
}

function RatingGroup({
  title,
  ratings,
}: {
  title: string;
  ratings: ShownRating[];
}) {
  if (ratings.length === 0) return null;
  return (
    <div className="wertungen">
      <h3>{title}</h3>
      <ul>
        {ratings.map((rating) => (
          <li
            key={rating.source}
            {...(rating.provider && {
              title: `Geliefert von ${serviceName(rating.provider)}`,
            })}
          >
            <span>{rating.label}</span>
            <strong>{rating.text}</strong>
            {rating.votes !== undefined && (
              <small>{plural(rating.votes, 'Stimme', 'Stimmen')}</small>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const money = ({ amount, currency }: Money): string =>
  new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(amount);

function Facts({
  item,
  makers,
}: {
  item: ItemDetail;
  makers: ReturnType<typeof byRole>;
}) {
  const mark = useMark();
  const [origin, setOrigin] = useState(false);
  const sources = Object.entries(item.sources);
  const facts = item.facts ?? {};
  const hasMaking =
    Boolean(
      facts.basedOn ??
      facts.filmingLocations ??
      facts.budget ??
      facts.boxOffice,
    ) ||
    makers.length > 0 ||
    item.genreRefs.length > 0 ||
    item.studios.length > 0 ||
    Boolean(item.premiereDate ?? item.country ?? item.language);
  return (
    <section className="fakten" data-anker="">
      <div className="fakten-bewertung">
        <h2>Bewertung</h2>
        <Stars
          value={item.stars}
          label={`Deine Bewertung für ${item.title}`}
          onChange={(value) => {
            mark.mutate({ id: item.id, flag: 'stars', value: value ?? null });
          }}
        />
        <Ratings ratings={item.ratings} />
        {item.awards && <p>{item.awards}</p>}
        {facts.awardList && (
          <details className="auszeichnungen">
            <summary>
              Auszeichnungen im Einzelnen
              {facts.nominations !== undefined &&
                ` (${plural(facts.nominations, 'Nominierung', 'Nominierungen')})`}
            </summary>
            <ul>
              {facts.awardList.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {hasMaking && (
        <div>
          <h2>Entstehung</h2>
          <dl>
            {makers.map((group) => (
              <div key={group.kind}>
                <dt>{group.label}</dt>
                <dd>
                  {group.people.map((person, i) => (
                    <span key={person.personId}>
                      {i > 0 && ', '}
                      <Link to={`/person/${person.personId}`}>
                        {person.name}
                      </Link>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
            {item.genreRefs.length > 0 && (
              <div>
                <dt>Genre</dt>
                <dd>
                  {item.genreRefs.map((genre, i) => (
                    <span key={genre.id}>
                      {i > 0 && ', '}
                      <Link
                        to={`${item.type === 'series' ? '/serien' : '/filme'}?genre=${genre.id}`}
                      >
                        {genre.name}
                      </Link>
                    </span>
                  ))}
                </dd>
              </div>
            )}
            {item.premiereDate && (
              <Fact label="Premiere">{date(item.premiereDate)}</Fact>
            )}
            {item.originalTitle && item.originalTitle !== item.title && (
              <Fact label="Originaltitel">{item.originalTitle}</Fact>
            )}
            {item.country && (
              <Fact label="Land">
                {item.country
                  .split(/,\s*/)
                  .map((code) => countryName(code))
                  .join(', ')}
              </Fact>
            )}
            {item.language && (
              <Fact label="Originalsprache">{languageName(item.language)}</Fact>
            )}
            {item.studios.length > 0 && (
              <Fact label="Studio">{item.studios.join(', ')}</Fact>
            )}
            {item.networks.length > 0 && (
              <Fact label="Sender">{item.networks.join(', ')}</Fact>
            )}
            {facts.basedOn && (
              <Fact label="Vorlage">{facts.basedOn.join(', ')}</Fact>
            )}
            {facts.filmingLocations && (
              <Fact label="Drehorte">{facts.filmingLocations.join(', ')}</Fact>
            )}
            {facts.budget && <Fact label="Budget">{money(facts.budget)}</Fact>}
            {facts.boxOffice && (
              <Fact label="Einspielergebnis">{money(facts.boxOffice)}</Fact>
            )}
          </dl>
        </div>
      )}
      {item.files.length > 0 && (
        <div>
          <h2>{item.files.length > 1 ? 'Fassungen' : 'Datei'}</h2>
          {item.files.map((file) => (
            <FileFacts key={file.id} file={file} itemId={item.id} />
          ))}
        </div>
      )}
      {sources.length > 0 && (
        <div className="herkunft">
          <h2>Woher?</h2>
          <p>
            {origin
              ? 'So setzt sich diese Seite zusammen:'
              : 'Jede Angabe merkt sich, welcher Dienst sie geliefert hat.'}
          </p>
          {origin ? (
            <dl>
              {sources.map(([field, service]) => (
                <Fact key={field} label={FIELD[field] ?? field}>
                  {serviceName(service)}
                </Fact>
              ))}
            </dl>
          ) : (
            <Button
              size="small"
              onClick={() => {
                setOrigin(true);
              }}
            >
              Quellen zeigen
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

const FIELD: Record<string, string> = {
  title: 'Titel',
  originalTitle: 'Originaltitel',
  overview: 'Inhalt',
  tagline: 'Leitspruch',
  year: 'Jahr',
  premiereDate: 'Premiere',
  runtimeMs: 'Laufzeit',
  genres: 'Genres',
  tags: 'Schlagworte',
  studios: 'Studios',
  networks: 'Sender',
  country: 'Land',
  language: 'Sprache',
  ratingLabel: 'Freigabe',
  ratings: 'Bewertungen',
  credits: 'Besetzung',
  awards: 'Preise',
  criticScore: 'Kritikerwertung',
  score: 'Wertung',
  filmingLocations: 'Drehorte',
  basedOn: 'Vorlage',
  budget: 'Budget',
  boxOffice: 'Einspielergebnis',
  awardList: 'Auszeichnungen',
  nominations: 'Nominierungen',
  poster: 'Plakat',
  backdrop: 'Hintergrund',
  logo: 'Schriftzug',
  thumb: 'Szenenbild',
  banner: 'Banner',
  collection: 'Filmreihe',
  trailerUrl: 'Trailer',
  homepage: 'Webseite',
  status: 'Status',
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function FileFacts({ file, itemId }: { file: ApiFile; itemId: string }) {
  const video = [
    file.width && file.height
      ? `${String(file.width)} × ${String(file.height)}`
      : undefined,
    file.videoCodec.toUpperCase(),
    file.dynamicRange,
    file.fps ? `${String(Math.round(file.fps * 100) / 100)} B/s` : undefined,
  ].filter(Boolean);
  return (
    <div className="datei">
      <Link to={`/abspielen/${itemId}?fassung=${file.id}`}>
        <Icon name="play" size={15} /> {file.label}
      </Link>
      <dl>
        <Fact label="Bild">{video.join(' · ')}</Fact>
        <Fact label="Ton">
          {file.audio.map((track) => track.label).join(', ') || 'keiner'}
        </Fact>
        {file.subtitles.length > 0 && (
          <Fact label="Untertitel">
            {file.subtitles.map((track) => track.label).join(', ')}
          </Fact>
        )}
        <Fact label="Größe">
          {bytes(file.size)},{' '}
          {(file.bitrate / 1e6).toLocaleString('de-DE', {
            maximumFractionDigits: 1,
          })}{' '}
          Mbit/s
        </Fact>
      </dl>
    </div>
  );
}
