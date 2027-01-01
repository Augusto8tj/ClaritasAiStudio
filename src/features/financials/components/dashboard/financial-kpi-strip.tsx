// /src/features/financials/components/dashboard/financial-kpi-strip.tsx
'use client';

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { getFinancialSummary } from "@/services/financial-data-service";
import { Skeleton } from "@/components/ui/skeleton";
import { subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";

const formatBRL = (value: number) =>
  value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
  });

export function FinancialKpiStrip() {
  const { user } = useAuth();
  const [summary, setSummary] = useState({ income: 0, expenses: 0, balance: 0 });
  const [loading, setLoading] = useState(true);

  const activeUid = user?.uid || user?.id || "";

  const loadSummary = useCallback(async (silent = false) => {
    if (!activeUid) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const data = await getFinancialSummary(activeUid);
      setSummary(data);
    } catch (error) {
      console.error("[FinancialKpiStrip] Failed to fetch summary:", error);
      setSummary({ income: 0, expenses: 0, balance: 0 });
    } finally {
      setLoading(false);
    }
  }, [activeUid]);

  useEffect(() => {
    void loadSummary(false);
    return subscribeFinancialDataUpdates(
      () => {
        void loadSummary(true);
      },
      { userId: activeUid || undefined, kinds: ["transaction"], revalidateOnFocus: true }
    );
  }, [activeUid, loadSummary]);

  const savingsRate =
    summary.income > 0 ? ((summary.income - summary.expenses) / summary.income) * 100 : 0;
  const expenseRatio = summary.income > 0 ? (summary.expenses / summary.income) * 100 : 0;

  if (loading) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border/70">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="p-5 sm:p-6 space-y-3">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-3.5 w-24" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <section
      aria-label="Indicadores financeiros do mês"
      data-tip="dashboard-kpis"
      className="rounded-2xl border border-border/80 bg-card overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border/70"
    >
      <div className="p-5 sm:p-6 flex flex-col justify-between gap-2.5 transition-colors hover:bg-muted/25">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Saldo Líquido do Mês</span>
          <Link
            href="/analysis"
            className="text-[11px] font-medium text-primary hover:underline whitespace-nowrap shrink-0"
          >
            Extrato
          </Link>
        </div>
        <div className="text-2xl sm:text-[26px] font-bold tracking-tight font-headline tabular-nums text-foreground">
          {formatBRL(summary.balance)}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {summary.balance > 0 ? (
            <>
              <ArrowUpRight className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                Superávit positivo
              </span>
            </>
          ) : summary.balance < 0 ? (
            <>
              <ArrowDownRight className="h-3.5 w-3.5 text-destructive shrink-0" />
              <span className="text-destructive font-medium">Déficit no ciclo</span>
            </>
          ) : (
            <>
              <Minus className="h-3.5 w-3.5 shrink-0" />
              <span>Sem movimentação</span>
            </>
          )}
        </div>
      </div>

      <div className="p-5 sm:p-6 flex flex-col justify-between gap-2.5 transition-colors hover:bg-muted/25">
        <span className="text-xs font-medium text-muted-foreground">Receitas do Período</span>
        <div className="text-2xl sm:text-[26px] font-bold tracking-tight font-headline tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatBRL(summary.income)}
        </div>
        <span className="text-xs text-muted-foreground">Entradas consolidadas no mês</span>
      </div>

      <div className="p-5 sm:p-6 flex flex-col justify-between gap-2.5 transition-colors hover:bg-muted/25">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Despesas do Período</span>
          <Link
            href="/budget"
            className="text-[11px] font-medium text-primary hover:underline whitespace-nowrap shrink-0"
          >
            Limites
          </Link>
        </div>
        <div className="text-2xl sm:text-[26px] font-bold tracking-tight font-headline tabular-nums text-foreground">
          {formatBRL(summary.expenses)}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {summary.income > 0
            ? `${expenseRatio.toFixed(1)}% da receita comprometida`
            : "Nenhuma receita registrada"}
        </span>
      </div>

      <div className="p-5 sm:p-6 flex flex-col justify-between gap-2.5 transition-colors hover:bg-muted/25">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Taxa de Poupança</span>
          <Link
            href="/goals"
            className="text-[11px] font-medium text-primary hover:underline whitespace-nowrap shrink-0"
          >
            Metas
          </Link>
        </div>
        <div
          className={`text-2xl sm:text-[26px] font-bold tracking-tight font-headline tabular-nums ${
            savingsRate >= 20
              ? "text-emerald-600 dark:text-emerald-400"
              : savingsRate < 0
                ? "text-destructive"
                : "text-foreground"
          }`}
        >
          {savingsRate.toFixed(1)}%
        </div>
        <span className="text-xs text-muted-foreground">
          {savingsRate >= 20
            ? "Acima da meta saudável (20%)"
            : savingsRate > 0
              ? "Margem positiva em construção"
              : "Aguardando lançamentos"}
        </span>
      </div>
    </section>
  );
}
