// /src/app/chat-insights/page.tsx
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { openAjudaIa } from '@/lib/ajudaIaEvents';

export default function LegacyChatInsightsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    openAjudaIa({ tab: 'chat' });
    router.replace('/');
  }, [router]);

  return null;
}
