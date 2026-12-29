import type { Route } from './fake.js';

const img = (file_path: string, iso_639_1: string | null, vote = 5) => ({
  file_path,
  iso_639_1,
  vote_average: vote,
  vote_count: 3,
  width: 1000,
  height: 1500,
});

export const tmdbMovie = {
  id: 603,
  imdb_id: 'tt0133093',
  title: 'Matrix',
  original_title: 'The Matrix',
  tagline: 'Willkommen in der Wirklichkeit.',
  overview: '',
  release_date: '1999-03-31',
  runtime: 136,
  status: 'Released',
  vote_average: 8.2,
  vote_count: 25000,
  original_language: 'en',
  production_countries: [{ iso_3166_1: 'US', name: 'USA' }],
  production_companies: [{ id: 174, name: 'Warner Bros. Pictures' }],
  genres: [
    { id: 28, name: 'Action' },
    { id: 878, name: 'Science Fiction' },
  ],
  belongs_to_collection: {
    id: 2344,
    name: 'Matrix Filmreihe',
    poster_path: '/reihe.jpg',
    backdrop_path: '/reihe-bg.jpg',
  },
  credits: {
    cast: [
      {
        id: 6384,
        name: 'Keanu Reeves',
        character: 'Neo',
        profile_path: '/keanu.jpg',
      },
    ],
    crew: [
      { id: 9340, name: 'Lana Wachowski', job: 'Director' },
      { id: 9340, name: 'Lana Wachowski', job: 'Screenplay' },
      { id: 1, name: 'Bill Pope', job: 'Director of Photography' },
    ],
  },
  images: {
    posters: [
      img('/p-en.jpg', 'en', 9),
      img('/p-none.jpg', null),
      img('/p-de.jpg', 'de', 2),
    ],
    backdrops: [img('/b-en.jpg', 'en', 9), img('/b-none.jpg', null, 1)],
    logos: [
      img('/l.svg', 'de'),
      img('/l-en.png', 'en'),
      img('/l-de.png', 'de'),
    ],
  },
  videos: {
    results: [
      { key: 'en1', site: 'YouTube', type: 'Trailer', iso_639_1: 'en' },
      { key: 'de1', site: 'YouTube', type: 'Trailer', iso_639_1: 'de' },
      { key: 'clip', site: 'YouTube', type: 'Clip', iso_639_1: 'de' },
    ],
  },
  release_dates: {
    results: [
      { iso_3166_1: 'US', release_dates: [{ certification: 'R', type: 3 }] },
      {
        iso_3166_1: 'DE',
        release_dates: [
          { certification: '', type: 1 },
          { certification: '16', type: 3 },
        ],
      },
    ],
  },
  external_ids: { imdb_id: 'tt0133093', wikidata_id: 'Q83495' },
  keywords: { keywords: [{ id: 310, name: 'artificial intelligence' }] },
};

