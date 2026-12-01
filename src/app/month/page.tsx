import { redirect } from 'next/navigation';

/** Draws used to be monthly. Old links land on the Draws panel. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) for (const entry of [value].flat()) if (entry !== undefined) query.append(key, entry);
  redirect(query.size ? `/draws?${query}` : '/draws');
}
