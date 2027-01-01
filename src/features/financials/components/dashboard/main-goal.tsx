// /src/features/financials/components/dashboard/main-goal.tsx
"use client";

import Link from "next/link";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useEffect, useState, useCallback } from "react";
import { getGoals } from "@/services/financial-data-service";
import type { Goal } from "@/lib/types";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { GoalProgressChart } from "./goal-progress-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { openAjudaIa, subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";
import { ArrowUpRight, Mic, Target } from "lucide-react";

function MainGoalSkeleton() {
  return (
    <Card className="rounded-2xl border-border/80">
      <CardHeader>
        <Skeleton className="h-5 w-44" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent className="flex items-center justify-center p-6">
        <Skeleton className="h-32 w-32 rounded-full" />
      </CardContent>
    </Card>
  );
}

export function MainGoal() {
  const { user } = useAuth();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeUid = user?.uid || user?.id || "";

  const fetchGoals = useCallback(async (silent = false) => {
    if (!activeUid) {
      setLoading(false);
      setGoals([]);
      return;
    }

    if (!silent) setLoading(true);
    setError(null);
    try {
      const userGoals = await getGoals(activeUid);
      setGoals(userGoals);
    } catch (err) {
      console.error("[MainGoal] Data Error:", err);
      setError("Não foi possível carregar suas metas agora.");
      setGoals([]);
    } finally {
      setLoading(false);
    }
  }, [activeUid]);

  useEffect(() => {
    void fetchGoals(false);
    return subscribeFinancialDataUpdates(
      () => {
        void fetchGoals(true);
      },
      { userId: activeUid || undefined, kinds: ["goal"], revalidateOnFocus: true }
    );
  }, [activeUid, fetchGoals]);

  if (loading) {
    return <MainGoalSkeleton />;
  }

  if (!user) {
    return (
      <Card className="rounded-2xl border-border/80">
        <CardHeader>
          <CardTitle className="font-headline text-base">Metas Financeiras</CardTitle>
          <CardDescription>Faça login para acompanhar suas reservas e objetivos.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="rounded-2xl border-border/80">
        <CardHeader>
          <CardTitle className="font-headline text-base text-destructive">Erro ao carregar metas</CardTitle>
          <CardDescription>{error}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" size="sm" onClick={() => void fetchGoals(false)}>
            Tentar novamente
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (goals.length === 0) {
    return (
      <Card className="rounded-2xl border-border/80">
        <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="font-headline text-base">Acompanhamento de Metas</CardTitle>
            <CardDescription>Nenhuma meta definida ainda.</CardDescription>
          </div>
          <Link
            href="/goals"
            className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-0.5 whitespace-nowrap shrink-0"
          >
            Ver metas
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-start gap-3 text-sm text-muted-foreground">
            <Target className="h-4 w-4 mt-0.5 text-muted-foreground/70 shrink-0" />
            <p className="text-xs leading-relaxed">
              Crie sua reserva de emergência ou objetivo de aporte falando com a Ajuda IA ou diretamente na página de Metas.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 px-3.5 text-xs whitespace-nowrap"
            onClick={() => openAjudaIa({ tab: "chat", startVoice: true })}
          >
            <Mic className="h-3.5 w-3.5 mr-1.5" />
            Criar meta por voz
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="rounded-2xl border-border/80">
      <CardHeader className="pb-2 flex flex-row items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="font-headline text-base">Acompanhamento de Metas</CardTitle>
          <CardDescription>
            {goals.length} {goals.length === 1 ? "objetivo ativo" : "objetivos ativos"} no seu plano.
          </CardDescription>
        </div>
        <Link
          href="/goals"
          className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-0.5 whitespace-nowrap shrink-0"
        >
          Gerenciar
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </CardHeader>
      <CardContent className="flex items-center justify-center px-6 pb-5 pt-2">
        <Carousel className="w-full max-w-[260px]" opts={{ loop: goals.length > 1 }}>
          <CarouselContent>
            {goals.map((goal) => {
              const remaining = Math.max(0, goal.targetAmount - goal.currentAmount);
              return (
                <CarouselItem key={goal.id}>
                  <div className="p-1 text-center space-y-1">
                    <h3 className="font-semibold text-sm text-foreground truncate">{goal.name}</h3>
                    <GoalProgressChart goal={goal} />
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {remaining > 0
                        ? `Faltam ${remaining.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`
                        : "Meta concluída"}
                    </p>
                  </div>
                </CarouselItem>
              );
            })}
          </CarouselContent>
          {goals.length > 1 && (
            <>
              <CarouselPrevious className="h-7 w-7 -left-4" />
              <CarouselNext className="h-7 w-7 -right-4" />
            </>
          )}
        </Carousel>
      </CardContent>
    </Card>
  );
}
