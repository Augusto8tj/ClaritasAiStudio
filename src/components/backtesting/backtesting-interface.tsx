'use client';

import React, { useMemo, useState } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertTriangle,
  Bot,
  Calculator,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Lightbulb,
  Loader2,
  Play,
  ShieldAlert,
  TrendingUp,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { getChatbotInsightsResponse } from "@/app/actions";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useDerivApiV2 } from "@/features/trading/hooks/use-deriv-api-v2";
import type { CandleData } from "@/lib/types";
import {
  mergeCandles,
  readCandlesFromFile,
} from "@/features/trading/services/candle-csv-import";
import { parseForexCsv } from "@/features/trading/services/forex-import";
import { fetchDerivCandlesPaged } from "@/features/trading/services/deriv-candle-fetch";
import {
  runSuperReport,
  type SuperReport,
} from "@/features/trading/services/super-report";
import {
  buildOosReport,
  runOosConfirmation,
  type OosReport,
} from "@/features/trading/services/oos-confirmation";
import {
  DEFAULT_BANKROLL_CFG,
  runBankrollSimulation,
  type BankrollCfg,
} from "@/features/trading/services/bankroll-sim";
import type { PromotedResearchEdge } from "@/features/trading/services/quant-strike-orchestrator";

const mqlSchema = z.object({
  mqlCode: z.string().min(50, "O código MQL5 precisa ter pelo menos 50 caracteres."),
});
type MqlFormValues = z.infer<typeof mqlSchema>;

interface DerivPreset {
  id: string;
  label: string;
  refSymbol: string;
  targetSymbol: string;
  refName: string;
  targetName: string;
  isForex: boolean;
}

const DERIV_PRESETS: DerivPreset[] = [
  {
    id: "btc-eth",
    label: "BTC → ETH (Cripto)",
    refSymbol: "cryBTCUSD",
    targetSymbol: "cryETHUSD",
    refName: "BTC",
    targetName: "ETH",
    isForex: false,
  },
  {
    id: "eur-gbp",
    label: "EURUSD → GBPUSD (Forex)",
    refSymbol: "frxEURUSD",
    targetSymbol: "frxGBPUSD",
    refName: "EURUSD",
    targetName: "GBPUSD",
    isForex: true,
  },
  {
    id: "usd-jpy",
    label: "USDJPY → EURJPY (Forex)",
    refSymbol: "frxUSDJPY",
    targetSymbol: "frxEURJPY",
    refName: "USDJPY",
    targetName: "EURJPY",
    isForex: true,
  },
];

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface BacktestingInterfaceProps {
  onPromoteEdge?: (edge: PromotedResearchEdge) => void;
}

