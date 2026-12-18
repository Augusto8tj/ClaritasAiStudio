// /src/app/budget/page.tsx
import { BudgetOverview } from "@/components/budget/budget-overview";

export default function BudgetPage() {
  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
      <header className="space-y-1">
        <p className="text-xs text-muted-foreground">
          Finanças · Planejamento & Limites
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
          Orçamento Mensal
        </h1>
        <p className="text-sm text-muted-foreground">
          Acompanhe o consumo por categoria e ajuste seus tetos de gastos para o ciclo atual.
        </p>
      </header>
      <div data-tip="budget-overview">
        <BudgetOverview />
      </div>
    </div>
  );
}
