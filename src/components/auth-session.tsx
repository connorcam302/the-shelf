'use client';

import { createAuthClient } from 'better-auth/react';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const client = createAuthClient({ sessionOptions: { refetchInterval: 300, refetchOnWindowFocus: true } });

/** Refresh cookies through a Route Handler; RSC only reads verified sessions. */
export default function AuthSession() {
  const { data, isPending, error } = client.useSession();
  const router = useRouter();
  useEffect(() => {
    if (!isPending && !error && !data) router.refresh();
  }, [data, isPending, error, router]);
  return null;
}