export function BacktestingInterface({ onPromoteEdge }: BacktestingInterfaceProps = {}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { isConnected, getHistoricalData } = useDerivApiV2();

  // ---------------- ABA 1: MOTOR ESTATÍSTICO REAL ----------------
  const [dataSource, setDataSource] = useState<"file" | "deriv">("deriv");
  const [selectedPresetId, setSelectedPresetId] = useState<string>("btc-eth");
  const [refSymbol, setRefSymbol] = useState("cryBTCUSD");
  const [targetSymbol, setTargetSymbol] = useState("cryETHUSD");
  const [refName, setRefName] = useState("BTC");
  const [targetName, setTargetName] = useState("ETH");
  const [targetCandleCount, setTargetCandleCount] = useState(25000);
  const [payoutPct, setPayoutPct] = useState(85);
  const [extendedRules, setExtendedRules] = useState(false);
  const [excludeRollover, setExcludeRollover] = useState(false);
  const [includeOos, setIncludeOos] = useState(true);
  const [minCandles, setMinCandles] = useState(5000);

  const [refCandles, setRefCandles] = useState<CandleData[]>([]);
  const [targetCandles, setTargetCandles] = useState<CandleData[]>([]);
  const [sourceSummary, setSourceSummary] = useState<string>("Nenhum conjunto carregado ainda.");
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [isRunningBacktest, setIsRunningBacktest] = useState(false);
  const [superReport, setSuperReport] = useState<SuperReport | null>(null);
  const [oosReport, setOosReport] = useState<OosReport | null>(null);

  // ---------------- ABA 2: SIMULADOR DE BANCA (MONTE CARLO) ----------------
  const [bankCfg, setBankCfg] = useState<BankrollCfg>({
    ...DEFAULT_BANKROLL_CFG,
    p: 0.54,
    payoutPct: 85,
  });

  const bankSim = useMemo(() => {
    const safeCfg: BankrollCfg = {
      p: Math.max(0.01, Math.min(0.99, Number(bankCfg.p) || 0.5)),
      payoutPct: Math.max(1, Math.min(500, Number(bankCfg.payoutPct) || 85)),
      bankroll: Math.max(1, Number(bankCfg.bankroll) || 100),
      baseStake: Math.max(0.1, Number(bankCfg.baseStake) || 1),
      bets: Math.max(10, Math.min(5000, Math.round(Number(bankCfg.bets) || 500))),
      paths: Math.max(100, Math.min(10000, Math.round(Number(bankCfg.paths) || 3000))),
      kellyFraction: Math.max(0.05, Math.min(1, Number(bankCfg.kellyFraction) || 0.25)),
      martingaleMaxSteps: Math.max(1, Math.min(8, Math.round(Number(bankCfg.martingaleMaxSteps) || 3))),
      seed: bankCfg.seed ?? 26,
    };
    return runBankrollSimulation(safeCfg);
  }, [bankCfg]);

  // ---------------- ABA 3: AUDITORIA DE CÓDIGO MQL5 (IA) ----------------
  const [analyzingMql, setAnalyzingMql] = useState(false);
  const [mqlResult, setMqlResult] = useState<string | null>(null);

  const mqlForm = useForm<MqlFormValues>({
    resolver: zodResolver(mqlSchema),
    defaultValues: { mqlCode: "" },
  });

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const p = DERIV_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setRefSymbol(p.refSymbol);
    setTargetSymbol(p.targetSymbol);
    setRefName(p.refName);
    setTargetName(p.targetName);
    setExcludeRollover(p.isForex);
    setIncludeOos(!p.isForex);
  };

  const handleFileImport = async (role: "ref" | "target", fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsLoadingData(true);
    setProgressMsg(`Lendo ${fileList.length} arquivo(s) de ${role === "ref" ? refName : targetName}...`);
    try {
      const combined: CandleData[] = [];
      let totalSkipped = 0;
      for (const file of Array.from(fileList)) {
        const parsed = await readCandlesFromFile(file, (txt) => parseForexCsv(txt));
        for (const c of parsed.candles) combined.push(c);
        totalSkipped += parsed.skipped;
      }
      const merged = mergeCandles(combined);
      if (role === "ref") {
        setRefCandles(merged.candles);
      } else {
        setTargetCandles(merged.candles);
      }
      setSourceSummary(
        `Arquivos locais carregados (último lote: ${merged.candles.length.toLocaleString()} velas válidas, ${merged.duplicates} duplicatas removidas, ${totalSkipped} linhas ignoradas).`
      );
      toast({
        title: "Arquivo importado",
        description: `${merged.candles.length.toLocaleString()} velas de 1m carregadas para ${role === "ref" ? refName : targetName}.`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Erro ao processar arquivo CSV/ZIP.";
      toast({ variant: "destructive", title: "Falha na importação", description: msg });
    } finally {
      setIsLoadingData(false);
      setProgressMsg(null);
    }
  };

  const handleFetchFromDeriv = async () => {
    if (!isConnected) {
      toast({
        variant: "destructive",
        title: "Deriv desconectada",
        description: "Aguarde a conexão com a Deriv (ou verifique as credenciais em Configurações/Secrets).",
      });
      return;
    }
    setIsLoadingData(true);
    setProgressMsg(`Iniciando download paginado de ${refSymbol} e ${targetSymbol}...`);
    try {
      const fetcher = (symbol: string, style: "candles", count: number, granularity?: string, endEpoch?: number) =>
        getHistoricalData(symbol, style, count, (granularity as "1m") ?? "1m", endEpoch);

      const cRef = await fetchDerivCandlesPaged(fetcher, refSymbol.trim(), targetCandleCount, setProgressMsg, 120);
      const cTarget = await fetchDerivCandlesPaged(fetcher, targetSymbol.trim(), targetCandleCount, setProgressMsg, 120);

      setRefCandles(cRef);
      setTargetCandles(cTarget);
      setSourceSummary(
        `Deriv API (1m): ${refName} (${cRef.length.toLocaleString()} velas) e ${targetName} (${cTarget.length.toLocaleString()} velas).`
      );
      toast({
        title: "Histórico baixado da Deriv",
        description: `${cRef.length.toLocaleString()} velas de ${refName} e ${cTarget.length.toLocaleString()} de ${targetName}.`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Falha ao baixar histórico da Deriv.";
      toast({ variant: "destructive", title: "Erro ao baixar velas", description: msg });
    } finally {
      setIsLoadingData(false);
      setProgressMsg(null);
    }
  };

  const handleRunStatisticalBacktest = () => {
    if (refCandles.length < 1000 || targetCandles.length < 1000) {
      toast({
        variant: "destructive",
        title: "Dados insuficientes",
        description: "Carregue ou baixe primeiro as velas de 1m dos dois ativos (Referência e Alvo).",
      });
      return;
    }

    setIsRunningBacktest(true);
    setTimeout(() => {
      try {
        const isCryptoBtcEth = refName.toUpperCase() === "BTC" && targetName.toUpperCase() === "ETH";
        const sr = runSuperReport(refCandles, targetCandles, {
          names: { ref: refName.trim() || "REF", target: targetName.trim() || "ALVO" },
          extended: extendedRules,
          excludeRollover,
          minCandles: Math.max(2000, minCandles),
          payouts: [Math.max(50, payoutPct - 5), payoutPct, Math.min(98, payoutPct + 5)],
          placeboReps: 999,
          holdoutFraction: 0.3,
          includeWindows: isCryptoBtcEth,
          source: dataSource === "deriv" ? `Deriv API (${refSymbol} / ${targetSymbol})` : "Arquivos CSV/ZIP locais",
        });
        setSuperReport(sr);

        if (includeOos && isCryptoBtcEth) {
          const oos = runOosConfirmation(refCandles, targetCandles, {
            payoutPct,
            placeboReps: 499,
            source: dataSource === "deriv" ? "Deriv API" : "CSV/ZIP Local",
          });
          setOosReport(oos);
        } else {
          setOosReport(null);
        }

        if (!sr.ok) {
          toast({
            variant: "destructive",
            title: "Amostra abaixo do mínimo",
            description: sr.reason || "Carregue mais velas alinhadas.",
          });
        } else {
          toast({
            title: "Backtest estatístico concluído",
            description: `${sr.results.length} regras testadas em ${sr.candles.toLocaleString()} velas (${sr.survivors} sobrevivente(s) após Holm).`,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erro interno ao rodar motor estatístico.";
        toast({ variant: "destructive", title: "Erro no motor", description: msg });
      } finally {
        setIsRunningBacktest(false);
      }
    }, 30);
  };

  const fullReportText = useMemo(() => {
    const blocks: string[] = [];
    if (superReport) blocks.push(superReport.text);
    if (oosReport) blocks.push(buildOosReport(oosReport));
    return blocks.join("\n\n" + "=".repeat(64) + "\n\n");
  }, [superReport, oosReport]);

  const topRules = useMemo(() => {
    if (!superReport || !superReport.ok) return [];
    return [...superReport.results]
      .filter((r) => r.stats.n >= 20)
      .sort((a, b) => Math.abs(b.stats.z) - Math.abs(a.stats.z))
      .slice(0, 12);
  }, [superReport]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "Copiado", description: `${label} copiado para a área de transferência.` });
    } catch {
      toast({ variant: "destructive", title: "Erro ao copiar", description: "Não foi possível acessar a área de transferência." });
    }
  };

  const onMqlSubmit: SubmitHandler<MqlFormValues> = async (data) => {
    if (!user) {
      setMqlResult("Erro: usuário não autenticado.");
      return;
    }
    setAnalyzingMql(true);
    setMqlResult(null);
    const query = `Faça uma AUDITORIA ESTRUTURAL TÉCNICA (sem inventar P&L, taxa de acerto ou backtest fictício) do código MQL5 abaixo. Identifique: (1) lógica de entrada/saída, (2) falhas de gestão de risco (martingale, falta de stop loss, exposição), (3) bugs potenciais em OnTick/OnTrade, e (4) sugestões de robustez:\n\n\`\`\`mql5\n${data.mqlCode}\n\`\`\``;
    const response = await getChatbotInsightsResponse({
      query,
      history: [],
      userId: user.uid,
    });
    if (response.success) {
      setMqlResult(response.success);
    } else {
      setMqlResult(`Erro na auditoria de código: ${response.error}`);
    }
    setAnalyzingMql(false);
  };

  const breakevenPct = (1 / (1 + (bankCfg.payoutPct || 85) / 100)) * 100;
  const theoreticalEvPct = bankSim.results[0]?.theoreticalEvPerStake * 100;

  return (
    <Tabs defaultValue="statistical" className="space-y-6">
      <TabsList data-tip="backtest-tabs" className="grid w-full grid-cols-1 sm:grid-cols-3 h-auto">
        <TabsTrigger value="statistical" className="gap-2 py-2.5">
          <FlaskConical className="h-4 w-4" />
          Motor Estatístico (Holm & OOS)
        </TabsTrigger>
        <TabsTrigger value="bankroll" className="gap-2 py-2.5">
          <Calculator className="h-4 w-4" />
          Simulador de Banca (Monte Carlo)
        </TabsTrigger>
        <TabsTrigger value="mql" className="gap-2 py-2.5">
          <Bot className="h-4 w-4" />
          Auditoria de Código MQL5 (IA)
        </TabsTrigger>
      </TabsList>

      {/* ===================== ABA 1: MOTOR ESTATÍSTICO REAL ===================== */}
      <TabsContent value="statistical" className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="font-headline flex items-center gap-2 text-lg">
                <Database className="h-5 w-5 text-primary" />
                1. Dados Históricos Reais (Velas 1m)
              </CardTitle>
              <CardDescription>
                Importe arquivos .csv/.zip (Binance, Dukascopy, HistData, MT5) ou baixe direto da Deriv API.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div data-tip="backtest-data-source" className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={dataSource === "deriv" ? "default" : "outline"}
                  onClick={() => setDataSource("deriv")}
                  size="sm"
                >
                  Deriv API (Live 1m)
                </Button>
                <Button
                  type="button"
                  variant={dataSource === "file" ? "default" : "outline"}
                  onClick={() => setDataSource("file")}
                  size="sm"
                >
                  Upload CSV / ZIP
                </Button>
              </div>

              {dataSource === "deriv" ? (
                <div className="space-y-3 pt-3 border-t border-border/70">
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Presets Rápidos</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {DERIV_PRESETS.map((p) => (
                        <Button
                          key={p.id}
                          type="button"
                          size="sm"
                          variant={selectedPresetId === p.id ? "secondary" : "outline"}
                          className="text-xs h-7"
                          onClick={() => handleSelectPreset(p.id)}
                        >
                          {p.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label htmlFor="ref-sym" className="text-xs">Símbolo Referência</Label>
                      <Input
                        id="ref-sym"
                        value={refSymbol}
                        onChange={(e) => setRefSymbol(e.target.value)}
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="tgt-sym" className="text-xs">Símbolo Alvo</Label>
                      <Input
                        id="tgt-sym"
                        value={targetSymbol}
                        onChange={(e) => setTargetSymbol(e.target.value)}
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="candle-count" className="text-xs">
                      Velas 1m por ativo (Deriv entrega até ~40.000 ≈ 28 dias)
                    </Label>
                    <Input
                      id="candle-count"
                      type="number"
                      min={5000}
                      max={40000}
                      step={5000}
                      value={targetCandleCount}
                      onChange={(e) => setTargetCandleCount(Number(e.target.value) || 20000)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    onClick={handleFetchFromDeriv}
                    disabled={isLoadingData || !isConnected}
                    className="w-full"
                    variant="secondary"
                  >
                    {isLoadingData ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="mr-2 h-4 w-4" />
                    )}
                    {isLoadingData ? progressMsg || "Baixando..." : "Baixar Histórico da Deriv"}
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 pt-3 border-t border-border/70">
                  <div className="space-y-1.5">
                    <Label htmlFor="file-ref" className="text-xs flex items-center gap-1.5">
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Ativo Referência ({refName}) — .csv ou .zip (múltiplos arquivos aceitos)
                    </Label>
                    <Input
                      id="file-ref"
                      type="file"
                      accept=".csv,.zip,.txt"
                      multiple
                      disabled={isLoadingData}
                      onChange={(e) => handleFileImport("ref", e.target.files)}
                      className="h-9 text-xs cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="file-tgt" className="text-xs flex items-center gap-1.5">
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Ativo Alvo ({targetName}) — .csv ou .zip (múltiplos arquivos aceitos)
                    </Label>
                    <Input
                      id="file-tgt"
                      type="file"
                      accept=".csv,.zip,.txt"
                      multiple
                      disabled={isLoadingData}
                      onChange={(e) => handleFileImport("target", e.target.files)}
                      className="h-9 text-xs cursor-pointer"
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-border/70 text-xs text-muted-foreground space-y-1">
                <div className="font-medium text-foreground">Dados carregados em memória</div>
                <div>{sourceSummary}</div>
                <div className="flex gap-4 pt-0.5 tabular-nums">
                  <span>{refName}: <strong className="text-foreground font-mono">{refCandles.length.toLocaleString()}</strong></span>
                  <span>{targetName}: <strong className="text-foreground font-mono">{targetCandles.length.toLocaleString()}</strong></span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="space-y-1">
                  <Label htmlFor="ref-name" className="text-xs">Rótulo Referência</Label>
                  <Input id="ref-name" value={refName} onChange={(e) => setRefName(e.target.value)} className="h-8 text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tgt-name" className="text-xs">Rótulo Alvo</Label>
                  <Input id="tgt-name" value={targetName} onChange={(e) => setTargetName(e.target.value)} className="h-8 text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="payout-ref" className="text-xs">Payout Referência (%)</Label>
                  <Input
                    id="payout-ref"
                    type="number"
                    min={50}
                    max={98}
                    value={payoutPct}
                    onChange={(e) => setPayoutPct(Number(e.target.value) || 85)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="min-candles" className="text-xs">Mínimo de Velas</Label>
                  <Input
                    id="min-candles"
                    type="number"
                    min={2000}
                    max={100000}
                    step={1000}
                    value={minCandles}
                    onChange={(e) => setMinCandles(Number(e.target.value) || 5000)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="ext-rules"
                    checked={extendedRules}
                    onCheckedChange={(v) => setExtendedRules(v === true)}
                  />
                  <Label htmlFor="ext-rules" className="text-xs cursor-pointer">
                    Grade estendida (190 regras pré-registradas com famílias F/G)
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="rollover-fx"
                    checked={excludeRollover}
                    onCheckedChange={(v) => setExcludeRollover(v === true)}
                  />
                  <Label htmlFor="rollover-fx" className="text-xs cursor-pointer">
                    Excluir janela de rollover Forex (21:45–22:15 UTC)
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="inc-oos"
                    checked={includeOos}
                    onCheckedChange={(v) => setIncludeOos(v === true)}
                  />
                  <Label htmlFor="inc-oos" className="text-xs cursor-pointer">
                    Rodar Confirmação OOS congelada (H3_ALTA @ 15m, para BTC/ETH)
                  </Label>
                </div>
              </div>

              <Button
                type="button"
                data-tip="backtest-run-btn"
                onClick={handleRunStatisticalBacktest}
                disabled={isRunningBacktest || isLoadingData || refCandles.length < 1000 || targetCandles.length < 1000}
                className="w-full"
              >
                {isRunningBacktest ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Play className="mr-2 h-4 w-4" />
                )}
                Executar Super Relatório Estatístico
              </Button>
            </CardContent>
          </Card>

          <Card data-tip="backtest-results-panel" className="lg:col-span-7 flex flex-col">
            <CardHeader>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <CardTitle className="font-headline text-lg">2. Resultados Estatísticos Auditáveis</CardTitle>
                  <CardDescription>
                    Erro-padrão agrupado por dia, correção de multiplicidade de Holm, walk-forward (70/30) e permutação de sinais por dia.
                  </CardDescription>
                </div>
                {fullReportText && (
                  <div className="flex flex-wrap gap-2">
                    {onPromoteEdge && topRules.length > 0 && (
                      <Button
                        size="sm"
                        onClick={() => {
                          const best = topRules[0];
                          const pRatio = Math.max(0.55, (payoutPct || 85) / 100);
                          const evPct = (best.stats.winRate * pRatio - (1 - best.stats.winRate)) * 100;
                          const labelUpper = best.rule.label.toUpperCase();
                          const directionBias: 'rise' | 'fall' | 'both' =
                            labelUpper.includes('CALL') || labelUpper.includes('ALTA')
                              ? 'rise'
                              : labelUpper.includes('PUT') || labelUpper.includes('QUEDA')
                                ? 'fall'
                                : 'both';
                          onPromoteEdge({
                            id: `bt-${best.rule.id}-${Date.now()}`,
                            source: 'backtest',
                            symbol: targetSymbol,
                            displayLabel: `${refName} → ${targetName}`,
                            ruleLabel: best.rule.label,
                            directionBias,
                            recommendedMinutes: Math.max(1, Math.min(15, best.rule.horizon || 5)),
                            winRate: best.stats.winRate,
                            measuredPayoutPct: payoutPct || 85,
                            evPct,
                            sampleSize: best.stats.n,
                            promotedAt: new Date().toISOString(),
                          });
                        }}
                      >
                        <Zap className="mr-1.5 h-3.5 w-3.5" />
                        Promover ao Desk
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleCopyText(fullReportText, "Relatório estatístico")}
                    >
                      <Copy className="mr-1.5 h-3.5 w-3.5" />
                      Copiar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => downloadTextFile(`claritas-backtest-${refName}-${targetName}.txt`, fullReportText)}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      .TXT
                    </Button>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4 flex-1">
              {!superReport ? (
                <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground space-y-2 border border-dashed rounded-lg">
                  <FlaskConical className="h-10 w-10 opacity-40" />
                  <p className="text-sm font-medium text-foreground">Nenhuma execução estatística ainda</p>
                  <p className="text-xs max-w-md">
                    Baixe velas reais de 1m da Deriv ou importe CSV/ZIP à esquerda e clique em <strong>Executar Super Relatório Estatístico</strong>.
                  </p>
                </div>
              ) : !superReport.ok ? (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Dados insuficientes para inferência confiável</AlertTitle>
                  <AlertDescription>{superReport.reason}</AlertDescription>
                </Alert>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 border-y border-border/70 divide-y sm:divide-y-0 sm:divide-x divide-border/70 -mx-5 sm:-mx-6">
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-muted-foreground">Velas Alinhadas</div>
                      <div className="text-xl font-semibold font-headline tabular-nums mt-0.5">{superReport.candles.toLocaleString()}</div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">{superReport.days.toFixed(1)} dias</div>
                    </div>
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-muted-foreground">Regras Testadas</div>
                      <div className="text-xl font-semibold font-headline tabular-nums mt-0.5">{superReport.results.length}</div>
                      <div className="text-[11px] text-muted-foreground">Correção de Holm</div>
                    </div>
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-muted-foreground">Sobreviventes Holm</div>
                      <div className={`text-xl font-semibold font-headline tabular-nums mt-0.5 ${superReport.survivors > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                        {superReport.survivors}
                      </div>
                      <div className="text-[11px] text-muted-foreground">p_adj &lt; 0.05 + 2 metades</div>
                    </div>
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-muted-foreground">Walk-Forward (30%)</div>
                      <div className="text-xl font-semibold font-headline tabular-nums mt-0.5">
                        {superReport.walkForward
                          ? `${superReport.walkForward.confirmed}/${superReport.walkForward.selected}`
                          : "n/d"}
                      </div>
                      <div className="text-[11px] text-muted-foreground">Confirmadas no holdout</div>
                    </div>
                  </div>

                  {oosReport && (
                    <Alert className={oosReport.verdict === "CONFIRMADO" ? "border-emerald-500/40 bg-emerald-500/5" : "border-amber-500/40 bg-amber-500/5"}>
                      {oosReport.verdict === "CONFIRMADO" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 text-amber-500" />
                      )}
                      <AlertTitle>Veredito OOS (H3_ALTA @ 15m): {oosReport.verdict}</AlertTitle>
                      <AlertDescription className="text-xs">{oosReport.conclusion}</AlertDescription>
                    </Alert>
                  )}

                  {topRules.length > 0 && (
                    <div className="rounded-lg border overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs">Regra</TableHead>
                            <TableHead className="text-xs text-right">N</TableHead>
                            <TableHead className="text-xs text-right">WinRate</TableHead>
                            <TableHead className="text-xs text-right">Wilson 95%</TableHead>
                            <TableHead className="text-xs text-right">z (dia)</TableHead>
                            <TableHead className="text-xs text-right">p Holm</TableHead>
                            <TableHead className="text-xs text-right">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {topRules.map((r) => (
                            <TableRow key={r.rule.id}>
                              <TableCell className="text-xs font-medium max-w-[220px] truncate" title={r.rule.label}>
                                {r.rule.label}
                              </TableCell>
                              <TableCell className="text-xs text-right font-mono">{r.stats.n}</TableCell>
                              <TableCell className="text-xs text-right font-mono">
                                {(r.stats.winRate * 100).toFixed(1)}%
                              </TableCell>
                              <TableCell className="text-xs text-right font-mono text-muted-foreground">
                                [{(r.stats.wilson[0] * 100).toFixed(1)}–{(r.stats.wilson[1] * 100).toFixed(1)}%]
                              </TableCell>
                              <TableCell className="text-xs text-right font-mono">{r.stats.z.toFixed(2)}</TableCell>
                              <TableCell className="text-xs text-right font-mono">
                                {r.pAdj < 0.001 ? r.pAdj.toExponential(1) : r.pAdj.toFixed(3)}
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {r.survivor ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                    Sobrevivente
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">Descartada</span>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Relatório Completo (Audit Log)</Label>
                    <pre className="p-3 rounded-lg bg-muted/50 border text-[11px] font-mono overflow-x-auto max-h-80 whitespace-pre-wrap">
                      {fullReportText}
                    </pre>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </TabsContent>

      {/* ===================== ABA 2: SIMULADOR DE BANCA MONTE CARLO ===================== */}
      <TabsContent value="bankroll" className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle className="font-headline text-lg flex items-center gap-2">
                <Calculator className="h-5 w-5 text-primary" />
                Premissas da Simulação
              </CardTitle>
              <CardDescription>
                Simula milhares de trajetórias independentes comparando Stake Fixo, Kelly Fracionado e Martingale.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Acerto p (%)</Label>
                  <Input
                    type="number"
                    step={0.5}
                    min={1}
                    max={99}
                    value={Number((bankCfg.p * 100).toFixed(2))}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, p: (Number(e.target.value) || 50) / 100 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Payout (%)</Label>
                  <Input
                    type="number"
                    step={1}
                    min={5}
                    max={300}
                    value={bankCfg.payoutPct}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, payoutPct: Number(e.target.value) || 85 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Banca Inicial (USD)</Label>
                  <Input
                    type="number"
                    min={10}
                    value={bankCfg.bankroll}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, bankroll: Number(e.target.value) || 100 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Stake Base (USD)</Label>
                  <Input
                    type="number"
                    step={0.5}
                    min={0.35}
                    value={bankCfg.baseStake}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, baseStake: Number(e.target.value) || 1 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Apostas / Trajetória</Label>
                  <Input
                    type="number"
                    step={50}
                    min={20}
                    max={3000}
                    value={bankCfg.bets}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, bets: Number(e.target.value) || 500 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Trajetórias Monte Carlo</Label>
                  <Input
                    type="number"
                    step={500}
                    min={200}
                    max={10000}
                    value={bankCfg.paths}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, paths: Number(e.target.value) || 3000 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Fração de Kelly (0.1–1.0)</Label>
                  <Input
                    type="number"
                    step={0.05}
                    min={0.05}
                    max={1}
                    value={bankCfg.kellyFraction}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, kellyFraction: Number(e.target.value) || 0.25 }))}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Passos Martingale (ciclo)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={7}
                    value={bankCfg.martingaleMaxSteps}
                    onChange={(e) => setBankCfg((prev) => ({ ...prev, martingaleMaxSteps: Number(e.target.value) || 3 }))}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <Alert className={theoreticalEvPct > 0 ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5"}>
                <TrendingUp className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">
                  Breakeven: {breakevenPct.toFixed(2)}% | EV Teórico: {theoreticalEvPct >= 0 ? "+" : ""}
                  {theoreticalEvPct.toFixed(2)}% / USD
                </AlertTitle>
                <AlertDescription className="text-[11px]">
                  {theoreticalEvPct > 0
                    ? "Há vantagem matemática real sobre o payout. Compare o risco de ruína e drawdown entre os esquemas."
                    : "Sem vantagem estatística (EV <= 0). Nenhum esquema de gestão de banca torna EV negativo em positivo."}
                </AlertDescription>
              </Alert>
            </CardContent>
          </Card>

          <div className="lg:col-span-8 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {bankSim.results.map((r) => (
                <Card key={r.scheme} className={r.scheme === "MARTINGALE" ? "border-amber-500/35" : ""}>
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-semibold tracking-tight ${
                          r.scheme === "MARTINGALE"
                            ? "text-destructive"
                            : r.scheme === "KELLY"
                              ? "text-primary"
                              : "text-foreground"
                        }`}
                      >
                        {r.scheme === "FIXO" ? "Stake Fixo" : r.scheme === "KELLY" ? "Kelly Fracionado" : "Martingale"}
                      </span>
                      <span className="font-mono text-muted-foreground tabular-nums">
                        EV emp: {(r.empiricalEvPerStake * 100).toFixed(2)}%
                      </span>
                    </div>
                    <CardTitle className="text-sm font-medium text-muted-foreground pt-0.5">{r.label}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Banca Final Mediana</span>
                      <span className="font-mono font-semibold">${r.medianFinal.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Faixa p5 – p95</span>
                      <span className="font-mono">${r.p5Final.toFixed(1)} – ${r.p95Final.toFixed(1)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Risco de Ruína</span>
                      <span className={`font-mono font-semibold ${r.ruinProb > 0.05 ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}`}>
                        {(r.ruinProb * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">P(Final &gt; Inicial)</span>
                      <span className="font-mono">{(r.probFinalAboveStart * 100).toFixed(1)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Drawdown Med / p95</span>
                      <span className="font-mono">
                        ${r.worstDrawdownMedian.toFixed(1)} / ${r.worstDrawdownP95.toFixed(1)}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-headline">Relatório Analítico V26</CardTitle>
                  <CardDescription className="text-xs">
                    Ciclo de Martingale ({bankCfg.martingaleMaxSteps} passos): perda cheia de{" "}
                    <strong>${bankSim.cycle.fullLoss.toFixed(2)}</strong> com probabilidade{" "}
                    <strong>{(bankSim.cycle.pFullLoss * 100).toFixed(2)}%</strong> por ciclo.
                  </CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={() => handleCopyText(bankSim.text, "Relatório Monte Carlo")}>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  Copiar
                </Button>
              </CardHeader>
              <CardContent>
                <pre className="p-3 rounded-lg bg-muted/50 border text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                  {bankSim.text}
                </pre>
              </CardContent>
            </Card>
          </div>
        </div>
      </TabsContent>

      {/* ===================== ABA 3: AUDITORIA ESTRUTURAL MQL5 (IA) ===================== */}
      <TabsContent value="mql">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card className="flex flex-col">
            <CardHeader>
              <CardTitle className="font-headline text-lg flex items-center gap-2">
                <Bot className="h-5 w-5 text-primary" />
                Auditoria Estrutural de Código MQL5
              </CardTitle>
              <CardDescription>
                Revisão técnica da lógica de entrada, gestão de risco e bugs em código-fonte `.mq5`.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex-1 flex flex-col space-y-4">
              <Alert className="bg-amber-500/5 border-amber-500/30">
                <ShieldAlert className="h-4 w-4 text-amber-500" />
                <AlertTitle className="text-xs font-semibold">Escopo Auditável</AlertTitle>
                <AlertDescription className="text-xs">
                  A IA revisa apenas a arquitetura e os riscos do código-fonte. Ela <strong>não simula P&L histórico</strong> — use as abas <strong>Motor Estatístico</strong> e <strong>Simulador de Banca</strong> para métricas quantitativas reais.
                </AlertDescription>
              </Alert>

              <Form {...mqlForm}>
                <form onSubmit={mqlForm.handleSubmit(onMqlSubmit)} className="space-y-4 flex flex-col flex-1">
                  <FormField
                    control={mqlForm.control}
                    name="mqlCode"
                    render={({ field }) => (
                      <FormItem className="flex-1 flex flex-col">
                        <FormLabel>Código-Fonte do Robô (.mq5)</FormLabel>
                        <FormControl>
                          <Textarea
                            placeholder="Cole aqui as funções OnTick(), OnTrade() e regras de gestão de lote do seu EA MQL5..."
                            className="min-h-[240px] flex-1 resize-none font-mono text-xs"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <Alert className="bg-primary/5 border-primary/20">
                    <Lightbulb className="h-4 w-4 text-primary" />
                    <AlertTitle className="text-xs text-primary font-headline">Dica</AlertTitle>
                    <AlertDescription className="text-xs text-primary/90">
                      Inclua a definição dos indicadores, cálculo de lote/martingale e envio de ordens para uma auditoria mais precisa.
                    </AlertDescription>
                  </Alert>
                  <Button type="submit" disabled={analyzingMql} className="w-full">
                    {analyzingMql ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Bot className="mr-2 h-4 w-4" />}
                    Auditar Código com IA
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>

          <Card className="flex flex-col">
            <CardHeader>
              <CardTitle className="font-headline text-lg">Parecer Técnico do Código</CardTitle>
              <CardDescription>
                Relatório de riscos, falhas lógicas e pontos de melhoria identificados.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex-1">
              {analyzingMql ? (
                <div className="flex items-center justify-center py-20">
                  <Loader2 className="h-7 w-7 animate-spin text-primary" />
                  <p className="ml-3 text-sm text-muted-foreground">Auditando lógica MQL5...</p>
                </div>
              ) : mqlResult ? (
                <div className="rounded-lg border bg-muted/30 p-4 text-sm whitespace-pre-wrap max-h-[520px] overflow-y-auto">
                  {mqlResult}
                </div>
              ) : (
                <div className="flex items-center justify-center py-20 text-center text-sm text-muted-foreground border border-dashed rounded-lg">
                  O parecer estrutural do seu robô MQL5 aparecerá aqui.
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </TabsContent>
    </Tabs>
  );
}
