// /src/app/analysis/page.tsx
import {
  AnalysisSummaryStrip,
  SpendingChart,
} from "@/components/analysis/spending-chart";
import { TransactionsTable } from "@/components/analysis/transactions-table";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";

export default function AnalysisPage() {
  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-6">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Principal &amp; Finanças · Fluxo de Caixa &amp; Categorias
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Análise de Despesas
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Entenda para onde vai o seu dinheiro, filtre lançamentos em segundos e registre novas entradas manualmente ou falando com a Ajuda IA.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
          <AddTransactionDialog
            variant="default"
            size="sm"
            className="h-10 sm:h-9 whitespace-nowrap"
          />
          <OpenAjudaIaButton
            size="sm"
            variant="outline"
            icon="mic"
            className="h-10 sm:h-9 whitespace-nowrap"
            data-tip="analysis-add-cta"
            options={{ tab: "chat", startVoice: true }}
          >
            Lançar por Voz
          </OpenAjudaIaButton>
          <OpenAjudaIaButton
            size="sm"
            variant="ghost"
            icon="sparkles"
            className="h-10 sm:h-9 col-span-2 sm:col-span-1 whitespace-nowrap"
            options={{ tab: "copiloto" }}
          >
            Copiloto IA
          </OpenAjudaIaButton>
        </div>
      </header>

      <AnalysisSummaryStrip />

      <div data-tip="analysis-chart">
        <SpendingChart />
      </div>

      <TransactionsTable />
    </div>
  );
}
