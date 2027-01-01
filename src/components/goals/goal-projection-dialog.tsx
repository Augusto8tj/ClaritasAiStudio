// /src/components/goals/goal-projection-dialog.tsx
"use client";

import { useState } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Calculator, CalendarCheck, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import type { Goal } from "@/lib/types";

const formSchema = z.object({
  currentSavings: z.coerce.number().min(0, "Não pode ser negativo"),
  goalAmount: z.coerce.number().positive("Deve ser um número positivo"),
  monthlyContribution: z.coerce.number().positive("Deve ser maior que zero"),
  annualReturnRate: z.coerce
    .number()
    .min(0, "Não pode ser negativo")
    .max(100, "Não pode ser superior a 100%"),
});

type FormValues = z.infer<typeof formSchema>;

interface ProjectionResult {
  months: number;
  estimatedDate: string;
  totalContributed: number;
  interestEarned: number;
  finalBalance: number;
  alreadyReached: boolean;
}

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});

function computeCompoundProjection(data: FormValues): ProjectionResult {
  const { currentSavings, goalAmount, monthlyContribution, annualReturnRate } = data;
  if (currentSavings >= goalAmount) {
    return {
      months: 0,
      estimatedDate: "Meta já atingida",
      totalContributed: 0,
      interestEarned: 0,
      finalBalance: currentSavings,
      alreadyReached: true,
    };
  }

  const monthlyRate =
    annualReturnRate > 0 ? Math.pow(1 + annualReturnRate / 100, 1 / 12) - 1 : 0;

  let balance = currentSavings;
  let months = 0;
  let totalContributed = 0;
  const maxMonths = 1200; // 100 anos limite de segurança

  while (balance < goalAmount && months < maxMonths) {
    balance = balance * (1 + monthlyRate) + monthlyContribution;
    totalContributed += monthlyContribution;
    months += 1;
  }

  const targetDate = new Date();
  targetDate.setMonth(targetDate.getMonth() + months);
  const estimatedDate = targetDate.toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });

  const interestEarned = Math.max(0, balance - currentSavings - totalContributed);

  return {
    months,
    estimatedDate:
      estimatedDate.charAt(0).toUpperCase() + estimatedDate.slice(1),
    totalContributed,
    interestEarned,
    finalBalance: balance,
    alreadyReached: false,
  };
}

function formatDuration(months: number): string {
  if (months <= 0) return "Concluída";
  const years = Math.floor(months / 12);
  const rem = months % 12;
  if (years === 0) return `${rem} ${rem === 1 ? "mês" : "meses"}`;
  if (rem === 0) return `${years} ${years === 1 ? "ano" : "anos"}`;
  return `${years} ${years === 1 ? "ano" : "anos"} e ${rem} ${rem === 1 ? "mês" : "meses"}`;
}

export function GoalProjectionDialog({ goal }: { goal: Goal }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ProjectionResult | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      currentSavings: goal.currentAmount,
      goalAmount: goal.targetAmount,
      monthlyContribution: 500,
      annualReturnRate: 10,
    },
  });

  const onSubmit: SubmitHandler<FormValues> = (data) => {
    setResult(computeCompoundProjection(data));
  };

  const handleOpenChange = (isOpen: boolean) => {
    setOpen(isOpen);
    if (!isOpen) {
      form.reset({
        currentSavings: goal.currentAmount,
        goalAmount: goal.targetAmount,
        monthlyContribution: 500,
        annualReturnRate: 10,
      });
      setResult(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button className="flex-1 h-9 text-xs font-medium" variant="outline">
          <Calculator className="mr-1.5 h-3.5 w-3.5" />
          Projetar Prazo
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="font-headline">
            Projetar: {goal.name}
          </DialogTitle>
          <DialogDescription>
            Simule aportes mensais e rendimento anual com juros compostos para descobrir quando você atinge este objetivo.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4 pt-1">
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-primary">
                <CalendarCheck className="h-4 w-4" />
                <span>
                  {result.alreadyReached
                    ? "Objetivo Concluído"
                    : "Estimativa de Conclusão"}
                </span>
              </div>
              <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                {formatDuration(result.months)}
              </p>
              <p className="text-xs text-muted-foreground">
                Previsão: <span className="font-medium text-foreground">{result.estimatedDate}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-border/80 bg-card p-3 space-y-1">
                <p className="text-muted-foreground">Total em Aportes</p>
                <p className="text-sm font-semibold text-foreground tabular-nums">
                  {brlFormatter.format(result.totalContributed)}
                </p>
              </div>
              <div className="rounded-xl border border-border/80 bg-card p-3 space-y-1">
                <p className="text-muted-foreground">Juros Compostos</p>
                <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  +{brlFormatter.format(result.interestEarned)}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setResult(null)}
            >
              <RotateCcw className="mr-2 h-4 w-4" />
              Simular outro cenário
            </Button>
          </div>
        ) : (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <FormField
                  control={form.control}
                  name="currentSavings"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs">Acumulado (R$)</FormLabel>
                      <FormControl>
                        <Input type="number" step="0.01" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="goalAmount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs">Objetivo (R$)</FormLabel>
                      <FormControl>
                        <Input type="number" step="0.01" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <FormField
                  control={form.control}
                  name="monthlyContribution"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs">Aporte Mensal (R$)</FormLabel>
                      <FormControl>
                        <Input type="number" step="10" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="annualReturnRate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs">Rendimento Anual (%)</FormLabel>
                      <FormControl>
                        <Input type="number" step="0.1" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <Button type="submit" className="w-full">
                <Sparkles className="mr-2 h-4 w-4" />
                Calcular Projeção
              </Button>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
