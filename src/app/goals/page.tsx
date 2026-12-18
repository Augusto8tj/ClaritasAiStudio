// /src/app/goals/page.tsx
"use client";

import { useEffect, useState } from "react";
import { GoalCard } from "@/features/financials/components/goals/goal-card";
import { AddGoalDialog } from "@/features/financials/components/goals/add-goal-dialog";
import { getGoals } from "@/services/financial-data-service";
import type { Goal } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { Target } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export default function GoalsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }

    const fetchGoals = async () => {
      setLoading(true);
      try {
        const fetchedGoals = await getGoals(user.uid);
        setGoals(fetchedGoals);
      } catch (error) {
        console.error("Erro ao buscar metas:", error);
        toast({
          variant: "destructive",
          title: "Erro ao carregar metas",
          description: "Não foi possível carregar suas metas. Tente sincronizar novamente.",
        });
      } finally {
        setLoading(false);
      }
    };

    fetchGoals();
  }, [user, toast]);

  const handleGoalAdded = (newGoal: Goal) => {
    setGoals((prevGoals) => [...prevGoals, newGoal]);
  };

  const handleGoalDeleted = (deletedGoalId: string) => {
    setGoals((prevGoals) => prevGoals.filter((goal) => goal.id !== deletedGoalId));
  };

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            Finanças · Objetivos de Longo Prazo
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Metas Financeiras
          </h1>
          <p className="text-sm text-muted-foreground">
            Defina objetivos claros e acompanhe o progresso acumulado de cada reserva.
          </p>
        </div>
        <div className="w-full sm:w-auto shrink-0 [&>button]:w-full sm:[&>button]:w-auto" data-tip="goals-add-btn">
          <AddGoalDialog onGoalAdded={handleGoalAdded} />
        </div>
      </header>

      {loading ? (
        <div className="grid gap-4 sm:gap-6 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : goals.length === 0 ? (
        <div className="surface-panel flex flex-col items-center justify-center text-center p-6 sm:p-12 min-h-[240px] sm:min-h-[280px] space-y-3">
          <Target className="h-9 w-9 text-muted-foreground/60" />
          <h3 className="text-base font-semibold font-headline text-foreground">
            Nenhuma meta cadastrada
          </h3>
          <p className="text-sm text-muted-foreground max-w-md">
            Comece criando uma reserva de emergência ou objetivo patrimonial para acompanhar sua evolução aqui.
          </p>
          <div className="pt-2">
            <AddGoalDialog onGoalAdded={handleGoalAdded} />
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:gap-6 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {goals.map((goal) => (
            <GoalCard key={goal.id} goal={goal} onGoalDeleted={handleGoalDeleted} />
          ))}
        </div>
      )}
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="surface-panel p-5 space-y-3">
      <Skeleton className="h-36 w-full rounded-lg" />
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-9 w-full mt-2" />
    </div>
  );
}
