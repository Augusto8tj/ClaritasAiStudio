// /src/app/portfolio/page.tsx
"use client";

import Link from "next/link";
import { useCallback, useMemo, useState, useEffect } from "react";
import { OpenPositions } from "@/features/trading/components/deriv-trader/OpenPositions";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { Button } from "@/components/ui/button";
import type { Operation } from "@/lib/types";
import {
  Activity,
  ArrowUpRight,
  Briefcase,
  DollarSign,
  History,
  Layers,
  RefreshCw,
} from "lucide-react";

const DERIV_V1_LOG_KEY = "derivV1OperationsLog_v1";
const DERIV_V2_LOG_KEY = "derivV2OperationsLog_v2.5";
const DERIV_MULTIPLIERS_LOG_KEY = "derivMultipliersOperationsLog_v3";

type SourceFilter = "all" | "V2.5" | "Multiplicadores" | "V1";

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
});

const labShortcuts = [
  { href: "/apex-omni-desk-v10", label: "Apex Omni v10" },
  { href: "/apex-hft-lab", label: "Apex HFT" },
  { href: "/deriv-trader-digits", label: "Deriv Digits" },
  { href: "/deriv-trader-multipliers", label: "Multipliers" },
  { href: "/audit-log", label: "Auditoria" },
];

