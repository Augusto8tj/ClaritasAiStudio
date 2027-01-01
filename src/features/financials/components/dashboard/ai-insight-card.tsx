// /src/features/financials/components/dashboard/ai-insight-card.tsx
'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { getFinancialSummary } from "@/services/financial-data-service";
import { getFinancialInsights } from "@/app/actions";
import { Loader2, Mic, Sparkles } from "lucide-react";
import { useAuth } from '@/features/auth/hooks/use-auth';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { openAjudaIa } from '@/lib/ajudaIaEvents';

export function AIInsightCard() {
  const { user } = useAuth();
  const [insights, setInsights] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInsights = async () => {
    const activeUid = user?.uid || user?.id || "";
    if (!activeUid) {
      setError("Usuário não autenticado.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const summary = await getFinancialSummary(activeUid);
      const financialDataString = `Renda: ${summary.income.toFixed(2)}, Despesas: ${summary.expenses.toFixed(2)}, Saldo: ${summary.balance.toFixed(2)}`;
      const savedGeminiKey = localStorage.getItem('geminiApiKey');
      const result = await getFinancialInsights(financialDataString, savedGeminiKey || undefined);

      if (result.error) {
        const errorMessage =
          typeof result.error === 'string'
            ? result.error
            : result.error.message || "Erro na geração de insights";
        throw new Error(errorMessage);
      }

      setInsights(result.success || []);
    } catch (err: unknown) {
      console.error("Failed to fetch AI insights:", err);
      setError(err instanceof Error ? err.message : "Não foi possível carregar os insights.");
      setInsights([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="rounded-2xl border-border/80">
      <CardHeader className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4">
        <div className="space-y-1">
          <CardTitle className="font-headline text-base">Diagnóstico do Copiloto</CardTitle>
          <CardDescription>
            Recomendações práticas sobre sua receita, despesas e margem mensal.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            onClick={fetchInsights}
            disabled={loading}
            size="sm"
            className="h-9 px-3.5 whitespace-nowrap"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {loading ? "Analisando..." : insights.length > 0 ? "Atualizar" : "Gerar diagnóstico"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 px-3 whitespace-nowrap"
            onClick={() => openAjudaIa({ tab: "copiloto" })}
          >
            <Mic className="h-3.5 w-3.5" />
            Copiloto IA
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2.5 py-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive py-1">{error}</p>
        ) : insights.length > 0 ? (
          <ul className="divide-y divide-border/70 text-sm text-foreground/90">
            {insights.map((insight, index) => (
              <li key={index} className="py-3 first:pt-0 last:pb-0 flex items-baseline gap-3">
                <span className="text-xs font-mono text-muted-foreground tabular-nums shrink-0">
                  {String(index + 1).padStart(2, "0")}.
                </span>
                <span className="leading-relaxed">{insight}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground leading-relaxed py-1">
            Clique em <strong className="text-foreground font-medium">Gerar diagnóstico</strong> para analisar seu balanço atual ou abra o <strong className="text-foreground font-medium">Copiloto IA</strong> para conversar por voz sobre seus números.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
