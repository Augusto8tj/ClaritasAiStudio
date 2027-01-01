// /src/app/page.tsx
import { Suspense } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BarChart3,
  Briefcase,
  FlaskConical,
  Gauge,
  Globe,
  Mic,
  PiggyBank,
  Target,
  TestTube,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import { AddTransactionDialog } from "@/components/financials/add-transaction-dialog";
import { FinancialKpiStrip } from "@/features/financials/components/dashboard/financial-kpi-strip";
import { AIInsightCard } from "@/features/financials/components/dashboard/ai-insight-card";
import { NetWorthChart } from "@/features/financials/components/dashboard/net-worth-chart";
import { MonthlyBalance } from "@/features/financials/components/dashboard/monthly-balance";
import { UpcomingBills } from "@/features/financials/components/dashboard/upcoming-bills";
import { MainGoal } from "@/features/financials/components/dashboard/main-goal";
import { FirstTransactionGuide } from "@/features/financials/components/dashboard/first-transaction-guide";

const financeQuickLinks = [
  { href: "/analysis", label: "Análise de Despesas", icon: BarChart3 },
  { href: "/budget", label: "Orçamento Mensal", icon: PiggyBank },
  { href: "/goals", label: "Metas Financeiras", icon: Target },
  { href: "/portfolio", label: "Portfólio Deriv", icon: Briefcase },
];

const quantShortcuts = [
  {
    href: "/quant-strike-suite",
    title: "Quant Strike Suite",
    subtitle: "Pesquisa, Forex Lab, Auto-Execução (5–10t / 15s–15m) & Scalp",
    icon: Zap,
  },
  {
    href: "/apex-omni-desk-v10",
    title: "Apex Omni-Desk v10",
    subtitle: "Multipliers Kalman, Hurst, Entropia e OOS",
    icon: Globe,
  },
  {
    href: "/apex-hft-lab",
    title: "Apex HFT Desk",
    subtitle: "Microestrutura VR(k), OFI e convexidade HWM",
    icon: Gauge,
  },
  {
    href: "/ai-quant-terminal-v4",
    title: "Crypto Lab V4",
    subtitle: "Radar BTC/ETH, EV empírico e sondas",
    icon: FlaskConical,
  },
  {
    href: "/deriv-trader-digits",
    title: "Deriv Digits",
    subtitle: "Historian 10m, G0 dinâmica e trava Real",
    icon: TestTube,
  },
];

export default function DashboardPage() {
  const formattedDate = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-5 sm:py-8 space-y-6 sm:space-y-8">
      {/* Cabeçalho principal limpo e acolhedor */}
      <header className="flex flex-col gap-5 pb-2 border-b border-border/60">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>Principal &amp; Finanças</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{formattedDate}</span>
              <span aria-hidden="true">·</span>
              <span>Claritas v6.1</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground text-balance">
              Painel Executivo
            </h1>
            <p className="text-sm text-muted-foreground max-w-2xl leading-relaxed">
              Acompanhe sua saúde financeira, controle limites e fale com a Ajuda IA para lançar movimentações em segundos.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            <AddTransactionDialog
              variant="default"
              size="sm"
              className="h-10 sm:h-9 px-4 rounded-xl shadow-xs whitespace-nowrap shrink-0"
            />
            <OpenAjudaIaButton
              size="sm"
              variant="outline"
              icon="mic"
              className="h-10 sm:h-9 px-4 rounded-xl bg-card whitespace-nowrap shrink-0"
              data-tip="dashboard-new-entry"
              options={{ tab: "chat", startVoice: true }}
            >
              Lançar por Voz
            </OpenAjudaIaButton>
            <Button
              asChild
              variant="secondary"
              size="sm"
              className="h-10 sm:h-9 px-3.5 rounded-xl col-span-2 sm:col-span-1 border border-border/70 whitespace-nowrap shrink-0"
              data-tip="dashboard-quant-cta"
            >
              <Link href="/quant-strike-suite">
                <Zap className="h-3.5 w-3.5 text-primary" />
                <span>Quant Strike</span>
                <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
              </Link>
            </Button>
          </div>
        </div>

        {/* Atalhos limpos para as telas de Finanças (tipografia limpa, sem pílulas) */}
        <nav
          aria-label="Atalhos de Finanças"
          className="flex items-center gap-5 overflow-x-auto pb-1 text-xs sm:text-sm font-medium text-muted-foreground"
        >
          {financeQuickLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 hover:text-foreground transition-colors"
            >
              <item.icon className="h-3.5 w-3.5 text-muted-foreground/80" />
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
      </header>

      <Suspense fallback={null}>
        <FirstTransactionGuide />
      </Suspense>

      <FinancialKpiStrip />

      {/* Grade Analítica Principal: 7 colunas Patrimônio + 5 colunas Balanço & Metas */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <Suspense
          fallback={
            <Card className="lg:col-span-7 rounded-2xl border-border/80">
              <CardHeader>
                <Skeleton className="h-5 w-44" />
                <Skeleton className="h-4 w-64" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-[280px] sm:h-[320px] w-full rounded-xl" />
              </CardContent>
            </Card>
          }
        >
          <NetWorthChart />
        </Suspense>

        <div className="lg:col-span-5 space-y-6">
          <Suspense fallback={<Skeleton className="h-52 w-full rounded-2xl" />}>
            <MonthlyBalance />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-64 w-full rounded-2xl" />}>
            <MainGoal />
          </Suspense>
        </div>
      </div>

      {/* Suíte Quant Oficial — Acesso rápido estruturado */}
      <section
        aria-label="Acesso rápido à suíte quantitativa"
        data-tip="dashboard-quant-suite"
        className="space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold font-headline text-foreground">
              Suíte Quant Oficial
            </h2>
            <p className="text-xs text-muted-foreground">
              Pesquisa estatística, microestrutura e laboratórios Deriv integrados.
            </p>
          </div>
          <Link
            href="/quant-strike-suite"
            className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1 py-1 whitespace-nowrap shrink-0"
          >
            Abrir Quant Strike Suite
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border/70">
          {quantShortcuts.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group p-4 sm:p-5 min-h-[82px] flex items-start justify-between gap-3 transition-colors duration-150 hover:bg-muted/45 active:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                  <item.icon className="h-4 w-4 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                  <span className="truncate">{item.title}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                  {item.subtitle}
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 text-muted-foreground/50 group-hover:text-primary shrink-0 mt-0.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          ))}
        </div>
      </section>

      {/* Linha Inferior: Diagnóstico IA + Contas do Ciclo */}
      <div className="grid gap-6 lg:grid-cols-2 items-start">
        <Suspense fallback={<Skeleton className="h-52 w-full rounded-2xl" />}>
          <AIInsightCard />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-60 w-full rounded-2xl" />}>
          <UpcomingBills />
        </Suspense>
      </div>
    </div>
  );
}
