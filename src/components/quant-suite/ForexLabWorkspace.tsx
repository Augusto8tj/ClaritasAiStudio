// /src/components/quant-suite/ForexLabWorkspace.tsx
'use client';

/**
 * Workspace unificado do Forex Lab (pesquisa de pares com cesta USD, 190 regras com Holm,
 * confirmação pré-registrada, varredura de payout, simulador de banca e coletor de assimetria),
 * agora integrado diretamente ao Desk de Execução & Auto-Scalp da Quant Strike Suite.
 */

import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Copy, Download, Globe, Loader2, ShieldCheck, Zap } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useForexLab, USD_INDEX } from '@/features/trading/hooks/use-forex-lab';
import { weekendFuseDiagnostics } from '@/features/trading/services/forex-import';
import { useSkewLogger } from '@/features/trading/hooks/use-skew-logger';
import type { PromotedResearchEdge } from '@/features/trading/services/quant-strike-orchestrator';

const DEFAULT_PAIRS = 'EURUSD,GBPUSD,USDJPY,AUDUSD,USDCAD,USDCHF';

function ReportBox({ text, file, h = 'h-52' }: { text: string; file: string; h?: string }) {
  const { toast } = useToast();
  if (!text) return null;
  return (
    <div className="space-y-2 pt-2">
      <textarea
        readOnly
        value={text}
        className={`w-full ${h} text-[11px] font-mono border border-border/80 rounded-xl bg-muted/20 p-2.5`}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          className="flex-1 min-w-[130px]"
          onClick={() => {
            navigator.clipboard
              .writeText(text)
              .then(() => toast({ title: 'Relatório copiado!' }))
              .catch(() =>
                toast({
                  title: 'Erro ao copiar',
                  description: 'Não foi possível copiar para a área de transferência.',
                  variant: 'destructive',
                })
              );
          }}
        >
          <Copy className="h-3.5 w-3.5 mr-1.5" />
          Copiar tudo
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="flex-1 min-w-[130px]"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = file;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          <Download className="h-3.5 w-3.5 mr-1.5" />
          Baixar .txt
        </Button>
      </div>
    </div>
  );
}

export interface ForexLabWorkspaceProps {
  onPromoteEdge?: (edge: PromotedResearchEdge) => void;
}

