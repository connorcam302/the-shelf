import { handleArtworkRequest } from '@/lib/artwork';
import { artworkDeps } from '../../deps';

export async function GET(request: Request, context: { params: Promise<{ key: string; variant: string }> }) {
  return handleArtworkRequest(request, await context.params, artworkDeps);
}
