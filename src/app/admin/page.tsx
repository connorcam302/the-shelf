import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import AdminPanel from '@/components/admin-panel';
import { isAuthRequired } from '@/lib/auth/config';
import { getAuthUser } from '@/lib/auth/server';
import { getAdminAccess } from '@/server/club-access';
import { getAdminSnapshot } from '@/server/admin-repository';

export const metadata: Metadata = { title: 'Club administration | The Shelf' };

export default async function AdminPage() {
  if (!isAuthRequired()) notFound();
  if (!await getAuthUser()) redirect('/login?next=%2Fadmin');
  const admin = await getAdminAccess();
  // Non-administrators get an ordinary 404: the desk's existence isn't an affordance.
  if (!admin) notFound();
  return <AdminPanel initialData={await getAdminSnapshot(admin.sessionToken)} user={admin.user} />;
}
