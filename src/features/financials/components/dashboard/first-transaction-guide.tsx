// /src/features/financials/components/dashboard/first-transaction-guide.tsx
"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Mic, Sparkles } from "lucide-react";
import { getTransactions } from "@/services/financial-data-service";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { FINANCIAL_DATA_UPDATED_EVENT, openAjudaIa } from "@/lib/ajudaIaEvents";

export function FirstTransactionGuide() {
  const { user } = useAuth();
  const [hasTransactions, setHasTransactions] = useState<boolean | null>(null);

  useEffect(() => {
    if (!user) {
      setHasTransactions(false);
      return;
    }

    let isMounted = true;

    async function checkTransactions() {
      try {
        if (!user) {
          if (isMounted) setHasTransactions(false);
          return;
        }
        const transactions = await getTransactions(user.uid);
        if (isMounted) {
          setHasTransactions(transactions.length > 0);
        }
      } catch (e) {
        console.error("FirstTransactionGuide: Falha ao buscar transações.", e);
        if (isMounted) {
          setHasTransactions(true);
        }
      }
    }

    void checkTransactions();
    const onUpdated = () => {
      void checkTransactions();
    };
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdated);

    return () => {
      isMounted = false;
      window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, onUpdated);
    };
  }, [user]);

  if (hasTransactions === null || hasTransactions === true) {
    return null;
  }

  return (
    <section
      aria-label="Primeiros passos no Claritas"
      className="rounded-2xl border border-primary/25 bg-primary/[0.04] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
    >
      <div className="space-y-1.5 max-w-2xl">
        <p className="text-xs font-medium text-primary">Primeiros passos · Lançamento inteligente</p>
        <h2 className="text-base sm:text-lg font-semibold font-headline text-foreground">
          Comece registrando sua primeira receita ou despesa por voz
        </h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Fale ou digite naturalmente na Ajuda IA — por exemplo:{" "}
          <span className="text-foreground font-medium">&ldquo;Gastei 85 reais no mercado hoje&rdquo;</span> ou{" "}
          <span className="text-foreground font-medium">&ldquo;Recebi salário de 5.000 reais&rdquo;</span>.
        </p>
      </div>
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
        <AddTransactionDialog
          variant="default"
          size="sm"
          className="h-10 sm:h-9 px-4 whitespace-nowrap"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-10 sm:h-9 px-4 whitespace-nowrap"
          onClick={() => openAjudaIa({ tab: "chat", startVoice: true })}
        >
          <Mic className="h-4 w-4" />
          Lançar por Voz
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-10 sm:h-9 px-3 col-span-2 sm:col-span-1 whitespace-nowrap"
          onClick={() => openAjudaIa({ tab: "copiloto" })}
        >
          <Sparkles className="h-4 w-4" />
          Abrir Copiloto IA
        </Button>
      </div>
    </section>
  );
}
