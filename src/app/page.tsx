import type { Metadata } from 'next';
import HomePage from '@/components/home-page';
import { requireAuth } from '@/lib/auth/server';

export const metadata: Metadata = { title: 'The Shelf | Games, films & music' };

export default async function Page() {
  await requireAuth('/');
  return <HomePage />;
}
