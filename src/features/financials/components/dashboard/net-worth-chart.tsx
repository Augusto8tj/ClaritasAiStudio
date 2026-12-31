// /src/features/financials/components/dashboard/net-worth-chart.tsx
'use client';

import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { FINANCIAL_DATA_UPDATED_EVENT, openAjudaIa } from "@/lib/ajudaIaEvents";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { getTransactions } from "@/services/financial-data-service";
import type { Transaction } from "@/lib/types";
import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ArrowUpRight } from "lucide-react";

interface ChartDataPoint {
  name: string;
  netWorth: number;
}

const months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

const getInitialData = (): ChartDataPoint[] => months.map((m) => ({ name: m, netWorth: 0 }));

function processData(transactions: Transaction[]): ChartDataPoint[] {
  const monthlyData: Record<string, { income: number; expenses: number }> = {};

  const currentYear = new Date().getFullYear();
  for (let i = 0; i < 12; i++) {
    const monthKey = `${currentYear}-${String(i + 1).padStart(2, "0")}`;
    monthlyData[monthKey] = { income: 0, expenses: 0 };
  }

  transactions.forEach((t) => {
    try {
      const transactionDate = new Date(t.date);
      if (transactionDate.getFullYear() !== currentYear) return;

      const monthKey = `${currentYear}-${String(transactionDate.getUTCMonth() + 1).padStart(2, "0")}`;

      if (monthlyData[monthKey]) {
        if (t.type === "income") {
          monthlyData[monthKey].income += t.amount;
        } else {
          monthlyData[monthKey].expenses += t.amount;
        }
      }
    } catch (e) {
      console.error("Invalid date format for transaction:", t);
    }
  });

  let cumulativeNetWorth = 0;
  return months.map((monthName, index) => {
    const monthKey = `${currentYear}-${String(index + 1).padStart(2, "0")}`;
    const monthBalance = (monthlyData[monthKey]?.income || 0) - (monthlyData[monthKey]?.expenses || 0);
    cumulativeNetWorth += monthBalance;
    return {
      name: monthName,
      netWorth: cumulativeNetWorth,
    };
  });
}

export function NetWorthChart() {
  const { user } = useAuth();
  const [data, setData] = useState<ChartDataPoint[]>(getInitialData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const transactions = await getTransactions(user.uid);
      setData(processData(transactions));
    } catch (err) {
      console.error("[NetWorthChart] Data Error:", err);
      setError("Não foi possível carregar os dados de transações.");
      setData(getInitialData());
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchData();
    const handleUpdated = () => {
      void fetchData();
    };
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, handleUpdated);
    return () => window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, handleUpdated);
  }, [fetchData]);

  const latestValue = data[data.length - 1]?.netWorth ?? 0;

  if (loading) {
    return (
      <Card className="lg:col-span-4">
        <CardHeader>
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-[320px] w-full rounded-lg" />
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="lg:col-span-4">
        <CardHeader>
          <CardTitle className="text-destructive">Falha ao carregar patrimônio</CardTitle>
          <CardDescription>{error}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex h-[320px] w-full flex-col items-center justify-center gap-3 text-center">
            <p className="text-sm text-muted-foreground max-w-sm">
              Verifique sua conexão com a planilha ou tente recarregar os lançamentos.
            </p>
            <Button variant="outline" size="sm" onClick={fetchData}>
              Tentar novamente
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (data.every((d) => d.netWorth === 0)) {
    return (
      <Card className="lg:col-span-4 flex flex-col">
        <CardHeader>
          <CardTitle>Evolução Patrimonial</CardTitle>
          <CardDescription>Acumulado mensal de receitas menos despesas no ano corrente.</CardDescription>
        </CardHeader>
        <CardContent className="flex-1 flex items-center justify-center">
          <div className="flex h-[300px] w-full flex-col items-center justify-center gap-3 text-center px-4">
            <p className="text-sm font-medium text-foreground">Sem histórico patrimonial neste ano</p>
            <p className="text-xs text-muted-foreground max-w-sm">
              Registre sua primeira receita ou despesa por voz ou texto na Ajuda IA Claritas para visualizar a curva acumulada.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-1"
              onClick={() => openAjudaIa({ tab: "copiloto" })}
            >
              Registrar lançamento com Ajuda IA
              <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="lg:col-span-4 flex flex-col">
      <CardHeader className="flex flex-row items-start justify-between gap-4 pb-4">
        <div>
          <CardTitle>Evolução Patrimonial</CardTitle>
          <CardDescription>Saldo acumulado mensal em {new Date().getFullYear()}.</CardDescription>
        </div>
        <div className="text-right shrink-0">
          <div className="text-xs text-muted-foreground">Acumulado</div>
          <div className="text-lg font-semibold font-headline tabular-nums text-foreground">
            {latestValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 pl-2 pr-4 pb-5">
        <ResponsiveContainer width="100%" height={310}>
          <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="claritasNetWorthFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.22} />
                <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0.0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis
              dataKey="name"
              stroke="hsl(var(--muted-foreground))"
              fontSize={12}
              tickLine={false}
              axisLine={false}
              dy={6}
            />
            <YAxis
              stroke="hsl(var(--muted-foreground))"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              width={58}
              tickFormatter={(value) =>
                Math.abs(value) >= 1000 ? `R$${(value / 1000).toFixed(1)}k` : `R$${value}`
              }
            />
            <Tooltip
              formatter={(value: number) => [
                value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
                "Acumulado",
              ]}
              labelStyle={{ color: "hsl(var(--muted-foreground))", fontSize: 12, marginBottom: 4 }}
              contentStyle={{
                backgroundColor: "hsl(var(--popover))",
                borderColor: "hsl(var(--border))",
                borderRadius: "0.625rem",
                fontSize: 13,
                boxShadow: "0 4px 12px rgba(15, 23, 42, 0.08)",
              }}
            />
            <Area
              type="monotone"
              dataKey="netWorth"
              stroke="hsl(var(--primary))"
              strokeWidth={2.25}
              fill="url(#claritasNetWorthFill)"
              activeDot={{ r: 5, fill: "hsl(var(--primary))", stroke: "hsl(var(--card))", strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
