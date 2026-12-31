// /src/app/analysis/page.tsx
import { SpendingChart } from "@/components/analysis/spending-chart";
import { TransactionsTable } from "@/components/analysis/transactions-table";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function AnalysisPage() {
  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            Finanças · Fluxo de Caixa & Categorias
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Análise de Despesas
          </h1>
          <p className="text-sm text-muted-foreground">
            Distribuição de gastos por categoria e extrato completo de lançamentos do ciclo.
          </p>
        </div>
        <OpenAjudaIaButton
          size="sm"
          variant="outline"
          className="h-10 sm:h-9 w-full sm:w-auto shrink-0"
          data-tip="analysis-add-cta"
          options={{ tab: "copiloto" }}
        >
          Lançar via Ajuda IA (Voz ou Texto)
        </OpenAjudaIaButton>
      </header>

      <Card data-tip="analysis-chart">
        <CardHeader>
          <CardTitle>Detalhamento por Categoria</CardTitle>
          <CardDescription>
            Proporção das despesas registradas no mês corrente.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SpendingChart />
        </CardContent>
      </Card>

      <TransactionsTable />
    </div>
  );
}
