export type GameSearchResult = {
  id: number;
  title: string;
  url?: string;
  cover: string;
  platforms: string[];
  platformNames: string[];
  year?: number;
};
