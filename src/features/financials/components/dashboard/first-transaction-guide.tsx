// /src/features/financials/components/dashboard/first-transaction-guide.tsx
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Target } from "lucide-react";
import { getTransactions } from "@/services/financial-data-service";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { AddBudgetCategoryDialog } from "@/components/budget/add-budget-category-dialog";
import { subscribeFinancialDataUpdates } from "@/lib/ajudaIaEvents";

export function FirstTransactionGuide() {
  const { user } = useAuth();
  const [hasTransactions, setHasTransactions] = useState<boolean | null>(null);

  const activeUid = user?.uid || user?.id || "";

  useEffect(() => {
    if (!activeUid) {
      setHasTransactions(false);
      return;
    }

    let isMounted = true;

    async function checkTransactions() {
      try {
        if (!activeUid) {
          if (isMounted) setHasTransactions(false);
          return;
        }
        const transactions = await getTransactions(activeUid);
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
    const unsubscribe = subscribeFinancialDataUpdates(
      () => {
        void checkTransactions();
      },
      { userId: activeUid, kinds: ["transaction"], revalidateOnFocus: true }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [activeUid]);

  if (hasTransactions === null || hasTransactions === true) {
    return null;
  }

  return (
    <section
      aria-label="Primeiros passos no Claritas"
      className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.06] via-card to-card p-5 sm:p-6 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4"
    >
      <div className="space-y-1.5 max-w-2xl">
        <p className="text-xs font-medium text-primary">Primeiros passos · Comece em segundos</p>
        <h2 className="text-base sm:text-lg font-semibold font-headline text-foreground">
          Configure sua base financeira com um toque ou por voz
        </h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Registre sua primeira entrada ou despesa abaixo, ou fale com a Ajuda IA no canto inferior direito:{" "}
          <span className="text-foreground font-medium">&ldquo;Recebi salário de 5.000 reais&rdquo;</span>.
        </p>
      </div>
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
        <AddTransactionDialog
          defaultType="income"
          triggerLabel="Registrar Receita"
          variant="default"
          size="sm"
          className="h-10 sm:h-9 px-3.5 rounded-xl whitespace-nowrap"
        />
        <AddTransactionDialog
          defaultType="expense"
          triggerLabel="Registrar Despesa"
          variant="outline"
          size="sm"
          className="h-10 sm:h-9 px-3.5 rounded-xl bg-card whitespace-nowrap"
        />
        <AddBudgetCategoryDialog
          variant="outline"
          size="sm"
          className="h-10 sm:h-9 px-3.5 rounded-xl bg-card whitespace-nowrap"
        />
        <Button
          asChild
          size="sm"
          variant="ghost"
          className="h-10 sm:h-9 px-3 rounded-xl whitespace-nowrap"
        >
          <Link href="/goals">
            <Target className="h-3.5 w-3.5 text-primary" />
            Criar Meta
          </Link>
        </Button>
      </div>
    </section>
  );
}
