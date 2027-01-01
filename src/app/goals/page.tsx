// /src/app/goals/page.tsx
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GoalCard } from "@/features/financials/components/goals/goal-card";
import { AddGoalDialog } from "@/features/financials/components/goals/add-goal-dialog";
import { getGoals } from "@/services/financial-data-service";
import type { Goal } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { PiggyBank, Target, Trophy } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});

export default function GoalsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);

  const activeUid = user?.uid || user?.id || "";

  const fetchGoals = useCallback(async () => {
    if (!activeUid) {
      setLoading(false);
      return;
    }

    try {
      const fetchedGoals = await getGoals(activeUid);
      setGoals(fetchedGoals);
    } catch (error) {
      console.error("Erro ao buscar metas:", error);
      toast({
        variant: "destructive",
        title: "Erro ao carregar metas",
        description:
          "Não foi possível carregar suas metas. Tente sincronizar novamente.",
      });
    } finally {
      setLoading(false);
    }
  }, [activeUid, toast]);

  useEffect(() => {
    void fetchGoals();
  }, [fetchGoals]);

  useEffect(() => {
    return subscribeFinancialDataUpdates(
      () => {
        void fetchGoals();
      },
      { userId: activeUid || undefined, kinds: ["goal"], revalidateOnFocus: true }
    );
  }, [activeUid, fetchGoals]);

  const handleGoalAdded = (newGoal: Goal) => {
    setGoals((prevGoals) => {
      if (prevGoals.some((g) => g.id === newGoal.id)) return prevGoals;
      return [...prevGoals, newGoal];
    });
  };

  const handleGoalDeleted = (deletedGoalId: string) => {
    setGoals((prevGoals) =>
      prevGoals.filter((goal) => goal.id !== deletedGoalId)
    );
  };

  const handleGoalUpdated = (updatedGoal: Goal) => {
    setGoals((prevGoals) =>
      prevGoals.map((goal) => (goal.id === updatedGoal.id ? updatedGoal : goal))
    );
  };

  const summary = useMemo(() => {
    const totalSaved = goals.reduce((acc, g) => acc + (g.currentAmount || 0), 0);
    const totalTarget = goals.reduce((acc, g) => acc + (g.targetAmount || 0), 0);
    const overallProgress =
      totalTarget > 0 ? Math.min((totalSaved / totalTarget) * 100, 100) : 0;
    const completedCount = goals.filter(
      (g) => g.targetAmount > 0 && g.currentAmount >= g.targetAmount
    ).length;
    return { totalSaved, totalTarget, overallProgress, completedCount };
  }, [goals]);

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Principal &amp; Finanças · Objetivos de Longo Prazo
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Metas Financeiras
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Transforme sonhos e reservas em marcos acompanháveis, projete prazos com juros compostos e crie novas metas por voz.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto [&>button]:w-full sm:[&>button]:w-auto" data-tip="goals-add-btn">
          <AddGoalDialog onGoalAdded={handleGoalAdded} />
          <OpenAjudaIaButton
            size="sm"
            variant="outline"
            icon="mic"
            className="h-10 sm:h-9 whitespace-nowrap"
            options={{ tab: "chat", startVoice: true }}
          >
            Criar por Voz
          </OpenAjudaIaButton>
        </div>
      </header>

      <section
        data-tip="goals-summary"
        aria-label="Resumo das metas financeiras"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4"
      >
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-border/80 bg-card p-5 space-y-2.5"
            >
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-7 w-36" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))
        ) : (
          <>
            <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Total Acumulado</span>
                <PiggyBank className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {brlFormatter.format(summary.totalSaved)}
              </p>
              <p className="text-xs text-muted-foreground">
                Distribuído em {goals.length} meta{goals.length === 1 ? "" : "s"} ativa{goals.length === 1 ? "" : "s"}
              </p>
            </div>

            <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Objetivo Consolidado</span>
                <Target className="h-4 w-4 text-primary" />
              </div>
              <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {brlFormatter.format(summary.totalTarget)}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                Faltam {brlFormatter.format(Math.max(summary.totalTarget - summary.totalSaved, 0))} no total
              </p>
            </div>

            <div className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Progresso Global</span>
                <Trophy className="h-4 w-4 text-amber-500" />
              </div>
              <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {Math.round(summary.overallProgress)}%
              </p>
              <div className="space-y-1.5">
                <Progress value={summary.overallProgress} className="h-1.5" />
                <p className="text-xs text-muted-foreground tabular-nums">
                  {summary.completedCount} de {goals.length} concluída{summary.completedCount === 1 ? "" : "s"}
                </p>
              </div>
            </div>
          </>
        )}
      </section>

      {loading ? (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : goals.length === 0 ? (
        <div className="rounded-2xl border border-border/80 bg-card flex flex-col items-center justify-center text-center p-8 sm:p-12 min-h-[280px] space-y-3">
          <div className="h-12 w-12 rounded-2xl bg-muted/70 flex items-center justify-center text-muted-foreground">
            <Target className="h-6 w-6" />
          </div>
          <h3 className="text-base font-semibold font-headline text-foreground">
            Nenhuma meta cadastrada ainda
          </h3>
          <p className="text-sm text-muted-foreground max-w-md">
            Comece criando sua reserva de emergência, uma viagem ou um objetivo patrimonial. Você também pode dizer por voz &ldquo;Cria uma meta de R$ 10.000 para reserva&rdquo;.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            <AddGoalDialog onGoalAdded={handleGoalAdded} />
            <OpenAjudaIaButton
              size="default"
              variant="outline"
              icon="mic"
              options={{ tab: "chat", startVoice: true }}
            >
              Criar meta por voz
            </OpenAjudaIaButton>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {goals.map((goal) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              onGoalDeleted={handleGoalDeleted}
              onGoalUpdated={handleGoalUpdated}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="rounded-2xl border border-border/80 bg-card overflow-hidden">
      <Skeleton className="aspect-[16/10] w-full rounded-none" />
      <div className="p-5 space-y-3">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-2 w-full rounded-full" />
        <div className="flex justify-between">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-3.5 w-20" />
        </div>
        <Skeleton className="h-9 w-full mt-2" />
      </div>
    </div>
  );
}