export const tmdbRoute: Route = ({ url }) => {
  if (url.host !== 'api.themoviedb.org') return undefined;
  const path = url.pathname.replace('/3', '');
  if (path === '/search/movie') {
    return {
      results: [
        {
          id: 603,
          title: 'Matrix',
          original_title: 'The Matrix',
          release_date: '1999-03-31',
        },
        { id: 999, title: 'Matrix Hunter', release_date: '2001-01-01' },
      ],
    };
  }
  if (path === '/movie/603') {
    return url.searchParams.get('language') === 'en'
      ? { overview: 'A hacker learns that the world is a simulation.' }
      : tmdbMovie;
  }
  if (path === '/search/tv') {
    return {
      results: [
        { id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20' },
      ],
    };
  }
  if (path === '/tv/1396') {
    return {
      id: 1396,
      name: 'Breaking Bad',
      overview: 'Ein Lehrer wird mit der Diagnose zum Drogenkoch.',
      first_air_date: '2008-01-20',
      last_air_date: '2013-09-29',
      status: 'Ended',
      episode_run_time: [47],
      origin_country: ['US'],
      networks: [{ name: 'AMC' }],
      created_by: [{ id: 66633, name: 'Vince Gilligan' }],
      seasons: [{ season_number: 1, name: 'Staffel 1' }],
      aggregate_credits: {
        cast: [
          {
            id: 17419,
            name: 'Bryan Cranston',
            roles: [{ character: 'Walter White' }],
          },
        ],
        crew: [],
      },
      content_ratings: { results: [{ iso_3166_1: 'DE', rating: '16' }] },
      external_ids: { imdb_id: 'tt0903747', tvdb_id: 81189 },
      keywords: { results: [{ name: 'drugs' }] },
    };
  }
  if (path === '/tv/1396/season/1') {
    const english = url.searchParams.get('language') === 'en';
    return {
      episodes: [
        {
          id: 62085,
          episode_number: 1,
          name: english ? 'Pilot' : 'Folge 1',
          overview: english ? 'Walter turns fifty.' : '',
          air_date: '2008-01-20',
          runtime: 58,
          still_path: '/s1e1.jpg',
          guest_stars: [{ id: 5, name: 'John Koyama', character: 'Emilio' }],
          crew: [{ id: 66633, name: 'Vince Gilligan', job: 'Director' }],
        },
      ],
    };
  }
  return undefined;
};

export const tvmazeShow = {
  id: 169,
  name: 'Breaking Bad',
  type: 'Scripted',
  language: 'English',
  genres: ['Drama', 'Crime', 'Thriller'],
  status: 'Ended',
  averageRuntime: 47,
  premiered: '2008-01-20',
  ended: '2013-09-29',
  rating: { average: 9.2 },
  network: { name: 'AMC', country: { code: 'US' } },
  webChannel: null,
  externals: { thetvdb: 81189, imdb: 'tt0903747' },
  image: { medium: 'https://img/m.jpg', original: 'https://img/o.jpg' },
  summary: '<p><b>Breaking Bad</b> follows a teacher &amp; his partner.</p>',
  _embedded: {
    episodes: [
      {
        id: 12192,
        name: 'Pilot',
        season: 1,
        number: 1,
        airdate: '2008-01-20',
        runtime: 60,
        rating: { average: 8.4 },
        image: { original: 'https://img/e1.jpg' },
        summary: '<p>A chemistry teacher is diagnosed with cancer.</p>',
      },
      { id: 1, name: 'Special', season: 1, number: null },
    ],
    seasons: [{ number: 1, name: '', premiereDate: '2008-01-20' }],
    cast: [
      {
        person: {
          name: 'Bryan Cranston',
          image: { original: 'https://img/bc.jpg' },
        },
        character: { name: 'Walter White' },
      },
    ],
    crew: [{ type: 'Creator', person: { name: 'Vince Gilligan' } }],
    images: [
      {
        type: 'background',
        main: false,
        resolutions: {
          original: { url: 'https://img/bg.jpg', width: 1920, height: 1080 },
        },
      },
    ],
  },
};

export const tvmazeRoute: Route = ({ url }) => {
  if (url.host !== 'api.tvmaze.com') return undefined;
  if (url.pathname === '/search/shows') {
    return [{ score: 0.9, show: tvmazeShow }];
  }
  if (url.pathname === '/shows/169') return tvmazeShow;
  if (url.pathname === '/lookup/shows') return tvmazeShow;
  return undefined;
};

const item = (id: string) => ({
  mainsnak: {
    snaktype: 'value',
    datavalue: { type: 'wikibase-entityid', value: { id } },
  },
  rank: 'normal',
});
const text = (value: unknown, extra: object = {}) => ({
  mainsnak: { snaktype: 'value', datavalue: { value } },
  rank: 'normal',
  ...extra,
});
const review = (score: string, by: string) =>
  text(score, {
    qualifiers: {
      P447: [{ snaktype: 'value', datavalue: { value: { id: by } } }],
    },
  });
const named = (de: string, en = de) => ({
  labels: { de: { value: de }, en: { value: en } },
});

const filmEntity = {
  labels: { de: { value: 'Matrix' }, en: { value: 'The Matrix' } },
  descriptions: { de: { value: 'Film von 1999' } },
  sitelinks: { dewiki: { title: 'Matrix (Film)' } },
  claims: {
    P31: [item('Q11424')],
    P345: [text('tt0133093')],
    P4947: [text('603')],
    P577: [
      text({ time: '+1999-06-17T00:00:00Z', precision: 11 }),
      text({ time: '+1999-03-31T00:00:00Z', precision: 11 }),
    ],
    P2047: [
      text({ amount: '+136', unit: 'http://www.wikidata.org/entity/Q7727' }),
    ],
    P57: [item('Q9545711')],
    P161: [
      {
        ...item('Q43416'),
        qualifiers: {
          P453: [{ snaktype: 'value', datavalue: { value: { id: 'Q2' } } }],
        },
      },
    ],
    P136: [item('Q3'), item('Q4')],
    P495: [item('Q30')],
    P364: [item('Q1860')],
    P166: [item('Q5'), item('Q6'), item('Q7')],
    P915: [item('Q9')],
    P144: [item('Q10')],
    P2130: [
      text({
        amount: '+63000000',
        unit: 'http://www.wikidata.org/entity/Q4917',
      }),
    ],
    P2142: [
      text({
        amount: '+467222728',
        unit: 'http://www.wikidata.org/entity/Q4917',
      }),
    ],
    P444: [
      review('88%', 'Q105584'),
      review('8.2/10', 'Q105584'),
      review('73/100', 'Q150248'),
    ],
    P179: [item('Q8')],
  },
};

const labels: Record<string, object> = {
  Q9545711: named('Lana Wachowski'),
  Q43416: named('Keanu Reeves'),
  Q2: named('Neo'),
  Q3: named('Science-Fiction-Film', 'science fiction film'),
  Q4: named('Dystopie', 'dystopian film'),
  Q5: named(
    'Oscar für den besten Schnitt',
    'Academy Award for Best Film Editing',
  ),
  Q6: named('Oscar für den besten Ton', 'Academy Award for Best Sound'),
  Q7: named('Saturn Award'),
  Q8: named('Matrix-Reihe'),
  Q9: named('Sydney'),
  Q10: named('Neuromancer'),
};

export const wikidataRoute: Route = ({ url }) => {
  if (url.host === 'de.wikipedia.org') {
    return {
      type: 'standard',
      extract: 'Matrix ist ein Film über einen Hacker und die Wirklichkeit.',
    };
  }
  if (url.host !== 'www.wikidata.org') return undefined;
  if (url.searchParams.get('action') === 'query') {
    return { query: { search: [{ title: 'Q83495' }] } };
  }
  const ids = url.searchParams.get('ids')?.split('|') ?? [];
  return {
    entities: Object.fromEntries(
      ids.map((id) => [id, id === 'Q83495' ? filmEntity : (labels[id] ?? {})]),
    ),
  };
};

export const omdbRoute: Route = ({ url }) =>
  url.host === 'www.omdbapi.com'
    ? {
        Response: 'True',
        imdbRating: '8.7',
        imdbVotes: '2,100,000',
        Awards: 'Won 4 Oscars. 42 wins & 51 nominations total',
        Ratings: [
          { Source: 'Internet Movie Database', Value: '8.7/10' },
          { Source: 'Rotten Tomatoes', Value: '83%' },
          { Source: 'Metacritic', Value: '73/100' },
        ],
      }
    : undefined;

export const fanartRoute: Route = ({ url }) =>
  url.host === 'webservice.fanart.tv'
    ? {
        hdmovielogo: [
          {
            url: 'http://assets.fanart.tv/fanart/a.png',
            lang: 'en',
            likes: '9',
          },
          {
            url: 'https://assets.fanart.tv/fanart/d.png',
            lang: 'de',
            likes: '1',
          },
        ],
        moviebackground: [
          {
            url: 'https://assets.fanart.tv/fanart/bg.jpg',
            lang: '',
            likes: '2',
          },
        ],
      }
    : undefined;

export const anime = {
  id: 1535,
  idMal: 1535,
  format: 'TV',
  status: 'FINISHED',
  duration: 24,
  averageScore: 84,
  bannerImage: 'https://anilist/banner.jpg',
  coverImage: { extraLarge: 'https://anilist/cover.jpg' },
  genres: ['Mystery', 'Supernatural'],
  synonyms: [],
  title: { romaji: 'DEATH NOTE', english: 'Death Note', native: 'デスノート' },
  description: 'A notebook.<br><br><i>(Source: VIZ)</i>',
  startDate: { year: 2006, month: 10, day: 4 },
  endDate: { year: 2007, month: 6, day: 27 },
  studios: { nodes: [{ name: 'MADHOUSE' }] },
  characters: {
    edges: [
      {
        node: { name: { full: 'Light Yagami' } },
        voiceActors: [
          {
            name: { full: 'Mamoru Miyano' },
            image: { large: 'https://anilist/mm.jpg' },
          },
        ],
      },
    ],
  },
};

export const anilistRoute: Route = ({ url, body }) => {
  if (url.host !== 'graphql.anilist.co') return undefined;
  return body?.includes('Page(')
    ? { data: { Page: { media: [anime] } } }
    : { data: { Media: anime } };
};

export const all =
  (...routes: Route[]): Route =>
  (call) => {
    for (const route of routes) {
      const answer = route(call);
      if (answer !== undefined) return answer;
    }
    return undefined;
  };
