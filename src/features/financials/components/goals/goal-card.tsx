// /src/features/financials/components/goals/goal-card.tsx
"use client";

import * as React from "react";
import { Progress } from "@/components/ui/progress";
import { GoalProjectionDialog } from "@/components/goals/goal-projection-dialog";
import type { Goal } from "@/lib/types";
import {
  Trash2,
  Loader2,
  Image as ImageIcon,
  Target,
  CheckCircle2,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  deleteGoal,
  updateGoalImage,
} from "@/services/financial-data-service";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { generateGoalImage } from "@/ai/flows/goal-image-generation";
import { notifyFinancialDataUpdated } from "@/lib/ajudaIaEvents";
import { DepositGoalDialog } from "./deposit-goal-dialog";

interface GoalCardProps {
  goal: Goal;
  onGoalDeleted: (goalId: string) => void;
  onGoalUpdated?: (updatedGoal: Goal) => void;
}

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});

export function GoalCard({ goal, onGoalDeleted, onGoalUpdated }: GoalCardProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [isGeneratingImage, setIsGeneratingImage] = React.useState(false);
  const [imageUrl, setImageUrl] = React.useState(goal.imageUrl || "");
  const [imageError, setImageError] = React.useState(false);

  const rawProgress =
    goal.targetAmount > 0 ? (goal.currentAmount / goal.targetAmount) * 100 : 0;
  const clampedProgress = Math.min(Math.max(rawProgress, 0), 100);
  const remaining = Math.max(goal.targetAmount - goal.currentAmount, 0);
  const isCompleted = goal.targetAmount > 0 && goal.currentAmount >= goal.targetAmount;

  const handleDelete = async () => {
    if (!user) {
      toast({
        variant: "destructive",
        title: "Erro",
        description: "Utilizador não autenticado.",
      });
      return;
    }
    setIsDeleting(true);
    try {
      await deleteGoal(user.uid, goal.id);
      toast({
        title: "Meta Removida",
        description: `A meta "${goal.name}" foi removida com sucesso.`,
      });
      onGoalDeleted(goal.id);
      notifyFinancialDataUpdated({
        kind: "goal",
        summary: `Meta ${goal.name} removida`,
      });
    } catch (error: any) {
      console.error("[GoalCard] Erro ao deletar meta:", error);
      toast({
        variant: "destructive",
        title: "Erro ao Deletar",
        description: error.message || "Não foi possível deletar a meta.",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleGenerateImage = async () => {
    if (!user) return;
    setIsGeneratingImage(true);
    try {
      const result = await generateGoalImage({ goalName: goal.name });
      if (result.imageUrl) {
        setImageUrl(result.imageUrl);
        setImageError(false);
        await updateGoalImage(user.uid, goal.id, result.imageUrl);
        toast({
          title: "Capa Atualizada",
          description: "Uma nova imagem inspiradora foi gerada para sua meta.",
        });
      } else {
        throw new Error("A API não retornou uma imagem.");
      }
    } catch (error) {
      console.error("Falha ao gerar imagem:", error);
      toast({
        variant: "destructive",
        title: "Erro de IA",
        description: "Não foi possível gerar a imagem da meta.",
      });
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const hasValidImage = Boolean(imageUrl) && !imageError;

  return (
    <article className="group rounded-2xl border border-border/80 bg-card overflow-hidden flex flex-col transition-colors hover:border-border">
      <div className="relative aspect-[16/10] w-full bg-muted/60 overflow-hidden">
        {hasValidImage ? (
          <img
            src={imageUrl}
            alt={goal.name}
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-primary/10 via-muted/60 to-accent/10 text-muted-foreground p-4">
            <div className="h-11 w-11 rounded-2xl bg-background/80 border border-border/60 flex items-center justify-center text-primary">
              <Target className="h-5 w-5" />
            </div>
            <span className="text-xs font-medium text-muted-foreground">
              {goal.name}
            </span>
          </div>
        )}
      </div>

      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-base font-semibold font-headline text-foreground truncate">
                {goal.name}
              </h3>
              <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                {isCompleted ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Objetivo concluído
                  </span>
                ) : (
                  `Faltam ${brlFormatter.format(remaining)}`
                )}
              </p>
            </div>
            <span
              className={`text-sm font-bold tabular-nums shrink-0 ${
                isCompleted
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-primary"
              }`}
            >
              {Math.round(rawProgress)}%
            </span>
          </div>

          <div className="space-y-2">
            <Progress
              value={clampedProgress}
              className="h-2"
              indicatorClassName={isCompleted ? "bg-emerald-500" : "bg-primary"}
            />
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="font-semibold text-foreground">
                {brlFormatter.format(goal.currentAmount)}
              </span>
              <span className="text-muted-foreground">
                de {brlFormatter.format(goal.targetAmount)}
              </span>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-border/60 flex flex-wrap items-center gap-2">
          <DepositGoalDialog goal={goal} onGoalUpdated={onGoalUpdated} />
          <GoalProjectionDialog goal={goal} />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleGenerateImage}
            disabled={isGeneratingImage}
            title="Gerar nova capa com IA"
            aria-label="Gerar nova capa com IA"
            className="h-9 px-2.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
          >
            {isGeneratingImage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5" />
            )}
            <span className="sr-only sm:not-sr-only sm:ml-1.5">Capa IA</span>
          </Button>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9 text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0"
                aria-label={`Remover meta ${goal.name}`}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remover esta meta?</AlertDialogTitle>
                <AlertDialogDescription>
                  Esta ação não pode ser desfeita. A meta &ldquo;{goal.name}&rdquo; será removida permanentemente.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isDeleting}>
                  Cancelar
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDelete}
                  disabled={isDeleting}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {isDeleting && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  Remover
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </article>
  );
}