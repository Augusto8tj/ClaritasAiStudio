// /src/features/financials/components/dashboard/monthly-balance.tsx
'use client';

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
import { FINANCIAL_DATA_UPDATED_EVENT } from "@/lib/ajudaIaEvents";

function BalanceSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-4 w-52" />
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-4 w-full" />
      </CardContent>
    </Card>
  );
}

export function MonthlyBalance() {
  const { user } = useAuth();
  const [summary, setSummary] = useState({ income: 0, expenses: 0, balance: 0 });
  const [loading, setLoading] = useState(true);

  const fetchSummary = useCallback(async () => {
    if (!user) {
      setLoading(false);
      setSummary({ income: 0, expenses: 0, balance: 0 });
      return;
    }
    setLoading(true);
    try {
      const data = await getFinancialSummary(user.uid);
      setSummary(data);
    } catch (error) {
      console.error("Failed to fetch financial summary:", error);
      setSummary({ income: 0, expenses: 0, balance: 0 });
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchSummary();
    const handleUpdated = () => {
      void fetchSummary();
    };
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, handleUpdated);
    return () => window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, handleUpdated);
  }, [fetchSummary]);

  if (loading) {
    return <BalanceSkeleton />;
  }

  const { income, expenses } = summary;
  const progress = income > 0 ? Math.min(100, (expenses / income) * 100) : 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>Balanço Mensal</CardTitle>
        <CardDescription>Comprometimento da receita no ciclo atual.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">Despesas</span>
            <span className="font-semibold tabular-nums text-foreground">
              {expenses.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
            </span>
          </div>
          <Progress value={progress} className="h-2" />
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">Receita</span>
            <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {income.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
            </span>
          </div>
        </div>
        <div className="pt-2 border-t border-border/70 flex items-center justify-between text-xs text-muted-foreground">
          <span>Índice de consumo</span>
          <span className="font-mono font-medium text-foreground tabular-nums">
            {income > 0 ? `${progress.toFixed(1)}%` : "0.0%"}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
