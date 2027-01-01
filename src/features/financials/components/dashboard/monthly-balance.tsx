// /src/features/financials/components/dashboard/monthly-balance.tsx
'use client';

import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { getFinancialSummary } from "@/services/financial-data-service";
import { useEffect, useState, useCallback } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";
import { ArrowUpRight } from "lucide-react";

const formatBRL = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function BalanceSkeleton() {
  return (
    <Card className="rounded-2xl border-border/80">
      <CardHeader>
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-4 w-52" />
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-2.5 w-full" />
        <Skeleton className="h-4 w-full" />
      </CardContent>
    </Card>
  );
}

export function MonthlyBalance() {
  const { user } = useAuth();
  const [summary, setSummary] = useState({ income: 0, expenses: 0, balance: 0 });
  const [loading, setLoading] = useState(true);

  const activeUid = user?.uid || user?.id || "";

  const fetchSummary = useCallback(async (silent = false) => {
    if (!activeUid) {
      setLoading(false);
      setSummary({ income: 0, expenses: 0, balance: 0 });
      return;
    }
    if (!silent) setLoading(true);
    try {
      const data = await getFinancialSummary(activeUid);
      setSummary(data);
    } catch (error) {
      console.error("Failed to fetch financial summary:", error);
      setSummary({ income: 0, expenses: 0, balance: 0 });
    } finally {
      setLoading(false);
    }
  }, [activeUid]);

  useEffect(() => {
    void fetchSummary(false);
    return subscribeFinancialDataUpdates(
      () => {
        void fetchSummary(true);
      },
      { userId: activeUid || undefined, kinds: ["transaction"], revalidateOnFocus: true }
    );
  }, [activeUid, fetchSummary]);

  if (loading) {
    return <BalanceSkeleton />;
  }

  const { income, expenses, balance } = summary;
  const rawRatio = income > 0 ? (expenses / income) * 100 : 0;
  const progress = Math.min(100, Math.max(0, rawRatio));

  const statusText =
    income <= 0
      ? "Sem receita no ciclo"
      : rawRatio >= 100
        ? "Acima da receita"
        : rawRatio >= 80
          ? "Atenção ao ritmo de gastos"
          : "Ritmo saudável";

  const statusColor =
    income <= 0
      ? "text-muted-foreground"
      : rawRatio >= 100
        ? "text-destructive"
        : rawRatio >= 80
          ? "text-amber-600 dark:text-amber-400"
          : "text-emerald-600 dark:text-emerald-400";

  return (
    <Card className="rounded-2xl border-border/80">
      <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="font-headline text-base">Balanço Mensal</CardTitle>
          <CardDescription>Comprometimento da receita no ciclo atual.</CardDescription>
        </div>
        <Link
          href="/budget"
          className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-0.5 whitespace-nowrap shrink-0"
        >
          Orçamento
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">Despesas</span>
            <span className="font-semibold font-mono tabular-nums text-foreground">
              {formatBRL(expenses)}
            </span>
          </div>
          <Progress
            value={progress}
            className="h-2.5"
            indicatorClassName={
              rawRatio >= 100
                ? "bg-destructive"
                : rawRatio >= 80
                  ? "bg-amber-500"
                  : "bg-primary"
            }
          />
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">Receitas</span>
            <span className="font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatBRL(income)}
            </span>
          </div>
        </div>

        <div className="pt-3 border-t border-border/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={`font-medium ${statusColor}`}>{statusText}</span>
          <span className="text-muted-foreground tabular-nums">
            {income > 0 ? `${rawRatio.toFixed(1)}% comprometido` : "0,0%"} · Folga{" "}
            <strong className="font-mono text-foreground">{formatBRL(balance)}</strong>
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
