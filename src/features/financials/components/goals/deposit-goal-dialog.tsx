// /src/features/financials/components/goals/deposit-goal-dialog.tsx
"use client";

import * as React from "react";
import { Loader2, PiggyBank } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateGoalProgress } from "@/services/financial-data-service";
import type { Goal } from "@/lib/types";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { notifyFinancialDataUpdated } from "@/lib/ajudaIaEvents";

const QUICK_AMOUNTS = [100, 250, 500, 1000];

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});

interface DepositGoalDialogProps {
  goal: Goal;
  onGoalUpdated?: (updatedGoal: Goal) => void;
}

export function DepositGoalDialog({
  goal,
  onGoalUpdated,
}: DepositGoalDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<"add" | "set">("add");
  const [amountInput, setAmountInput] = React.useState("250");
  const [loading, setLoading] = React.useState(false);

  const numericValue = Number(amountInput.replace(",", ".")) || 0;
  const previewTotal =
    mode === "add"
      ? Math.max(0, goal.currentAmount + Math.max(0, numericValue))
      : Math.max(0, numericValue);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid) {
      toast({
        variant: "destructive",
        title: "Sessão necessária",
        description: "Faça login para atualizar o saldo da meta.",
      });
      return;
    }
    if (mode === "add" && numericValue <= 0) {
      toast({
        variant: "destructive",
        title: "Valor inválido",
        description: "Informe um valor de aporte maior que zero.",
      });
      return;
    }

    setLoading(true);
    try {
      const updated = await updateGoalProgress(user.uid, goal.id, previewTotal);
      if (updated) {
        onGoalUpdated?.(updated);
        notifyFinancialDataUpdated({
          kind: "goal",
          summary: `Progresso da meta "${goal.name}" atualizado`,
        });
        toast({
          title: mode === "add" ? "Aporte Registrado!" : "Saldo Atualizado!",
          description: `"${goal.name}" agora está com ${brlFormatter.format(updated.currentAmount)}.`,
        });
        setOpen(false);
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Erro ao Atualizar Meta",
        description: err?.message || "Não foi possível salvar o aporte.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="default"
          className="h-9 px-3 text-xs font-medium whitespace-nowrap"
        >
          <PiggyBank className="mr-1.5 h-3.5 w-3.5" />
          Aportar
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle className="font-headline">
            Atualizar Meta: {goal.name}
          </DialogTitle>
          <DialogDescription>
            Saldo atual: {brlFormatter.format(goal.currentAmount)} de{" "}
            {brlFormatter.format(goal.targetAmount)}.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-muted/40 p-1">
            <button
              type="button"
              onClick={() => {
                setMode("add");
                setAmountInput("250");
              }}
              className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                mode === "add"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Somar Aporte
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("set");
                setAmountInput(String(goal.currentAmount));
              }}
              className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                mode === "set"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Definir Saldo Total
            </button>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`goal-amount-${goal.id}`} className="text-xs">
              {mode === "add" ? "Valor do Aporte (R$)" : "Novo Total Acumulado (R$)"}
            </Label>
            <Input
              id={`goal-amount-${goal.id}`}
              type="number"
              step="0.01"
              min="0"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
            />
            {mode === "add" && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_AMOUNTS.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAmountInput(String(val))}
                    className="rounded-md border border-border bg-muted/40 hover:bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-foreground transition-colors"
                  >
                    +R$ {val}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border/80 bg-muted/30 p-3 flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Novo acumulado</span>
            <span className="font-bold text-foreground tabular-nums">
              {brlFormatter.format(previewTotal)}
            </span>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={loading}>
                Cancelar
              </Button>
            </DialogClose>
            <Button type="submit" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirmar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
