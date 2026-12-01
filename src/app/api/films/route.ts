import { filmDetails, searchFilms } from '@/lib/tmdb';
import { catalogRoute } from '@/server/catalog-route';

export const GET = catalogRoute({
  noun: 'film',
  search: searchFilms,
  parseId: value => /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null,
  details: filmDetails,
});
