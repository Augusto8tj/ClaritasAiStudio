// /src/components/analysis/spending-chart.tsx
"use client";

import * as React from "react";
import { Label, Pie, PieChart, Cell } from "recharts";
import {
  getTransactions,
  getExpenseCategories,
  normalizeCategoryKey,
} from "@/services/financial-data-service";
import type { Transaction } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";
import {
  ArrowDownRight,
  ArrowUpRight,
  Car,
  Home,
  MoreHorizontal,
  PieChart as PieChartIcon,
  Receipt,
  Scale,
  ShoppingCart,
  Ticket,
  Utensils,
} from "lucide-react";

const chartConfig = {
  amount: {
    label: "Valor",
  },
  Moradia: { label: "Moradia", color: "hsl(var(--chart-1))" },
  Alimentação: { label: "Alimentação", color: "hsl(var(--chart-2))" },
  Transporte: { label: "Transporte", color: "hsl(var(--chart-3))" },
  Lazer: { label: "Lazer", color: "hsl(var(--chart-4))" },
  Compras: { label: "Compras", color: "hsl(var(--chart-5))" },
  Outros: { label: "Outros", color: "hsl(var(--muted-foreground))" },
  Contas: { label: "Contas", color: "hsl(var(--chart-3))" },
};

type ChartConfigKey = keyof typeof chartConfig;

const categoryIcons: Record<string, React.ComponentType<{ className?: string }>> = {
  Moradia: Home,
  Alimentação: Utensils,
  Transporte: Car,
  Lazer: Ticket,
  Compras: ShoppingCart,
  Contas: Receipt,
  Outros: MoreHorizontal,
};

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});

function formatBrl(value: number) {
  return brlFormatter.format(value);
}

interface CategoryDatum {
  category: string;
  amount: number;
  percentage: number;
  count: number;
  fill: string;
}

