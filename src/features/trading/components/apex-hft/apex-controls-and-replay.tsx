// /src/features/trading/components/apex-hft/apex-controls-and-replay.tsx
'use client';

import React, { memo } from 'react';
import { Flame, History, Lock, ShieldCheck } from 'lucide-react';
import { Area, AreaChart, ReferenceLine, ResponsiveContainer } from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  MAX_APEX_WATCHED_ASSETS,
  type ApexExecutionMode,
  type ApexRecalibrationIntervalMin,
  type ApexStudyGranularity,
  type ApexStudyHistoryDepth,
} from '@/features/trading/hooks/use-apex-hft-desk';
import type {
  ApexBacktestResult,
  ApexHftConfig,
  ApexProfile,
  ApexSignalDecision,
} from '@/features/trading/services/apex-hft-engine';
import { cn } from '@/lib/utils';

export interface ApexControlsAndReplayProps {
  mode: ApexExecutionMode;
  onSetMode: (mode: ApexExecutionMode) => void;
  accountType: 'demo' | 'real';
  config: ApexHftConfig;
  onUpdateConfig: <K extends keyof ApexHftConfig>(key: K, value: ApexHftConfig[K]) => void;
  maxConcurrentPositions: number;
  onSetMaxConcurrentPositions: (count: number) => void;
  correlationGuardEnabled: boolean;
  onSetCorrelationGuardEnabled: (enabled: boolean) => void;
  portfolioAllocationEnabled: boolean;
  onSetPortfolioAllocationEnabled: (enabled: boolean) => void;
  sessionFilterEnabled: boolean;
  onSetSessionFilterEnabled: (enabled: boolean) => void;
  rolloverGuardEnabled: boolean;
  onSetRolloverGuardEnabled: (enabled: boolean) => void;
  autoDisarmNegativeOos: boolean;
  onSetAutoDisarmNegativeOos: (enabled: boolean) => void;
  autoRecalibrationIntervalMin: ApexRecalibrationIntervalMin;
  onSetAutoRecalibrationIntervalMin: (min: ApexRecalibrationIntervalMin) => void;
  autoRecalibrateOnDrift: boolean;
  onSetAutoRecalibrateOnDrift: (enabled: boolean) => void;
  autoCalibrateOnAssetSelect: boolean;
  onSetAutoCalibrateOnAssetSelect: (enabled: boolean) => void;
  empiricalSlippageFeedbackEnabled: boolean;
  onSetEmpiricalSlippageFeedbackEnabled: (enabled: boolean) => void;
  nextAutoRecalibrationAt: string | null;
  decision: ApexSignalDecision;
  focusedSymbol: string;
  selectedSymbolsCount: number;
  studyGranularity: ApexStudyGranularity;
  onSetStudyGranularity: (granularity: ApexStudyGranularity) => void;
  studyHistoryDepth: ApexStudyHistoryDepth;
  onSetStudyHistoryDepth: (depth: ApexStudyHistoryDepth) => void;
  isConnected: boolean;
  isBacktesting: boolean;
  backtestProgressLabel: string | null;
  backtestError: string | null;
  backtestResult: ApexBacktestResult | null;
  rankedBacktests: ApexBacktestResult[];
  isStudying: boolean;
  studyProgressLabel: string | null;
  onRunInstantBacktest: (symbol: string) => void;
  onRunAllBacktests: () => void;
  onRunAllAdaptiveStudies: () => void;
  onFocusSymbol: (symbol: string) => void;
}

