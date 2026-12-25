// /src/app/apex-mt5-omni-desk/page.tsx
import React from 'react';
import { ApexMt5OmniDesk } from '@/components/labs/ApexMt5OmniDesk';

export const metadata = {
  title: 'Apex MT5 Omni-Desk v9.0 | Claritas',
  description:
    'Mesa quantitativa institucional para MetaTrader 5 (Deriv MT5 24/7 e B3/CVM WIN/WDO/Ações) com radar de microestrutura, matriz multi-regime, arena shadow e ponte local Python.',
};

export default function ApexMt5OmniDeskPage() {
  return <ApexMt5OmniDesk />;
}
