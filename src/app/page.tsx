// /src/app/page.tsx
import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight, FlaskConical, Gauge, Globe, TestTube, Zap } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { FinancialKpiStrip } from "@/features/financials/components/dashboard/financial-kpi-strip";
import { AIInsightCard } from "@/features/financials/components/dashboard/ai-insight-card";
import { NetWorthChart } from "@/features/financials/components/dashboard/net-worth-chart";
import { MonthlyBalance } from "@/features/financials/components/dashboard/monthly-balance";
import { UpcomingBills } from "@/features/financials/components/dashboard/upcoming-bills";
import { MainGoal } from "@/features/financials/components/dashboard/main-goal";
import { FirstTransactionGuide } from "@/features/financials/components/dashboard/first-transaction-guide";

const quantShortcuts = [
  {
    href: "/apex-hft-lab",
    title: "Apex HFT Desk",
    subtitle: "Microestrutura VR(k), OFI e convexidade HWM",
    icon: Gauge,
  },
  {
    href: "/forex-lab",
    title: "Forex Lab",
    subtitle: "Pesquisa estatística com correção de Holm",
    icon: Globe,
  },
  {
    href: "/ai-quant-terminal-v4",
    title: "Crypto Lab V4",
    subtitle: "Radar BTC/ETH, EV empírico e sondas",
    icon: Zap,
  },
  {
    href: "/ai-quant-terminal-v3",
    title: "Quant Radar V3",
    subtitle: "Laboratório multi-estratégia Deriv",
    icon: TestTube,
  },
  {
    href: "/backtesting",
    title: "Backtesting Estatístico",
    subtitle: "Super Relatório, OOS e Monte Carlo",
    icon: FlaskConical,
  },
];

export default function DashboardPage() {
  const formattedDate = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground capitalize">
            Visão geral · {formattedDate}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Painel Executivo
          </h1>
        </div>
        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
          <Button asChild variant="outline" size="sm" className="h-10 sm:h-9 w-full sm:w-auto" data-tip="dashboard-backtest-cta">
            <Link href="/backtesting">
              <FlaskConical className="h-4 w-4" />
              Backtesting
            </Link>
          </Button>
          <OpenAjudaIaButton
            size="sm"
            className="h-10 sm:h-9 w-full sm:w-auto"
            data-tip="dashboard-new-entry"
            options={{ tab: "copiloto" }}
          >
            Novo Lançamento IA
          </OpenAjudaIaButton>
        </div>
      </header>

      <Suspense fallback={null}>
        <FirstTransactionGuide />
      </Suspense>

      <FinancialKpiStrip />

      <div className="grid gap-5 sm:gap-6 lg:grid-cols-7 items-start">
        <Suspense
          fallback={
            <Card className="lg:col-span-4">
              <CardHeader>
                <Skeleton className="h-5 w-44" />
                <Skeleton className="h-4 w-64" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-[260px] sm:h-[320px] w-full rounded-lg" />
              </CardContent>
            </Card>
          }
        >
          <NetWorthChart />
        </Suspense>

        <div className="lg:col-span-3 space-y-5 sm:space-y-6">
          <Suspense fallback={<Skeleton className="h-48 w-full rounded-xl" />}>
            <MonthlyBalance />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
            <MainGoal />
          </Suspense>
        </div>
      </div>

      <section
        aria-label="Acesso rápido à suíte quantitativa"
        data-tip="dashboard-quant-suite"
        className="space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold font-headline text-foreground">
            Suíte Quant Oficial
          </h2>
          <Link
            href="/forex-lab"
            className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1 py-1"
          >
            Explorar laboratórios
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="surface-panel grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border/80">
          {quantShortcuts.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group p-4 min-h-[64px] flex items-start justify-between gap-3 transition-colors duration-150 hover:bg-accent/50 active:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring first:rounded-t-xl sm:first:rounded-l-xl sm:first:rounded-tr-none last:rounded-b-xl sm:last:rounded-r-xl sm:last:rounded-bl-none"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                  <item.icon className="h-4 w-4 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                  <span className="truncate">{item.title}</span>
                </div>
                <p className="text-xs text-muted-foreground line-clamp-2">
                  {item.subtitle}
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 text-muted-foreground/60 group-hover:text-primary shrink-0 mt-0.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2 items-start">
        <Suspense fallback={<Skeleton className="h-44 w-full rounded-xl" />}>
          <AIInsightCard />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-56 w-full rounded-xl" />}>
          <UpcomingBills />
        </Suspense>
      </div>
    </div>
  );
}
