// /src/components/budget/budget-overview.tsx
"use client";

import * as React from "react";
import { Progress } from "@/components/ui/progress";
import {
  deleteBudgetCategory,
  getBudgetData,
} from "@/services/financial-data-service";
import type { BudgetCategory } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import {
  Home,
  Utensils,
  Car,
  Ticket,
  ShoppingCart,
  MoreHorizontal,
  LucideIcon,
  Pencil,
  CheckCircle2,
  AlertTriangle,
  OctagonAlert,
  Wallet,
  TrendingDown,
  ShieldCheck,
  Trash2,
  Loader2,
  HeartPulse,
  GraduationCap,
  Sparkles,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { EditBudgetDialog } from "./edit-budget-dialog";
import { AddBudgetCategoryDialog } from "./add-budget-category-dialog";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { useToast } from "@/hooks/use-toast";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";

const categoryIcons: Record<string, LucideIcon> = {
  Moradia: Home,
  Alimentação: Utensils,
  Transporte: Car,
  Lazer: Ticket,
  Compras: ShoppingCart,
  Contas: Receipt,
  Saúde: HeartPulse,
  Educação: GraduationCap,
  Assinaturas: Sparkles,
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

export function BudgetOverview() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [budgetData, setBudgetData] = React.useState<BudgetCategory[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [deletingName, setDeletingName] = React.useState<string | null>(null);

  const activeUid = user?.uid || user?.id || "";

  const fetchBudgetData = React.useCallback(async () => {
    if (!activeUid) {
      setLoading(false);
      return;
    }
    try {
      const data = await getBudgetData(activeUid);
      setBudgetData(data);
    } catch (err) {
      console.error("Error fetching budget data:", err);
      toast({
        title: "Erro ao Carregar Orçamento",
        description: "Não foi possível buscar os dados do seu orçamento.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [activeUid, toast]);

  React.useEffect(() => {
    void fetchBudgetData();
  }, [fetchBudgetData]);

  React.useEffect(() => {
    return subscribeFinancialDataUpdates(
      () => {
        void fetchBudgetData();
      },
      { userId: activeUid || undefined, kinds: ["budget", "transaction"], revalidateOnFocus: true }
    );
  }, [activeUid, fetchBudgetData]);

  const handleBudgetUpdated = (updatedCategory: BudgetCategory) => {
    setBudgetData((currentData) => {
      const exists = currentData.some((cat) => cat.name === updatedCategory.name);
      if (!exists) return [...currentData, updatedCategory];
      return currentData.map((cat) =>
        cat.name === updatedCategory.name ? updatedCategory : cat
      );
    });
  };

  const handleDeleteCategory = async (categoryName: string) => {
    if (!activeUid) return;
    setDeletingName(categoryName);
    try {
      await deleteBudgetCategory(activeUid, categoryName);
      setBudgetData((prev) => prev.filter((c) => c.name !== categoryName));
      toast({
        title: "Categoria Removida",
        description: `"${categoryName}" foi removida do seu orçamento mensal.`,
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Erro ao Remover",
        description: err?.message || "Não foi possível remover a categoria.",
      });
    } finally {
      setDeletingName(null);
    }
  };

  const totals = React.useMemo(() => {
    const totalBudgeted = budgetData.reduce((acc, c) => acc + c.budgeted, 0);
    const totalSpent = budgetData.reduce((acc, c) => acc + c.spent, 0);
    const remaining = totalBudgeted - totalSpent;
    const pct = totalBudgeted > 0 ? (totalSpent / totalBudgeted) * 100 : 0;
    const alertCount = budgetData.filter(
      (c) => c.budgeted > 0 && c.spent / c.budgeted >= 0.8
    ).length;
    return { totalBudgeted, totalSpent, remaining, pct, alertCount };
  }, [budgetData]);

  const getStatusMeta = (progress: number, isUnbudgetedWithSpend = false) => {
    if (isUnbudgetedWithSpend) {
      return {
        label: "Sem limite definido",
        barClass: "bg-amber-500",
        textClass: "text-amber-600 dark:text-amber-400",
        Icon: AlertTriangle,
      };
    }
    if (progress > 100) {
      return {
        label: "Limite excedido",
        barClass: "bg-rose-500",
        textClass: "text-rose-600 dark:text-rose-400",
        Icon: OctagonAlert,
      };
    }
    if (progress >= 80) {
      return {
        label: "Atenção",
        barClass: "bg-amber-500",
        textClass: "text-amber-600 dark:text-amber-400",
        Icon: AlertTriangle,
      };
    }
    return {
      label: "Saudável",
      barClass: "bg-emerald-500",
      textClass: "text-emerald-600 dark:text-emerald-400",
      Icon: CheckCircle2,
    };
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div
          data-tip="budget-summary"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4"
        >
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-border/80 bg-card p-5 space-y-2.5"
            >
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-7 w-36" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-border/80 bg-card p-6 space-y-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <div className="flex justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-28" />
              </div>
              <Skeleton className="h-2.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section
        data-tip="budget-summary"
        aria-label="Resumo do orçamento mensal"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4"
      >
        <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Orçamento Total</span>
            <Wallet className="h-4 w-4 text-primary" />
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {formatBrl(totals.totalBudgeted)}
          </p>
          <p className="text-xs text-muted-foreground">
            {budgetData.length} categoria(s) monitorada(s)
          </p>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Total Consumido</span>
            <TrendingDown className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {formatBrl(totals.totalSpent)}
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
              <span>{totals.pct.toFixed(0)}% do teto global</span>
              {totals.alertCount > 0 && (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  {totals.alertCount} em alerta
                </span>
              )}
            </div>
            <Progress
              value={Math.min(totals.pct, 100)}
              className="h-1.5"
              indicatorClassName={getStatusMeta(totals.pct).barClass}
            />
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>{totals.remaining >= 0 ? "Folga Disponível" : "Excesso no Ciclo"}</span>
            <ShieldCheck
              className={`h-4 w-4 ${
                totals.remaining >= 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            />
          </div>
          <p
            className={`text-2xl font-bold tracking-tight tabular-nums ${
              totals.remaining >= 0
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {formatBrl(Math.abs(totals.remaining))}
          </p>
          <p className="text-xs text-muted-foreground">
            {totals.remaining >= 0
              ? "Margem livre dentro dos tetos planejados"
              : "Acima do limite mensal consolidado"}
          </p>
        </div>
      </section>

      <section className="rounded-2xl border border-border/80 bg-card overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold font-headline text-foreground">
              Limites por Categoria
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Lance gastos direto na categoria, ajuste o limite ou crie novas categorias pelo botão ou por voz.
            </p>
          </div>
          <AddBudgetCategoryDialog
            variant="outline"
            size="sm"
            className="h-9 self-start sm:self-auto whitespace-nowrap"
            onCategoryAdded={handleBudgetUpdated}
          />
        </div>

        {budgetData.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-12 px-4 space-y-3">
            <Wallet className="h-9 w-9 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">
              Nenhuma categoria de orçamento configurada
            </p>
            <p className="text-xs text-muted-foreground max-w-md">
              Crie sua primeira categoria manualmente ou peça por voz à Ajuda IA.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <AddBudgetCategoryDialog
                variant="default"
                size="sm"
                onCategoryAdded={handleBudgetUpdated}
              />
              <OpenAjudaIaButton
                size="sm"
                variant="outline"
                icon="mic"
                options={{ tab: "chat", startVoice: true }}
              >
                Criar limite por voz
              </OpenAjudaIaButton>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {budgetData.map((category) => {
              const isUnbudgetedWithSpend = category.budgeted === 0 && category.spent > 0;
              const progress =
                category.budgeted > 0
                  ? (category.spent / category.budgeted) * 100
                  : category.spent > 0
                    ? 100
                    : 0;
              const diff = category.budgeted - category.spent;
              const Icon = categoryIcons[category.name] || MoreHorizontal;
              const status = getStatusMeta(progress, isUnbudgetedWithSpend);
              const StatusIcon = status.Icon;
              const isRemoving = deletingName === category.name;

              return (
                <div
                  key={category.name}
                  className="p-4 sm:px-6 sm:py-5 space-y-3 hover:bg-muted/25 transition-colors"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="h-9 w-9 rounded-xl bg-muted/70 flex items-center justify-center text-foreground shrink-0">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm sm:text-base font-semibold text-foreground">
                            {category.name}
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-medium ${status.textClass}`}
                          >
                            <StatusIcon className="h-3.5 w-3.5" />
                            {status.label}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {isUnbudgetedWithSpend
                            ? "Gasto registrado sem teto mensal — clique em Ajustar para definir limite"
                            : diff >= 0
                              ? `Restam ${formatBrl(diff)} neste mês`
                              : `Excedeu em ${formatBrl(Math.abs(diff))}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 sm:gap-3">
                      <div className="text-left md:text-right tabular-nums mr-auto md:mr-1">
                        <p className="text-sm font-semibold text-foreground">
                          {formatBrl(category.spent)}{" "}
                          <span className="font-normal text-muted-foreground">
                            / {formatBrl(category.budgeted)}
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {isUnbudgetedWithSpend ? "Sem teto" : `${Math.round(progress)}% utilizado`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <AddTransactionDialog
                          defaultType="expense"
                          defaultCategory={category.name}
                          triggerLabel="Lançar"
                          variant="secondary"
                          size="sm"
                          className="h-8 px-2.5 text-xs whitespace-nowrap"
                        />

                        <EditBudgetDialog
                          category={category}
                          onBudgetUpdated={handleBudgetUpdated}
                        >
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 px-2.5 text-xs whitespace-nowrap"
                            aria-label={`Editar limite de ${category.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5 sm:mr-1.5" />
                            <span className="hidden sm:inline">Ajustar</span>
                          </Button>
                        </EditBudgetDialog>

                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                              aria-label={`Remover categoria ${category.name}`}
                              disabled={isRemoving}
                            >
                              {isRemoving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Remover categoria &ldquo;{category.name}&rdquo;?</AlertDialogTitle>
                              <AlertDialogDescription>
                                A categoria será removida do seu orçamento mensal. Os lançamentos já registrados continuam salvos no extrato.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancelar</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => handleDeleteCategory(category.name)}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                Remover
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </div>
                  </div>

                  <Progress
                    value={Math.min(progress, 100)}
                    className="h-2"
                    indicatorClassName={status.barClass}
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