export function AnalysisSummaryStrip() {
  const { user } = useAuth();
  const [loading, setLoading] = React.useState(true);
  const [stats, setStats] = React.useState({
    income: 0,
    expenses: 0,
    balance: 0,
    count: 0,
  });

  const activeUid = user?.uid || user?.id || "";

  const loadSummary = React.useCallback(async () => {
    if (!activeUid) {
      setLoading(false);
      return;
    }
    try {
      const transactions = await getTransactions(activeUid);
      const income = transactions
        .filter((t) => t.type === "income")
        .reduce((acc, curr) => acc + curr.amount, 0);
      const expenses = transactions
        .filter((t) => t.type === "expense")
        .reduce((acc, curr) => acc + curr.amount, 0);

      setStats({
        income,
        expenses,
        balance: income - expenses,
        count: transactions.length,
      });
    } catch (err) {
      console.error("Error fetching analysis KPIs:", err);
    } finally {
      setLoading(false);
    }
  }, [activeUid]);

  React.useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  React.useEffect(() => {
    return subscribeFinancialDataUpdates(
      () => {
        void loadSummary();
      },
      { userId: activeUid || undefined, kinds: ["transaction"], revalidateOnFocus: true }
    );
  }, [activeUid, loadSummary]);

  if (loading) {
    return (
      <section
        data-tip="analysis-kpis"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
      >
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 space-y-2.5"
          >
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </section>
    );
  }

  const savingsRate =
    stats.income > 0 ? Math.round(((stats.income - stats.expenses) / stats.income) * 100) : 0;

  return (
    <section
      data-tip="analysis-kpis"
      aria-label="Resumo do fluxo de caixa"
      className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
    >
      <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Receitas</span>
          <ArrowUpRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        </div>
        <p className="text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-foreground">
          {formatBrl(stats.income)}
        </p>
        <p className="text-xs text-muted-foreground">Entradas registradas</p>
      </div>

      <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Despesas</span>
          <ArrowDownRight className="h-4 w-4 text-rose-600 dark:text-rose-400" />
        </div>
        <p className="text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-foreground">
          {formatBrl(stats.expenses)}
        </p>
        <p className="text-xs text-muted-foreground">Saídas acumuladas</p>
      </div>

      <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Saldo Líquido</span>
          <Scale className="h-4 w-4 text-primary" />
        </div>
        <p
          className={`text-xl sm:text-2xl font-bold tracking-tight tabular-nums ${
            stats.balance >= 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
        >
          {formatBrl(stats.balance)}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {stats.income > 0 ? `Taxa de poupança: ${savingsRate}%` : "Aguardando receitas"}
        </p>
      </div>

      <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Lançamentos</span>
          <Receipt className="h-4 w-4 text-muted-foreground" />
        </div>
        <p className="text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-foreground">
          {stats.count}
        </p>
        <p className="text-xs text-muted-foreground">Movimentações no histórico</p>
      </div>
    </section>
  );
}

export function SpendingChart() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [chartData, setChartData] = React.useState<CategoryDatum[]>([]);
  const [totalAmount, setTotalAmount] = React.useState(0);
  const [loading, setLoading] = React.useState(true);

  const activeUid = user?.uid || user?.id || "";

  const fetchData = React.useCallback(async () => {
    if (!activeUid) {
      setLoading(false);
      return;
    }
    try {
      const [transactions, categories] = await Promise.all([
        getTransactions(activeUid),
        getExpenseCategories(activeUid),
      ]);

      const expenses = transactions.filter((t: Transaction) => t.type === "expense");
      const total = expenses.reduce((acc, curr) => acc + curr.amount, 0);
      setTotalAmount(total);

      const displayByNorm = new Map<string, string>();
      for (const cat of categories) {
        const clean = cat.trim();
        const norm = normalizeCategoryKey(clean);
        if (norm && !displayByNorm.has(norm)) {
          displayByNorm.set(norm, clean);
        }
      }
      for (const e of expenses) {
        const clean = (e.category || "Outros").trim() || "Outros";
        const norm = normalizeCategoryKey(clean);
        if (norm && !displayByNorm.has(norm)) {
          displayByNorm.set(norm, clean);
        }
      }

      const dataByCategory: CategoryDatum[] = Array.from(displayByNorm.entries())
        .map(([norm, category]) => {
          const matching = expenses.filter(
            (t) => normalizeCategoryKey(t.category || "Outros") === norm
          );
          const amount = matching.reduce((acc, curr) => acc + curr.amount, 0);
          const colorKey = category as ChartConfigKey;
          const configEntry = (chartConfig[colorKey] || chartConfig.Outros) as {
            label: string;
            color: string;
          };
          return {
            category,
            amount,
            percentage: total > 0 ? (amount / total) * 100 : 0,
            count: matching.length,
            fill: configEntry.color,
          };
        })
        .filter((item) => item.amount > 0)
        .sort((a, b) => b.amount - a.amount);

      setChartData(dataByCategory);
    } catch (err) {
      console.error("Error fetching spending chart data:", err);
      toast({
        title: "Erro ao Carregar Gráfico",
        description: "Não foi possível buscar os dados de despesas.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [activeUid, toast]);

  React.useEffect(() => {
    void fetchData();
  }, [fetchData]);

  React.useEffect(() => {
    return subscribeFinancialDataUpdates(
      () => {
        void fetchData();
      },
      { userId: activeUid || undefined, kinds: ["transaction", "budget"], revalidateOnFocus: true }
    );
  }, [activeUid, fetchData]);

  return (
    <section className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-5 border-b border-border/60">
        <div>
          <h2 className="text-base sm:text-lg font-semibold font-headline text-foreground">
            Distribuição por Categoria
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Proporção das despesas registradas e ranking de impacto no orçamento.
          </p>
        </div>
        {chartData.length > 0 && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {chartData.length} categoria(s) ativa(s) · Maior peso:{" "}
            <span className="font-medium text-foreground">{chartData[0].category}</span>
          </p>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-6 items-center">
          <div className="lg:col-span-5 flex justify-center">
            <Skeleton className="h-[240px] w-[240px] rounded-full" />
          </div>
          <div className="lg:col-span-7 space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <div className="flex justify-between">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-24" />
                </div>
                <Skeleton className="h-2 w-full rounded-full" />
              </div>
            ))}
          </div>
        </div>
      ) : chartData.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-12 px-4 space-y-3">
          <div className="h-12 w-12 rounded-2xl bg-muted/70 flex items-center justify-center text-muted-foreground">
            <PieChartIcon className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-foreground">
              Nenhuma despesa registrada ainda
            </h3>
            <p className="text-sm text-muted-foreground max-w-md">
              Assim que você registrar seus gastos, o gráfico e o ranking por categoria aparecem aqui automaticamente.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <AddTransactionDialog
              defaultType="expense"
              triggerLabel="Registrar Despesa"
              variant="default"
              size="sm"
            />
            <OpenAjudaIaButton
              size="sm"
              variant="outline"
              icon="mic"
              options={{ tab: "chat", startVoice: true }}
            >
              Registrar por voz
            </OpenAjudaIaButton>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-6 items-center">
          <div className="lg:col-span-5 flex items-center justify-center">
            <ChartContainer
              config={chartConfig as any}
              className="mx-auto aspect-square h-[260px] sm:h-[280px] w-full max-w-[280px]"
            >
              <PieChart>
                <ChartTooltip
                  cursor={false}
                  content={<ChartTooltipContent hideLabel />}
                />
                <Pie
                  data={chartData}
                  dataKey="amount"
                  nameKey="category"
                  innerRadius={78}
                  outerRadius={112}
                  paddingAngle={2}
                  strokeWidth={2}
                >
                  {chartData.map((entry) => (
                    <Cell key={`cell-${entry.category}`} fill={entry.fill} />
                  ))}
                  <Label
                    content={({ viewBox }) => {
                      if (
                        viewBox &&
                        "cx" in viewBox &&
                        "cy" in viewBox &&
                        viewBox.cx !== undefined &&
                        viewBox.cy !== undefined
                      ) {
                        return (
                          <text
                            x={viewBox.cx}
                            y={viewBox.cy}
                            textAnchor="middle"
                            dominantBaseline="middle"
                          >
                            <tspan
                              x={viewBox.cx}
                              y={(viewBox.cy || 0) - 12}
                              className="fill-muted-foreground text-xs font-medium"
                            >
                              Gasto Total
                            </tspan>
                            <tspan
                              x={viewBox.cx}
                              y={(viewBox.cy || 0) + 12}
                              className="fill-foreground text-lg sm:text-xl font-bold tabular-nums"
                            >
                              {formatBrl(totalAmount)}
                            </tspan>
                          </text>
                        );
                      }
                      return null;
                    }}
                  />
                </Pie>
              </PieChart>
            </ChartContainer>
          </div>

          <div className="lg:col-span-7 space-y-4">
            {chartData.map((item) => {
              const Icon = categoryIcons[item.category] || MoreHorizontal;
              return (
                <div key={item.category} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0 bg-muted/70 text-foreground"
                        aria-hidden="true"
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-foreground truncate">
                          {item.category}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {item.count} lançamento{item.count === 1 ? "" : "s"}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <p className="font-semibold text-foreground">
                        {formatBrl(item.amount)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {item.percentage.toFixed(1)}%
                      </p>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted/70 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.max(item.percentage, 2)}%`,
                        backgroundColor: item.fill,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
