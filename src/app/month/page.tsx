import type { Metadata } from 'next';
import MonthPage from '@/components/month-page';
import { requireAuth } from '@/lib/auth/server';

export const metadata: Metadata = { title: 'This month | The Shelf' };

export default async function Page() {
  await requireAuth('/month');
  return <MonthPage />;
}
