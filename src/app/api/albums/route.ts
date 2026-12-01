import { albumDetails, searchAlbums } from '@/lib/musicbrainz';
import { catalogRoute } from '@/server/catalog-route';

export const GET = catalogRoute({
  noun: 'album',
  search: searchAlbums,
  parseId: value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : null,
  details: albumDetails,
});
