import { useAppState } from '../../lib/session.js';

const SERVICES = [
  ['TMDB', 'https://www.themoviedb.org'],
  ['TVmaze', 'https://www.tvmaze.com'],
  ['Wikidata', 'https://www.wikidata.org'],
  ['Wikipedia', 'https://www.wikipedia.org'],
  ['AniList', 'https://anilist.co'],
  ['OMDb', 'https://www.omdbapi.com'],
  ['MDBList', 'https://mdblist.com'],
  ['IMDb', 'https://www.imdb.com'],
  ['fanart.tv', 'https://fanart.tv'],
  ['OpenSubtitles', 'https://www.opensubtitles.com'],
] as const;

const SHORTCUTS = [
  [['Leertaste', 'K'], 'Pause und weiter'],
  [['J'], '10 Sekunden zurück'],
  [['L'], '30 Sekunden vor'],
  [['←', '→'], '10 Sekunden zurück oder vor'],
  [['F'], 'Vollbild'],
  [['M'], 'Ton aus und an'],
  [['W'], '„Wie bitte?“: die letzte Stelle noch einmal, mit Untertiteln'],
  [['N'], 'Nächste Folge'],
  [['S'], 'Vorspann oder Abspann überspringen'],
] as const;

export function Info() {
  const { data: state } = useAppState();
  return (
    <>
      <section>
        <h2>
          {state?.appName} {state?.version}
        </h2>
        <p className="einstellungen-leise">
          Freie Software unter der Lizenz AGPL-3.0.{' '}
          <a
            href="https://github.com/FinnH2008/sonovavi"
            target="_blank"
            rel="noreferrer"
          >
            Quelltext auf GitHub
          </a>
        </p>
      </section>

      <section>
        <h2>Woher die Angaben kommen</h2>
        <ul className="info-dienste">
          {SERVICES.map(([name, url]) => (
            <li key={name}>
              <a href={url} target="_blank" rel="noreferrer">
                {name}
              </a>
            </li>
          ))}
        </ul>
        <p className="einstellungen-leise" lang="en">
          This product uses the TMDB API but is not endorsed or certified by
          TMDB.
        </p>
        <p className="einstellungen-leise" lang="en">
          Information courtesy of IMDb (https://www.imdb.com). Used with
          permission.
        </p>
      </section>

      <section>
        <h2>Tasten beim Abspielen</h2>
        <dl className="info-tasten">
          {SHORTCUTS.map(([keys, action]) => (
            <div key={action}>
              <dt>
                {keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