function formatSignedUsd(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

function formatPct(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

export const ApexControlsAndReplay = memo(function ApexControlsAndReplay({
  mode,
  onSetMode,
  accountType,
  config,
  onUpdateConfig,
  maxConcurrentPositions,
  onSetMaxConcurrentPositions,
  correlationGuardEnabled,
  onSetCorrelationGuardEnabled,
  portfolioAllocationEnabled,
  onSetPortfolioAllocationEnabled,
  sessionFilterEnabled,
  onSetSessionFilterEnabled,
  rolloverGuardEnabled,
  onSetRolloverGuardEnabled,
  autoDisarmNegativeOos,
  onSetAutoDisarmNegativeOos,
  autoRecalibrationIntervalMin,
  onSetAutoRecalibrationIntervalMin,
  autoRecalibrateOnDrift,
  onSetAutoRecalibrateOnDrift,
  autoCalibrateOnAssetSelect,
  onSetAutoCalibrateOnAssetSelect,
  empiricalSlippageFeedbackEnabled,
  onSetEmpiricalSlippageFeedbackEnabled,
  nextAutoRecalibrationAt,
  decision,
  focusedSymbol,
  selectedSymbolsCount,
  studyGranularity,
  onSetStudyGranularity,
  studyHistoryDepth,
  onSetStudyHistoryDepth,
  isConnected,
  isBacktesting,
  backtestProgressLabel,
  backtestError,
  backtestResult,
  rankedBacktests,
  isStudying,
  studyProgressLabel,
  onRunInstantBacktest,
  onRunAllBacktests,
  onRunAllAdaptiveStudies,
  onFocusSymbol,
}: ApexControlsAndReplayProps) {
  return (
    <div className="lg:col-span-4 space-y-5 min-w-0">
      {/* Painel de Controle & Risco Assimétrico */}
      <section
        data-tip="apex-hft-controls"
        className="bg-card border border-border rounded-xl overflow-hidden"
      >
        <div className="p-4 sm:px-5 sm:py-4 border-b border-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold font-headline tracking-tight text-foreground truncate">
                Mesa de Risco &amp; Execução
              </h2>
              <p className="text-[11px] font-mono tabular-nums text-muted-foreground">
                Cap ≤ 5%/trade · 25% total
              </p>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* Modo de Operação */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Modo de Operação</Label>
            <ToggleGroup
              type="single"
              value={mode}
              onValueChange={(v) => {
                if (v === 'SHADOW' || v === 'DEMO_LIVE') onSetMode(v as ApexExecutionMode);
              }}
              className="grid grid-cols-2 gap-1 border border-border rounded-lg p-1"
            >
              <ToggleGroupItem value="SHADOW" className="text-xs h-8">
                Shadow Paper
              </ToggleGroupItem>
              <ToggleGroupItem
                value="DEMO_LIVE"
                disabled={accountType !== 'demo'}
                className="text-xs h-8"
              >
                {accountType !== 'demo' && <Lock className="h-3 w-3 mr-1" />}
                Demo Live
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="text-[11px] text-muted-foreground leading-snug">
              {accountType !== 'demo'
                ? 'Conta Real ativa: execução automática bloqueada por segurança. Alterne para Demo ou opere em Shadow.'
                : mode === 'SHADOW'
                  ? 'Simulação simultânea sobre ticks ao vivo da Deriv com haircut de latência.'
                  : 'Envia contratos CALL/PUT reais simultaneamente na Conta Demo com Espelho Shadow paralelo.'}
            </p>
          </div>

          {/* Perfil de Seletividade */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Seletividade de Sinal</Label>
            <ToggleGroup
              type="single"
              value={config.profile}
              onValueChange={(v) => {
                if (v === 'balanced' || v === 'aggressive') {
                  onUpdateConfig('profile', v as ApexProfile);
                }
              }}
              className="grid grid-cols-2 gap-1 border border-border rounded-lg p-1"
            >
              <ToggleGroupItem value="balanced" className="text-xs h-8">
                Equilibrado
              </ToggleGroupItem>
              <ToggleGroupItem value="aggressive" className="text-xs h-8">
                <Flame className="h-3.5 w-3.5 mr-1 text-primary" />
                Arrojado HFT
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          {/* Parâmetros Numéricos */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="apex-stake" className="text-xs text-muted-foreground">
                Stake Base ($)
              </Label>
              <Input
                id="apex-stake"
                type="number"
                min={0.35}
                step={0.5}
                value={config.baseStake}
                onChange={(e) => onUpdateConfig('baseStake', Math.max(0.35, Number(e.target.value) || 0.35))}
                className="h-8 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="apex-concurrent" className="text-xs text-muted-foreground">
                Máx. Simultâneas
              </Label>
              <Input
                id="apex-concurrent"
                type="number"
                min={1}
                max={MAX_APEX_WATCHED_ASSETS}
                step={1}
                value={maxConcurrentPositions}
                onChange={(e) => onSetMaxConcurrentPositions(Number(e.target.value))}
                className="h-8 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="apex-ticks" className="text-xs text-muted-foreground">
                Expiração (ticks)
              </Label>
              <Input
                id="apex-ticks"
                type="number"
                min={2}
                max={10}
                step={1}
                value={config.durationTicks}
                onChange={(e) =>
                  onUpdateConfig('durationTicks', Math.max(2, Math.min(10, Math.round(Number(e.target.value) || 5))))
                }
                className="h-8 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="apex-stoploss" className="text-xs text-muted-foreground">
                Stop-Loss Diário ($)
              </Label>
              <Input
                id="apex-stoploss"
                type="number"
                min={1}
                step={1}
                value={config.dailyLossLimit}
                onChange={(e) => onUpdateConfig('dailyLossLimit', Math.max(1, Number(e.target.value) || 15))}
                className="h-8 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="apex-target" className="text-xs text-muted-foreground">
                Meta Diária ($)
              </Label>
              <Input
                id="apex-target"
                type="number"
                min={1}
                step={1}
                value={config.dailyProfitTarget}
                onChange={(e) => onUpdateConfig('dailyProfitTarget', Math.max(1, Number(e.target.value) || 25))}
                className="h-8 text-xs font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="apex-payout" className="text-xs text-muted-foreground">
                Payout / Latência (%)
              </Label>
              <div className="grid grid-cols-2 gap-1.5">
                <Input
                  id="apex-payout"
                  type="number"
                  min={50}
                  max={98}
                  step={1}
                  value={config.payoutPct}
                  onChange={(e) =>
                    onUpdateConfig('payoutPct', Math.max(50, Math.min(98, Number(e.target.value) || 92)))
                  }
                  className="h-8 text-xs font-mono tabular-nums"
                  aria-label="Payout de referência em %"
                />
                <Input
                  id="apex-drag"
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={config.latencyDragPct}
                  onChange={(e) =>
                    onUpdateConfig('latencyDragPct', Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                  }
                  className="h-8 text-xs font-mono tabular-nums"
                  aria-label="Drag de latência em %"
                />
              </div>
            </div>
          </div>

          {/* Chaves de Gestão Assimétrica */}
          <div className="space-y-3 pt-2 border-t border-border">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-am" className="text-xs font-medium text-foreground">
                  Anti-Martingale Convexo
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Escala até 1.6x apenas em ganhos seguidos; corta para 0.75x em perdas.
                </p>
              </div>
              <Switch
                id="apex-am"
                checked={config.allowAntiMartingale}
                onCheckedChange={(checked) => onUpdateConfig('allowAntiMartingale', checked)}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-hwm" className="text-xs font-medium text-foreground">
                  Trava High-Water-Mark (HWM)
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Protege 50% do lucro máximo assim que atingir 40% da meta diária.
                </p>
              </div>
              <Switch
                id="apex-hwm"
                checked={config.hwmLockEnabled}
                onCheckedChange={(checked) => onUpdateConfig('hwmLockEnabled', checked)}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-corr" className="text-xs font-medium text-foreground">
                  Trava de Correlação Cruzada
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Evita empilhar entradas na mesma direção em ativos correlacionados (≥ 72%).
                </p>
              </div>
              <Switch
                id="apex-corr"
                checked={correlationGuardEnabled}
                onCheckedChange={onSetCorrelationGuardEnabled}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-port-alloc" className="text-xs font-medium text-foreground">
                  Auto-Alocação OOS (0.50x–1.25x)
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Pondera o stake conforme Profit Factor OOS e reduz para 0.50x em ativos com Drift.
                </p>
              </div>
              <Switch
                id="apex-port-alloc"
                checked={portfolioAllocationEnabled}
                onCheckedChange={onSetPortfolioAllocationEnabled}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-utc-filter" className="text-xs font-medium text-foreground">
                  Filtro de Sessão UTC (Cripto/Forex)
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Bloqueia janelas horárias UTC ruins em Cripto/Forex (sintéticos 1HZ seguem 24/7).
                </p>
              </div>
              <Switch
                id="apex-utc-filter"
                checked={sessionFilterEnabled}
                onCheckedChange={onSetSessionFilterEnabled}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-rollover-guard" className="text-xs font-medium text-foreground">
                  Escudo Rollover NY (17h ET)
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Bloqueia Forex/Ouro na janela de spread estourado da virada bancária (DST automático).
                </p>
              </div>
              <Switch
                id="apex-rollover-guard"
                checked={rolloverGuardEnabled}
                onCheckedChange={onSetRolloverGuardEnabled}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="apex-auto-disarm-oos" className="text-xs font-medium text-foreground">
                  Auto-Desarme OOS Negativo (Cirúrgico)
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Desarma automaticamente qualquer ativo sem vantagem positiva fora da amostra.
                </p>
              </div>
              <Switch
                id="apex-auto-disarm-oos"
                checked={autoDisarmNegativeOos}
                onCheckedChange={onSetAutoDisarmNegativeOos}
              />
            </div>

            {/* Recalibração Automática (Rolling Walk-Forward) */}
            <div className="space-y-2 pt-2 border-t border-border">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium text-foreground">
                  Rolling Walk-Forward (Auto)
                </Label>
                {nextAutoRecalibrationAt && autoRecalibrationIntervalMin > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-muted-foreground">
                    Próx.:{' '}
                    {new Date(nextAutoRecalibrationAt).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                )}
              </div>
              <ToggleGroup
                type="single"
                value={String(autoRecalibrationIntervalMin)}
                onValueChange={(v) => {
                  const n = Number(v);
                  if (n === 0 || n === 30 || n === 45 || n === 60) {
                    onSetAutoRecalibrationIntervalMin(n as ApexRecalibrationIntervalMin);
                  }
                }}
                className="grid grid-cols-4 gap-1 border border-border rounded-lg p-1"
              >
                <ToggleGroupItem value="0" className="text-[11px] h-7">
                  Off
                </ToggleGroupItem>
                <ToggleGroupItem value="30" className="text-[11px] h-7 font-mono">
                  30m
                </ToggleGroupItem>
                <ToggleGroupItem value="45" className="text-[11px] h-7 font-mono">
                  45m
                </ToggleGroupItem>
                <ToggleGroupItem value="60" className="text-[11px] h-7 font-mono">
                  60m
                </ToggleGroupItem>
              </ToggleGroup>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="apex-drift-recal" className="text-[11px] text-muted-foreground cursor-pointer">
                  Recalibrar automaticamente se um ativo entrar em Drift
                </Label>
                <Switch
                  id="apex-drift-recal"
                  checked={autoRecalibrateOnDrift}
                  onCheckedChange={onSetAutoRecalibrateOnDrift}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="apex-auto-cal-select" className="text-[11px] text-muted-foreground cursor-pointer">
                  Autocalibrar ao escolher novos ativos (regras + 70/30)
                </Label>
                <Switch
                  id="apex-auto-cal-select"
                  checked={autoCalibrateOnAssetSelect}
                  onCheckedChange={onSetAutoCalibrateOnAssetSelect}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="apex-empirical-drag" className="text-[11px] text-muted-foreground cursor-pointer">
                  Retroalimentação de slippage/latência real no Gate 5
                </Label>
                <Switch
                  id="apex-empirical-drag"
                  checked={empiricalSlippageFeedbackEnabled}
                  onCheckedChange={onSetEmpiricalSlippageFeedbackEnabled}
                />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-border flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="text-muted-foreground">Próximo stake validado:</span>
            <span className="font-semibold text-foreground">
              ${decision.recommendedStake.toFixed(2)} ({decision.stakeMultiplier.toFixed(2)}x)
            </span>
          </div>
        </div>
      </section>

      {/* Replay Histórico Multi-Ativo sobre Ticks ou Velas Reais da Deriv */}
      <section
        data-tip="apex-hft-backtest"
        className="bg-card border border-border rounded-xl overflow-hidden"
      >
        <div className="p-4 sm:px-5 sm:py-4 border-b border-border flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <History className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold font-headline tracking-tight text-foreground truncate">
                Replay Histórico
              </h2>
              <p className="text-[11px] text-muted-foreground truncate font-mono tabular-nums">
                {studyGranularity === 'ticks'
                  ? `Replay 6k · Estudo ${studyHistoryDepth === 'deep' ? '18k t / 20k 1m' : '8k t / 6k 1m'}`
                  : `Replay 1.8k · Estudo ${studyHistoryDepth === 'deep' ? '20k' : '6k'} velas 1m`}
              </p>
            </div>
          </div>
          <ToggleGroup
            type="single"
            value={studyGranularity}
            onValueChange={(v) => {
              if (v === 'ticks' || v === '1m') onSetStudyGranularity(v);
            }}
            size="sm"
            className="border border-border/60 rounded-lg p-0.5 bg-muted/60 shrink-0"
          >
            <ToggleGroupItem value="ticks" className="h-7 px-2.5 text-[11px]">
              Ticks
            </ToggleGroupItem>
            <ToggleGroupItem value="1m" className="h-7 px-2.5 text-[11px]">
              1m
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">Profundidade do Estudo</span>
            <ToggleGroup
              type="single"
              value={studyHistoryDepth}
              onValueChange={(v) => {
                if (v === 'standard' || v === 'deep') onSetStudyHistoryDepth(v);
              }}
              size="sm"
              className="border border-border/60 rounded-lg p-0.5 bg-muted/60 shrink-0"
            >
              <ToggleGroupItem value="standard" className="h-6 px-2 text-[11px] font-mono">
                {studyGranularity === 'ticks' ? '8k / 6k' : '6k 1m'}
              </ToggleGroupItem>
              <ToggleGroupItem value="deep" className="h-6 px-2 text-[11px] font-mono">
                {studyGranularity === 'ticks' ? '18k / 20k' : '20k 1m'}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="space-y-2">
            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={onRunAllAdaptiveStudies}
              disabled={isStudying || !isConnected || selectedSymbolsCount === 0}
              className="h-9 w-full text-xs font-medium whitespace-nowrap"
            >
              {isStudying
                ? studyProgressLabel || 'Estudando...'
                : `Estudar Todos ${studyHistoryDepth === 'deep' ? (studyGranularity === '1m' ? '20k 1m' : '20k/18k') : (studyGranularity === '1m' ? '6k 1m' : '8k/6k')} (${selectedSymbolsCount})`}
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onRunAllBacktests}
                disabled={isBacktesting || !isConnected || selectedSymbolsCount === 0}
                className="h-8 text-xs whitespace-nowrap truncate"
              >
                {isBacktesting ? backtestProgressLabel || 'Testando...' : `Replay Todos (${selectedSymbolsCount})`}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onRunInstantBacktest(focusedSymbol)}
                disabled={isBacktesting || !isConnected}
                className="h-8 text-xs whitespace-nowrap truncate"
              >
                {isBacktesting && backtestProgressLabel?.startsWith(focusedSymbol)
                  ? backtestProgressLabel
                  : `Só ${focusedSymbol}`}
              </Button>
            </div>
          </div>
          {backtestError && (
            <p role="alert" className="text-xs text-destructive">
              {backtestError}
            </p>
          )}

          {rankedBacktests.length > 1 && (
            <div className="divide-y divide-border border border-border rounded-lg text-xs">
              {rankedBacktests.map((res) => (
                <button
                  key={res.symbol}
                  type="button"
                  onClick={() => onFocusSymbol(res.symbol)}
                  className={cn(
                    'w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-accent/50 transition-colors',
                    res.symbol === focusedSymbol && 'bg-primary/[0.04]'
                  )}
                >
                  <span className="font-mono font-semibold text-foreground">{res.symbol}</span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {res.totalTrades}t · {formatPct(res.winRate, 0)} ·{' '}
                    <span
                      className={
                        res.netPnL >= 0
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-destructive font-semibold'
                      }
                    >
                      {formatSignedUsd(res.netPnL)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {!backtestResult ? (
            <p className="text-xs text-muted-foreground leading-relaxed">
              Valide o ativo em foco (<strong className="text-foreground">{focusedSymbol}</strong>) ou rode em lote sobre os <strong className="text-foreground">{selectedSymbolsCount} ativos</strong> do radar para descobrir quais têm edge líquido antes de operar ao vivo.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  {backtestResult.symbol} · {backtestResult.barsAnalyzed}{' '}
                  {backtestResult.granularity === 'ticks' ? 'ticks reais' : 'velas 1m'}
                </span>
                <span
                  className={cn(
                    'font-mono font-semibold',
                    backtestResult.verdict === 'EDGE_DETECTADO'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : backtestResult.verdict === 'AMOSTRA_INSUFICIENTE'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-destructive'
                  )}
                >
                  {backtestResult.verdict === 'EDGE_DETECTADO'
                    ? 'Edge Líquido'
                    : backtestResult.verdict === 'AMOSTRA_INSUFICIENTE'
                      ? 'Amostra Curta'
                      : 'Sem Edge Líquido'}
                </span>
              </div>

              <p className="text-xs text-muted-foreground leading-snug">
                {backtestResult.verdictSummary}
              </p>

              <div className="grid grid-cols-2 gap-px bg-border rounded-lg overflow-hidden border border-border text-xs">
                <div className="bg-card p-2.5">
                  <p className="text-[11px] text-muted-foreground">Trades · Acerto</p>
                  <p className="font-mono tabular-nums font-semibold text-foreground mt-0.5">
                    {backtestResult.totalTrades} · {formatPct(backtestResult.winRate)}
                  </p>
                </div>
                <div className="bg-card p-2.5">
                  <p className="text-[11px] text-muted-foreground">Wilson 95% vs BE</p>
                  <p className="font-mono tabular-nums font-semibold text-foreground mt-0.5">
                    {formatPct(backtestResult.wilsonLower95)} / {formatPct(backtestResult.breakevenWinRate)}
                  </p>
                </div>
                <div className="bg-card p-2.5">
                  <p className="text-[11px] text-muted-foreground">P&amp;L Líquido · PF</p>
                  <p
                    className={cn(
                      'font-mono tabular-nums font-semibold mt-0.5',
                      backtestResult.netPnL >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-destructive'
                    )}
                  >
                    {formatSignedUsd(backtestResult.netPnL)} · {backtestResult.profitFactor.toFixed(2)}
                  </p>
                </div>
                <div className="bg-card p-2.5">
                  <p className="text-[11px] text-muted-foreground">Drawdown Máx.</p>
                  <p className="font-mono tabular-nums font-semibold text-foreground mt-0.5">
                    -${backtestResult.maxDrawdown.toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="divide-y divide-border border border-border rounded-lg text-xs">
                {backtestResult.byRegime.map((rb) => (
                  <div key={rb.regime} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-muted-foreground truncate">{rb.label}</span>
                    <span className="font-mono tabular-nums text-foreground shrink-0">
                      {rb.trades}t · {formatPct(rb.winRate, 0)} ·{' '}
                      <span
                        className={
                          rb.pnl >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-destructive'
                        }
                      >
                        {formatSignedUsd(rb.pnl)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>

              {backtestResult.equityCurve.length > 2 && (
                <div className="h-[110px] w-full pt-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={backtestResult.equityCurve} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                      <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                      <Area
                        type="monotone"
                        dataKey="equity"
                        stroke={backtestResult.netPnL >= 0 ? '#16a34a' : '#dc2626'}
                        fill={backtestResult.netPnL >= 0 ? '#16a34a' : '#dc2626'}
                        fillOpacity={0.12}
                        strokeWidth={1.75}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
});
