// /src/app/copilot/page.tsx
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { openAjudaIa } from '@/lib/ajudaIaEvents';

export default function LegacyCopilotRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    openAjudaIa({ tab: 'copiloto' });
    router.replace('/');
  }, [router]);

  return null;
}
