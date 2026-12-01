/** A film from TMDB search. Search results carry no director or runtime: details fill those in. */
export type FilmSearchResult = {
  id: number;
  title: string;
  year?: number;
  /** A small poster for the result list, or ''. */
  thumbnail: string;
  url: string;
};

/** A chosen film, ready to fill in the form. */
export type FilmDetails = FilmSearchResult & {
  /** The director, or directors joined with commas; '' when TMDB lists none. */
  creator: string;
  /** The poster to keep on the shelf, or ''. */
  cover: string;
  minutes?: number;
};

/** An album (a MusicBrainz release group) from search. */
export type AlbumSearchResult = {
  /** The release-group MBID. */
  id: string;
  title: string;
  creator: string;
  year?: number;
  /** Album, EP, plus any secondary types such as Live or Soundtrack. */
  kind: string;
  /** Cover Art Archive thumbnail; it may not exist, so the list hides broken images. */
  thumbnail: string;
  url: string;
};

/** A chosen album, ready to fill in the form. */
export type AlbumDetails = AlbumSearchResult & {
  /** The cover to keep on the shelf, or '' when the Cover Art Archive has none. */
  cover: string;
  /** Length of the earliest official release, when every track has a length. */
  minutes?: number;
};
