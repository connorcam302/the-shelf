import { handleArtworkUpload } from '@/lib/artwork';
import { artworkDeps } from './deps';

/** Upload cover art: the raw JPG, PNG or WebP file as the request body, up to 2 MB. */
export async function POST(request: Request) {
  return handleArtworkUpload(request, artworkDeps);
}