function PortfolioContent() {
  const [opsV1, setOpsV1] = useState<Operation[]>([]);
  const [opsV2, setOpsV2] = useState<Operation[]>([]);
  const [opsMultipliers, setOpsMultipliers] = useState<Operation[]>([]);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadLocalLogs = useCallback(() => {
    setIsRefreshing(true);
    try {
      const storedV1 = localStorage.getItem(DERIV_V1_LOG_KEY);
      const storedV2 = localStorage.getItem(DERIV_V2_LOG_KEY);
      const storedMultipliers = localStorage.getItem(DERIV_MULTIPLIERS_LOG_KEY);

      setOpsV1(storedV1 ? JSON.parse(storedV1) : []);
      setOpsV2(storedV2 ? JSON.parse(storedV2) : []);
      setOpsMultipliers(storedMultipliers ? JSON.parse(storedMultipliers) : []);
    } catch (error) {
      console.error(
        "Portfolio Page: Failed to load logs from localStorage",
        error
      );
    } finally {
      window.setTimeout(() => setIsRefreshing(false), 200);
    }
  }, []);

  useEffect(() => {
    loadLocalLogs();
  }, [loadLocalLogs]);

  const allUniqueOperations = useMemo(() => {
    const combined = [
      ...opsV1.map((op) => ({ ...op, source: "V1" as const })),
      ...opsV2.map((op) => ({ ...op, source: "V2.5" as const })),
      ...opsMultipliers.map((op) => ({
        ...op,
        source: "Multiplicadores" as const,
      })),
    ];

    const uniqueOpsMap = new Map<number, (typeof combined)[0]>();
    combined.forEach((op) => {
      if (op && op.id) {
        uniqueOpsMap.set(op.id, op);
      }
    });

    return Array.from(uniqueOpsMap.values());
  }, [opsV1, opsV2, opsMultipliers]);

  const allOpenPositions = useMemo(() => {
    return allUniqueOperations
      .filter((op) => op && op.status === "pending")
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
  }, [allUniqueOperations]);

  const filteredOpenPositions = useMemo(() => {
    if (sourceFilter === "all") return allOpenPositions;
    return allOpenPositions.filter((op) => op.source === sourceFilter);
  }, [allOpenPositions, sourceFilter]);

  const totalOpenExposureUsd = useMemo(() => {
    return allOpenPositions.reduce(
      (acc, op) => acc + (typeof op.stake === "number" ? op.stake : 0),
      0
    );
  }, [allOpenPositions]);

  const sourceCounts = useMemo(() => {
    return {
      all: allOpenPositions.length,
      "V2.5": allOpenPositions.filter((op) => op.source === "V2.5").length,
      Multiplicadores: allOpenPositions.filter(
        (op) => op.source === "Multiplicadores"
      ).length,
      V1: allOpenPositions.filter((op) => op.source === "V1").length,
    };
  }, [allOpenPositions]);

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-6">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Principal &amp; Finanças · Snapshot Local · {allOpenPositions.length} posição(ões) aberta(s)
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Portfólio de Posições
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Consolidação das operações pendentes registradas nos laboratórios locais. Para cotações e gestão em tempo real, abra o laboratório Deriv correspondente.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadLocalLogs}
            className="h-10 sm:h-9 whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
          <OpenAjudaIaButton
            size="sm"
            variant="default"
            icon="sparkles"
            className="h-10 sm:h-9 whitespace-nowrap"
            options={{ tab: "mercado" }}
          >
            Pulso Deriv IA
          </OpenAjudaIaButton>
        </div>
      </header>

      <section
        data-tip="portfolio-summary"
        aria-label="Resumo do portfólio local"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4"
      >
        <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Posições Abertas</span>
            <Briefcase className="h-4 w-4 text-primary" />
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {allOpenPositions.length}
          </p>
          <p className="text-xs text-muted-foreground">
            Contratos com status pendente
          </p>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Exposição em Aberto</span>
            <DollarSign className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {usdFormatter.format(totalOpenExposureUsd)}
          </p>
          <p className="text-xs text-muted-foreground">
            Soma dos stakes pendentes em USD
          </p>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Registros Locais</span>
            <History className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {allUniqueOperations.length}
          </p>
          <p className="text-xs text-muted-foreground">
            Operações únicas salvas neste navegador
          </p>
        </div>
      </section>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filtrar posições por laboratório"
          className="flex flex-wrap rounded-lg border border-border bg-muted/40 p-0.5 self-start max-w-full"
        >
          {(
            [
              { value: "all", label: "Todas" },
              { value: "V2.5", label: "V2.5" },
              { value: "Multiplicadores", label: "Multiplicadores" },
              { value: "V1", label: "V1" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setSourceFilter(tab.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                sourceFilter === tab.value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label} ({sourceCounts[tab.value]})
            </button>
          ))}
        </div>

        <nav
          aria-label="Atalhos para laboratórios Deriv"
          className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Layers className="h-3.5 w-3.5" />
            Abrir laboratório:
          </span>
          {labShortcuts.map((lab) => (
            <Link
              key={lab.href}
              href={lab.href}
              className="inline-flex items-center gap-0.5 font-medium text-foreground/85 hover:text-primary transition-colors whitespace-nowrap"
            >
              {lab.label}
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
            </Link>
          ))}
        </nav>
      </div>

      <div data-tip="portfolio-positions">
        {filteredOpenPositions.length === 0 ? (
          <div className="rounded-2xl border border-border/80 bg-card p-6 sm:p-12 text-center space-y-3">
            <div className="h-12 w-12 rounded-2xl bg-muted/70 flex items-center justify-center text-muted-foreground mx-auto">
              <Activity className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold font-headline text-foreground">
              {sourceFilter === "all"
                ? "Nenhuma posição aberta no momento"
                : `Nenhuma posição aberta em ${sourceFilter}`}
            </h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Quando você abrir contratos de Opções ou Multiplicadores nos laboratórios Deriv, eles aparecerão consolidados aqui automaticamente.
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
              <Link
                href="/deriv-trader-digits"
                className="inline-flex items-center justify-center rounded-md bg-primary text-primary-foreground px-4 h-9 text-xs font-medium hover:bg-primary/90 transition-colors"
              >
                Abrir Deriv Digits
                <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
              </Link>
              <Link
                href="/apex-omni-desk-v10"
                className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 h-9 text-xs font-medium hover:bg-accent hover:text-accent-foreground transition-colors"
              >
                Abrir Apex Omni v10
              </Link>
              <Link
                href="/apex-hft-lab"
                className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 h-9 text-xs font-medium hover:bg-accent hover:text-accent-foreground transition-colors"
              >
                Abrir Apex HFT
              </Link>
            </div>
          </div>
        ) : (
          <OpenPositions
            title="Posições Abertas Consolidadas"
            description="Contratos de Opções e Multiplicadores ainda em aberto neste navegador."
            operations={filteredOpenPositions}
          />
        )}
      </div>
    </div>
  );
}

export default function PortfolioPage() {
  return <PortfolioContent />;
}
