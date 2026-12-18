// /src/app/portfolio/page.tsx
'use client';

import { OpenPositions } from "@/features/trading/components/deriv-trader/OpenPositions";
import { useMemo, useState, useEffect } from "react";
import type { Operation } from '@/lib/types';

const DERIV_V1_LOG_KEY = 'derivV1OperationsLog_v1';
const DERIV_V2_LOG_KEY = 'derivV2OperationsLog_v2.5';
const DERIV_MULTIPLIERS_LOG_KEY = 'derivMultipliersOperationsLog_v3';

function PortfolioContent() {
  const [opsV1, setOpsV1] = useState<Operation[]>([]);
  const [opsV2, setOpsV2] = useState<Operation[]>([]);
  const [opsMultipliers, setOpsMultipliers] = useState<Operation[]>([]);

  useEffect(() => {
    try {
      const storedV1 = localStorage.getItem(DERIV_V1_LOG_KEY);
      const storedV2 = localStorage.getItem(DERIV_V2_LOG_KEY);
      const storedMultipliers = localStorage.getItem(DERIV_MULTIPLIERS_LOG_KEY);

      if (storedV1) setOpsV1(JSON.parse(storedV1));
      if (storedV2) setOpsV2(JSON.parse(storedV2));
      if (storedMultipliers) setOpsMultipliers(JSON.parse(storedMultipliers));
    } catch (error) {
      console.error("Portfolio Page: Failed to load logs from localStorage", error);
    }
  }, []);

  const allUniqueOperations = useMemo(() => {
    const combined = [
      ...opsV1.map((op) => ({ ...op, source: 'V1' })),
      ...opsV2.map((op) => ({ ...op, source: 'V2.5' })),
      ...opsMultipliers.map((op) => ({ ...op, source: 'Multiplicadores' })),
    ];

    const uniqueOpsMap = new Map<number, typeof combined[0]>();
    combined.forEach((op) => {
      if (op && op.id) {
        uniqueOpsMap.set(op.id, op);
      }
    });

    return Array.from(uniqueOpsMap.values());
  }, [opsV1, opsV2, opsMultipliers]);

  const allOpenPositions = useMemo(() => {
    return allUniqueOperations
      .filter((op) => op && op.status === 'pending')
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [allUniqueOperations]);

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
      <header className="space-y-1">
        <p className="text-xs text-muted-foreground">
          Finanças · Snapshot Local · {allOpenPositions.length} posição(ões) aberta(s)
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
          Portfólio de Posições
        </h1>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Consolidação de contratos pendentes registrados nos laboratórios locais. Para execução e cotações em tempo real, abra o laboratório Deriv correspondente.
        </p>
      </header>

      <div data-tip="portfolio-positions">
        <OpenPositions
          title="Posições Abertas Consolidadas"
          description="Contratos de Opções e Multiplicadores ainda em aberto."
          operations={allOpenPositions}
        />
      </div>
    </div>
  );
}

export default function PortfolioPage() {
  return <PortfolioContent />;
}