export function ForexLabWorkspace({ onPromoteEdge }: ForexLabWorkspaceProps) {
  const { toast } = useToast();
  const lab = useForexLab();
  const skew = useSkewLogger();

  const [files, setFiles] = useState<File[]>([]);
  const [tz, setTz] = useState('0');
  const [fillGaps, setFillGaps] = useState(true);
  const [pairsText, setPairsText] = useState(DEFAULT_PAIRS);
  const [count, setCount] = useState('40000');
  const [refKey, setRefKey] = useState(USD_INDEX);
  const [target, setTarget] = useState('');
  const [durationMin, setDurationMin] = useState('15');
  const [sweepPairs, setSweepPairs] = useState('EURUSD,GBPUSD,USDJPY,AUDUSD,USDCAD,USDCHF,NZDUSD');
  const [sweepDurs, setSweepDurs] = useState('15,30,60,120,240');
  const [skewPairs, setSkewPairs] = useState('EURUSD,GBPUSD');
  const [exclRoll, setExclRoll] = useState(true);
  const [bkP, setBkP] = useState('55');
  const [bkPay, setBkPay] = useState('89');
  const [bkBank, setBkBank] = useState('100');
  const [bkStake, setBkStake] = useState('1');

  const pairs = useMemo(() => Object.keys(lab.datasets).sort(), [lab.datasets]);
  const effectiveTarget = target && lab.datasets[target] ? target : pairs[0] ?? '';
  const fmtDate = (e: number) => new Date(e * 1000).toISOString().slice(0, 10);

  const fuse = useMemo(() => {
    const o: Record<string, { suspicious: boolean; text: string }> = {};
    Object.values(lab.datasets).forEach((x) => {
      const w = weekendFuseDiagnostics(x.candles);
      o[x.pair] = { suspicious: w.suspicious, text: w.text };
    });
    return o;
  }, [lab.datasets]);

  const num = (v: string, dflt: number) => {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : dflt;
  };

  const handlePromoteForexPair = () => {
    if (!onPromoteEdge) return;
    const cleanPair = (effectiveTarget || 'EURUSD').replace(/^frx/i, '').toUpperCase();
    const derivSymbol = `frx${cleanPair}`;
    const pEst = Math.max(0.5, Math.min(0.68, num(bkP, 55) / 100));
    const payEst = Math.max(60, Math.min(98, num(bkPay, 89)));
    const evPct = (pEst * (payEst / 100) - (1 - pEst)) * 100;
    const durMin = Math.max(1, Math.min(15, Math.round(num(durationMin, 15))));

    onPromoteEdge({
      id: `fx-${cleanPair}-${Date.now()}`,
      source: 'forex',
      symbol: derivSymbol,
      displayLabel: `${cleanPair} (Forex Lab)`,
      ruleLabel:
        refKey === USD_INDEX
          ? `Spread ${cleanPair} vs Índice USD (${durMin}m)`
          : `${refKey} → ${cleanPair} (${durMin}m)`,
      directionBias: 'both',
      recommendedMinutes: durMin,
      winRate: pEst,
      measuredPayoutPct: payEst,
      evPct,
      sampleSize: lab.datasets[cleanPair]?.candles?.length ?? 0,
      promotedAt: new Date().toISOString(),
    });
    toast({
      title: `${cleanPair} promovido ao Desk`,
      description: `O ativo ${derivSymbol} foi enviado para o Desk de Auto-Execução com teto de ${durMin} min.`,
    });
  };

  return (
    <div className="space-y-5">
      <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-headline flex items-center gap-2">
                <Globe className="h-4 w-4 text-primary" />
                Laboratório Estatístico Forex · 190 Regras & Sondas Reais
              </CardTitle>
              <CardDescription className="text-xs mt-1">
                Importe CSV/ZIP ou baixe até 28 dias de velas 1m da Deriv, valide com correção de Holm + Holdout e promova o par vencedor diretamente para o Desk de Execução.
              </CardDescription>
            </div>
            {onPromoteEdge && (
              <Button
                size="sm"
                onClick={handlePromoteForexPair}
                className="shrink-0 w-full sm:w-auto"
              >
                <Zap className="h-3.5 w-3.5 mr-1.5" />
                Promover {effectiveTarget || 'EURUSD'} ao Desk
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card data-tip="forex-import-files" className="rounded-2xl border-border/80 bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-headline">1a) Importar arquivos (.csv / .zip)</CardTitle>
            <CardDescription className="text-xs">
              Compatível com forexsb FSB, MetaTrader, Dukascopy e HistData.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <input
              type="file"
              multiple
              accept=".csv,.zip,.txt"
              className="text-xs w-full max-w-full file:mr-2 file:rounded-md file:border file:border-border file:bg-muted/50 file:px-2.5 file:py-1 file:text-xs"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-xs shrink-0">Ajuste UTC (h)</Label>
              <Input
                value={tz}
                onChange={(e) => setTz(e.target.value)}
                className="h-9 sm:h-8 w-20 text-xs tabular-nums"
              />
              <span className="text-[11px] text-muted-foreground">
                FSB/Dukascopy: 0 · HistData: +5
              </span>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Checkbox checked={fillGaps} onCheckedChange={(v) => setFillGaps(v === true)} />
              Preencher lacunas de até 5 min (velas planas)
            </label>
            <Button
              size="sm"
              className="w-full h-10 sm:h-9"
              disabled={lab.busy || files.length === 0}
              onClick={() => lab.loadFiles(files, { tzOffsetHours: Number(tz) || 0, fillGaps })}
            >
              {lab.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Carregar arquivos'}
            </Button>
          </CardContent>
        </Card>

        <Card data-tip="forex-download-deriv" className="rounded-2xl border-border/80 bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-headline">1b) Baixar histórico 1m direto da Deriv</CardTitle>
            <CardDescription className="text-xs">
              Coleta paginada pela conexão ativa (~28 dias por par).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              value={pairsText}
              onChange={(e) => setPairsText(e.target.value)}
              className="h-9 sm:h-8 text-xs font-mono"
            />
            <div className="flex items-center gap-2">
              <Label className="text-xs shrink-0">Velas por par</Label>
              <Input
                value={count}
                onChange={(e) => setCount(e.target.value)}
                className="h-9 sm:h-8 w-28 text-xs tabular-nums"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              className="w-full h-10 sm:h-9"
              disabled={lab.busy || !lab.isConnected}
              onClick={() =>
                lab.downloadFromDeriv(
                  pairsText
                    .split(/[,\s]+/)
                    .map((s) => s.trim().toUpperCase().replace(/^FRX/, ''))
                    .filter(Boolean),
                  Math.max(1000, Number(count) || 40000),
                  fillGaps
                )
              }
            >
              {lab.isConnected ? 'Baixar histórico da Deriv' : 'Conecte-se à Deriv para baixar'}
            </Button>
            {lab.busy && lab.progress && (
              <p className="text-[11px] text-muted-foreground">{lab.progress}</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-headline">Qualidade dos dados carregados</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {pairs.length === 0 && (
            <p className="text-xs text-muted-foreground">
              Nenhum par carregado ainda. Baixe da Deriv ou importe CSV/ZIP acima.
            </p>
          )}
          {pairs.map((p) => {
            const x = lab.datasets[p];
            const q = x.quality;
            return (
              <div
                key={p}
                className="text-xs flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 py-2 last:border-0 tabular-nums"
              >
                <span className="font-semibold text-foreground">{p}</span>
                <span className="text-muted-foreground">{q.n.toLocaleString()} velas</span>
                <span className="text-muted-foreground">
                  {fmtDate(q.from)} → {fmtDate(q.to)}
                </span>
                <span className="text-muted-foreground">
                  lacunas: {q.gaps} ({q.missingMinutes}m)
                </span>
                <span className="text-muted-foreground">planas: {(q.flatShare * 100).toFixed(1)}%</span>
                <span
                  className={
                    fuse[p]?.suspicious
                      ? 'text-rose-600 dark:text-rose-400 font-medium'
                      : 'text-emerald-600 dark:text-emerald-400 font-medium'
                  }
                  title={fuse[p]?.text}
                >
                  {fuse[p]?.suspicious ? 'Fuso suspeito' : 'Fuso OK'}
                </span>
              </div>
            );
          })}
          {lab.messages.length > 0 && (
            <pre className="text-[11px] text-muted-foreground whitespace-pre-wrap pt-2 font-mono">
              {lab.messages.join('\n')}
            </pre>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card data-tip="forex-config-generate" className="rounded-2xl border-border/80 bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-headline flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              2) Super Relatório Forex (190 regras + Holm)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Referência</Label>
                <select
                  className="w-full border border-input rounded-lg h-9 px-2.5 bg-background text-xs"
                  value={refKey}
                  onChange={(e) => setRefKey(e.target.value)}
                >
                  <option value={USD_INDEX}>Índice do USD (cesta sem o alvo)</option>
                  {pairs.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Par alvo</Label>
                <select
                  className="w-full border border-input rounded-lg h-9 px-2.5 bg-background text-xs"
                  value={effectiveTarget}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  {pairs.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex items-center gap-2">
                <Label className="text-xs shrink-0">Duração sonda (min)</Label>
                <Input
                  value={durationMin}
                  onChange={(e) => setDurationMin(e.target.value)}
                  className="h-9 sm:h-8 w-20 text-xs tabular-nums"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full sm:w-auto h-9 sm:h-8"
                disabled={lab.busy || !lab.isConnected || !effectiveTarget}
                onClick={() => lab.runProbes(effectiveTarget, Number(durationMin) || 15)}
              >
                Sondar payout & Multiplier
              </Button>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Checkbox checked={exclRoll} onCheckedChange={(v) => setExclRoll(v === true)} />
              Excluir virada de 17h NY (spread elevado; recomendado)
            </label>

            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                size="sm"
                className="flex-1 h-10 sm:h-9"
                disabled={lab.busy || !effectiveTarget}
                onClick={() => lab.generateReport(refKey, effectiveTarget, exclRoll)}
              >
                {lab.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Gerar Super Relatório Forex'}
              </Button>
              {onPromoteEdge && effectiveTarget && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-10 sm:h-9"
                  onClick={handlePromoteForexPair}
                >
                  <Zap className="h-3.5 w-3.5 mr-1.5" />
                  Enviar ao Desk
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              Rodadas de hipóteses nesta sessão: {lab.rounds}
            </p>
            <ReportBox text={lab.reportText} file={`super-relatorio-forex-${effectiveTarget}.txt`} />
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-headline">3) Confirmação Pré-Registrada & Varredura de Payout</CardTitle>
            <CardDescription className="text-xs">
              Audita regra fixa C_SPREAD_z2_LIVRE_h60 (AUDUSD) e mapeia payouts reais CALL/PUT por duração.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Button
                size="sm"
                variant="secondary"
                className="w-full h-9"
                disabled={lab.busy || pairs.length < 4}
                onClick={() => lab.runPreregistered()}
              >
                Rodar confirmação pré-registrada (exige ≥ 4 pares)
              </Button>
              <ReportBox text={lab.confirmText} file="confirmacao-preregistrada.txt" h="h-40" />
            </div>

            <div className="border-t border-border/60 pt-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Pares para varredura</Label>
                  <Input
                    value={sweepPairs}
                    onChange={(e) => setSweepPairs(e.target.value)}
                    className="h-9 sm:h-8 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Durações (min)</Label>
                  <Input
                    value={sweepDurs}
                    onChange={(e) => setSweepDurs(e.target.value)}
                    className="h-9 sm:h-8 text-xs font-mono"
                  />
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full h-9"
                disabled={lab.busy || !lab.isConnected}
                onClick={() =>
                  lab.runSweep(
                    sweepPairs
                      .split(/[,\s]+/)
                      .map((x) => x.trim().toUpperCase().replace(/^FRX/, ''))
                      .filter(Boolean),
                    sweepDurs
                      .split(/[,\s]+/)
                      .map(Number)
                      .filter((n) => n > 0)
                  )
                }
              >
                {lab.isConnected ? 'Varrer payouts reais (proposal)' : 'Conecte-se à Deriv'}
              </Button>
              <ReportBox text={lab.sweepText} file="varredura-payout.txt" h="h-44" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-headline">4) Simulador de Banca Forex (Monte Carlo)</CardTitle>
            <CardDescription className="text-xs">
              Avalia risco de ruína e drawdown com taxa de acerto confirmada e payout real.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <Label className="text-xs">Acerto p (%)</Label>
                <Input value={bkP} onChange={(e) => setBkP(e.target.value)} className="h-9 sm:h-8 text-xs tabular-nums" />
              </div>
              <div>
                <Label className="text-xs">Payout (%)</Label>
                <Input value={bkPay} onChange={(e) => setBkPay(e.target.value)} className="h-9 sm:h-8 text-xs tabular-nums" />
              </div>
              <div>
                <Label className="text-xs">Banca ($)</Label>
                <Input value={bkBank} onChange={(e) => setBkBank(e.target.value)} className="h-9 sm:h-8 text-xs tabular-nums" />
              </div>
              <div>
                <Label className="text-xs">Stake ($)</Label>
                <Input value={bkStake} onChange={(e) => setBkStake(e.target.value)} className="h-9 sm:h-8 text-xs tabular-nums" />
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="w-full h-9"
              onClick={() =>
                lab.runBankroll({
                  p: num(bkP, 50) / 100,
                  payoutPct: num(bkPay, 89),
                  bankroll: num(bkBank, 100),
                  baseStake: num(bkStake, 1),
                })
              }
            >
              Simular banca
            </Button>
            <ReportBox text={lab.bankrollText} file="simulador-banca.txt" h="h-44" />
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-headline">5) Coletor de Assimetria de Payout (PREREG-SKEW-1)</CardTitle>
            <CardDescription className="text-xs">
              Registra payouts CALL/PUT de 15 e 30 min a cada 5 min (somente cotação, sem compra).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1">
                <Label className="text-xs">Pares (1–2 por vez)</Label>
                <Input
                  value={skewPairs}
                  onChange={(e) => setSkewPairs(e.target.value)}
                  className="h-9 sm:h-8 text-xs font-mono"
                />
              </div>
              {!skew.running ? (
                <Button
                  size="sm"
                  className="w-full sm:w-auto h-9 sm:h-8"
                  disabled={!skew.isConnected}
                  onClick={() =>
                    skew.start(
                      skewPairs
                        .split(/[,\s]+/)
                        .map((x) => x.trim().toUpperCase().replace(/^FRX/, ''))
                        .filter(Boolean)
                        .slice(0, 2)
                    )
                  }
                >
                  Iniciar coleta
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="destructive"
                  className="w-full sm:w-auto h-9 sm:h-8"
                  onClick={() => skew.stop()}
                >
                  Parar
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              Amostras: {skew.samples.length} · {skew.running ? 'coletando' : 'parado'} ·{' '}
              {skew.isConnected ? 'conectado' : 'offline'}
            </p>
            {skew.log.length > 0 && (
              <pre className="text-[10px] font-mono bg-muted/40 rounded-lg p-2 whitespace-pre-wrap overflow-x-auto max-h-28">
                {skew.log.join('\n')}
              </pre>
            )}
            <div className="flex flex-wrap gap-2 items-center">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob([skew.csv()], { type: 'text/csv;charset=utf-8' })
                  );
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `skew-payout-${new Date().toISOString().slice(0, 10)}.csv`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                Baixar CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => skew.analyze()}>
                Analisar
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="ghost">
                    Apagar local
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Apagar amostras locais?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Todas as amostras coletadas localmente serão removidas. Exporte o CSV antes se desejar preservar os dados.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction onClick={() => skew.clear()}>Apagar</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
            <ReportBox text={skew.report} file="experimento-skew.txt" h="h-44" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
