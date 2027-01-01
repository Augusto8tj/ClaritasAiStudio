// /src/app/budget/page.tsx
import { BudgetOverview } from "@/components/budget/budget-overview";
import { AddBudgetCategoryDialog } from "@/components/budget/add-budget-category-dialog";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";

export default function BudgetPage() {
  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-6">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Principal &amp; Finanças · Planejamento &amp; Limites
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Orçamento Mensal
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Crie categorias personalizadas, lance despesas ou receitas e ajuste seus limites com um clique ou falando com a Ajuda IA.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
          <AddBudgetCategoryDialog
            variant="default"
            size="sm"
            className="h-10 sm:h-9 whitespace-nowrap"
          />
          <AddTransactionDialog
            variant="outline"
            size="sm"
            className="h-10 sm:h-9 whitespace-nowrap"
          />
          <OpenAjudaIaButton
            size="sm"
            variant="outline"
            icon="mic"
            className="h-10 sm:h-9 whitespace-nowrap"
            options={{ tab: "chat", startVoice: true }}
          >
            Ajustar por Voz
          </OpenAjudaIaButton>
          <OpenAjudaIaButton
            size="sm"
            variant="ghost"
            icon="sparkles"
            className="h-10 sm:h-9 whitespace-nowrap"
            options={{ tab: "copiloto" }}
          >
            Diagnóstico IA
          </OpenAjudaIaButton>
        </div>
      </header>

      <div data-tip="budget-overview">
        <BudgetOverview />
      </div>
    </div>
  );
}
