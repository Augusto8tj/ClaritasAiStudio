// /src/components/quant-suite/QuantStrikeSuite.tsx
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  FlaskConical,
  Globe,
  Layers,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  TestTube,
  X,
  Zap,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  DerivApiProviderV2,
  useDerivApiV2,
} from '@/features/trading/hooks/use-deriv-api-v2';
import { AssetSelectorV2 } from '@/features/trading/components/deriv-trader/asset-selector-v2';
import { ApiStatusIndicatorV2 } from '@/features/trading/components/deriv-trader/ApiStatusIndicatorV2';
import { MarketChart } from '@/features/trading/components/deriv-trader/market-chart';
import { useHFStrikeZone } from '@/features/trading/hooks/use-hf-strike-zone';
import { HFExecutionLog } from '@/features/trading/components/hf-trader/hf-execution-log';
import type { HFConfig } from '@/features/trading/components/hf-trader/hf-config-panel';
import { HFAutoCalibrator } from '@/features/trading/components/hf-trader/HFAutoCalibrator';
import { BacktestPanel } from '@/features/trading/components/hf-trader/BacktestPanel';
import { StrategySignalMonitor } from '@/features/trading/components/hf-trader/StrategySignalMonitor';
import {
  runAllStrategiesBacktest,
  runMonteCarloSimulation,
  runWalkForwardAnalysis,
} from '@/features/trading/backtest/hf-backtest-engine';
import type { StrategyType } from '@/features/trading/services/hf-strike-logic';
import type {
  CandleData,
  InstitutionalBacktestResult,
  MonteCarloResult,
  Operation,
  WalkForwardResult,
} from '@/lib/types';
import {
  buildExecutionPlan,
  computeMicrostructure,
  DEFAULT_QUANT_RISK_POLICY,
  DEFAULT_SCALP_POLICY,
  evaluateProposalEv,
  evaluateScalpDecision,
  parseBrokerCapabilities,
  type BrokerContractCapabilities,
  type ContractSelectionMode,
  type ExecutionWindowMode,
  type LiveContractMonitorItem,
  type PromotedResearchEdge,
  type QuantRiskPolicy,
  type ScalpPolicy,
} from '@/features/trading/services/quant-strike-orchestrator';
import { BacktestingInterface } from '@/components/backtesting/backtesting-interface';
import { ForexLabWorkspace } from '@/components/quant-suite/ForexLabWorkspace';
import { openAjudaIa } from '@/lib/ajudaIaEvents';

export type QuantStrikeTab = 'desk' | 'backtest' | 'forex' | 'radar';

interface AuditDecisionEntry {
  id: string;
  time: string;
  kind: 'entry' | 'scalp' | 'gate' | 'research';
  summary: string;
  detail: string;
}

interface RadarScanRow {
  symbol: string;
  label: string;
  category: string;
  regime: string;
  supportsTicks: boolean;
  supportsTimed: boolean;
  supportsMultiplier: boolean;
  bestContract: string;
  bestHorizon: string;
  livePayoutPct: number | null;
  rsi14: number;
  kaufmanER: number;
  score: number;
}

const RADAR_WATCHLIST = [
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ50V', label: 'Volatility 50 (1s)', category: 'Sintéticos' },
  { symbol: 'R_100', label: 'Volatility 100', category: 'Sintéticos' },
  { symbol: 'R_75', label: 'Volatility 75', category: 'Sintéticos' },
  { symbol: 'frxEURUSD', label: 'EUR/USD', category: 'Forex' },
  { symbol: 'frxGBPUSD', label: 'GBP/USD', category: 'Forex' },
  { symbol: 'frxUSDJPY', label: 'USD/JPY', category: 'Forex' },
  { symbol: 'frxXAUUSD', label: 'Ouro (XAU/USD)', category: 'Metais' },
  { symbol: 'cryBTCUSD', label: 'BTC/USD', category: 'Cripto' },
  { symbol: 'cryETHUSD', label: 'ETH/USD', category: 'Cripto' },
];

const REGIME_LABELS: Record<string, string> = {
  IMPULSE_TREND: 'Tendência Impulsiva',
  STEADY_TREND: 'Tendência Contínua',
  MEAN_REVERT: 'Reversão à Média',
  COMPRESSION: 'Compressão',
  NOISE: 'Ruído / Neutro',
};

function formatUsd(val: number, signed = false): string {
  const abs = Math.abs(val);
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  if (signed) {
    return `${val >= 0 ? '+' : '-'}${formatted}`;
  }
  return val < 0 ? `-${formatted}` : formatted;
}

function QuantStrikeSuiteInner({ initialTab = 'desk' }: { initialTab?: QuantStrikeTab }) {
  const { toast } = useToast();
  const {
    isConnected,
    isConnecting,
    activeSymbol,
    setActiveSymbol,
    assetGroups,
    isAssetsLoading,
    accountType,
    setAccountType,
    accountBalance,
    chartData,
    botCandleData,
    priceTicks,
    isChartLoading,
    chartError,
    chartType,
    setChartType,
    timePeriod,
    setTimePeriod,
    operationsLog,
    tradeAnnotations,
    durationLimits,
    executeTrade,
    sellContract,
    clearActiveContracts,
    getHistoricalData,
    getContractsFor,
    getProposal,
    getContractSnapshot,
  } = useDerivApiV2();

  const [activeTab, setActiveTab] = useState<QuantStrikeTab>(initialTab);

  // Políticas de Risco & Auto-Scalp
  const [riskPolicy, setRiskPolicy] = useState<QuantRiskPolicy>(DEFAULT_QUANT_RISK_POLICY);
  const [scalpPolicy, setScalpPolicy] = useState<ScalpPolicy>(DEFAULT_SCALP_POLICY);

  // Piloto Automático & Segurança Real
  const [autoPilotEnabled, setAutoPilotEnabled] = useState(false);
  const [realConfirmOpen, setRealConfirmOpen] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [lastOrderAtMs, setLastOrderAtMs] = useState(0);

  // Edge promovido de Backtesting / Forex Lab / Auto-Calibrador
  const [promotedEdge, setPromotedEdge] = useState<PromotedResearchEdge | null>(null);

  // Capacidades reais do ativo via `contracts_for`
  const [capabilities, setCapabilities] = useState<BrokerContractCapabilities | null>(null);
  const [liveQuoteInfo, setLiveQuoteInfo] = useState<{
    payoutPct: number;
    evPct: number;
    valid: boolean;
    reason: string;
    checkedAt: string;
  } | null>(null);

  // Monitor em tempo real de contratos abertos (Auto-Scalp)
  const [liveContracts, setLiveContracts] = useState<Record<number, LiveContractMonitorItem>>({});
  const sellingContractIdsRef = useRef<Set<number>>(new Set());
  const contractMetaRef = useRef<Record<number, { maxHoldSeconds: number; openedAtMs: number }>>({});

  // Trilha de auditoria das decisões automáticas
  const [decisionLog, setDecisionLog] = useState<AuditDecisionEntry[]>([]);
  const pushDecision = useCallback(
    (kind: AuditDecisionEntry['kind'], summary: string, detail: string) => {
      setDecisionLog((prev) =>
        [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            time: new Date().toLocaleTimeString('pt-BR'),
            kind,
            summary,
            detail,
          },
          ...prev,
        ].slice(0, 40)
      );
    },
    []
  );

  // Configuração compatível com o motor HF Strike Zone (mantemos autoExecute: false lá pois a execução agora é centralizada e protegida aqui!)
  const [hfConfig, setHFConfig] = useState<HFConfig>({
    enabled: true,
    minConfidence: 66,
    autoExecute: false,
    maxConcurrentTrades: 1,
    preferredDuration: 30,
    minConsensusSignals: 1,
    martingaleMultiplier: 1.0,
    maxConsecutiveLosses: 3,
    cooldownSeconds: 20,
  });

  // Backtesting rápido do HF Strike
  const [isHfBacktesting, setIsHfBacktesting] = useState(false);
  const [hfBacktestData, setHfBacktestData] = useState<CandleData[]>([]);
  const [hfBacktestResults, setHfBacktestResults] =
    useState<Record<string, InstitutionalBacktestResult> | null>(null);
  const [hfWalkForward, setHfWalkForward] = useState<WalkForwardResult[] | null>(null);
  const [hfMonteCarlo, setHfMonteCarlo] = useState<MonteCarloResult | null>(null);

  // Radar multi-ativos
  const [isScanningRadar, setIsScanningRadar] = useState(false);
  const [radarRows, setRadarRows] = useState<RadarScanRow[]>([]);

  // Desarma piloto automaticamente ao alternar Demo <-> Real
  const prevAccountTypeRef = useRef(accountType);
  useEffect(() => {
    if (prevAccountTypeRef.current !== accountType) {
      prevAccountTypeRef.current = accountType;
      if (autoPilotEnabled) {
        setAutoPilotEnabled(false);
        toast({
          title: 'Piloto pausado por segurança',
          description: `Alternou para conta ${accountType === 'real' ? 'REAL' : 'DEMO'}. Revise os limites antes de reativar.`,
        });
      }
    }
  }, [accountType, autoPilotEnabled, toast]);

  // Busca `contracts_for` real sempre que o ativo muda e estamos conectados
  useEffect(() => {
    if (!activeSymbol || !isConnected) {
      setCapabilities(
        activeSymbol ? parseBrokerCapabilities(activeSymbol, null, durationLimits) : null
      );
      return;
    }
    let cancelled = false;
    getContractsFor(activeSymbol)
      .then((res) => {
        if (cancelled) return;
        setCapabilities(parseBrokerCapabilities(activeSymbol, res, durationLimits));
      })
      .catch(() => {
        if (!cancelled) {
          setCapabilities(parseBrokerCapabilities(activeSymbol, null, durationLimits));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSymbol, isConnected, getContractsFor, durationLimits]);

  // Operações filtradas da suíte
  const suiteOperations = useMemo(
    () =>
      (operationsLog as Operation[]).filter(
        (op) => op.initiator === 'HF_Strike' || op.initiator === 'Piloto' || op.initiator === 'Manual'
      ),
    [operationsLog]
  );

  // Métricas da sessão (hoje)
  const sessionStats = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayOps = suiteOperations.filter((op) => (op.timestamp || '').startsWith(todayPrefix));
    const settled = todayOps.filter((op) => op.status === 'won' || op.status === 'lost');
    const pending = suiteOperations.filter((op) => op.status === 'pending');
    const wins = settled.filter((op) => op.status === 'won').length;
    const netPnl = settled.reduce((acc, op) => acc + (Number(op.result) || 0), 0);

    let consecutiveLosses = 0;
    for (const op of settled) {
      if (op.status === 'lost') consecutiveLosses += 1;
      else break;
    }

    return {
      totalToday: settled.length,
      wins,
      winRate: settled.length > 0 ? (wins / settled.length) * 100 : 0,
      netPnl,
      pendingOps: pending,
      consecutiveLosses,
    };
  }, [suiteOperations]);

  // Motor de sinais HF Strike Zone (em tempo real)
  const {
    activeStrikeZone,
    fullIndicators,
    allSignals,
    strategyCounts,
    strategyParams,
    lastCalibrationTime,
    isCalibrating,
    calibrationProgress,
    triggerAutoCalibration,
    calibrationResults,
    setCalibrationResults,
  } = useHFStrikeZone(
    activeSymbol,
    priceTicks,
    botCandleData,
    timePeriod,
    hfConfig,
    (updates: Partial<HFConfig>) => setHFConfig((prev) => ({ ...prev, ...updates })),
    {
      dailyBalance: riskPolicy.maxDailyLossUsd,
      dailyTarget: riskPolicy.dailyProfitTargetUsd,
      operationsLog: suiteOperations,
      manualStake: riskPolicy.stakeUsd,
    }
  );

  // Microestrutura em tempo real
  const microstructure = useMemo(
    () => computeMicrostructure(priceTicks, botCandleData),
    [priceTicks, botCandleData]
  );

  // Capacidades efetivas
  const effectiveCapabilities = useMemo(
    () =>
      capabilities ??
      parseBrokerCapabilities(activeSymbol || '1HZ100V', null, durationLimits),
    [capabilities, activeSymbol, durationLimits]
  );

  // Plano adaptativo de execução (recalculado ao vivo)
  const executionPlan = useMemo(
    () =>
      buildExecutionPlan({
        symbol: activeSymbol || '1HZ100V',
        signal:
          activeStrikeZone && activeStrikeZone.type !== 'NEUTRAL'
            ? {
                direction: activeStrikeZone.type === 'LONG_ENTRY' ? 'rise' : 'fall',
                confidence: activeStrikeZone.confidence,
                strategyName: activeStrikeZone.triggers?.[0],
                recommendedDurationSec: activeStrikeZone.duration,
              }
            : null,
        micro: microstructure,
        capabilities: effectiveCapabilities,
        risk: riskPolicy,
        scalp: scalpPolicy,
        promotedEdge,
      }),
    [
      activeSymbol,
      activeStrikeZone,
      microstructure,
      effectiveCapabilities,
      riskPolicy,
      scalpPolicy,
      promotedEdge,
    ]
  );

  // Verifica travas de sessão antes de qualquer ordem
  const sessionGate = useMemo(() => {
    if (!isConnected) return { allowed: false, reason: 'Conecte-se à corretora Deriv.' };
    if (!activeSymbol) return { allowed: false, reason: 'Selecione um ativo.' };
    if (sessionStats.netPnl <= -Math.abs(riskPolicy.maxDailyLossUsd)) {
      return {
        allowed: false,
        reason: `Stop-loss diário atingido (${formatUsd(sessionStats.netPnl, true)}).`,
      };
    }
    if (sessionStats.netPnl >= Math.abs(riskPolicy.dailyProfitTargetUsd)) {
      return {
        allowed: false,
        reason: `Meta diária alcançada (${formatUsd(sessionStats.netPnl, true)}). Sessão protegida.`,
      };
    }
    if (sessionStats.consecutiveLosses >= riskPolicy.maxConsecutiveLosses) {
      return {
        allowed: false,
        reason: `Limite de ${riskPolicy.maxConsecutiveLosses} perdas seguidas atingido.`,
      };
    }
    if (sessionStats.pendingOps.length >= riskPolicy.maxConcurrentTrades) {
      return {
        allowed: false,
        reason: `${sessionStats.pendingOps.length}/${riskPolicy.maxConcurrentTrades} contrato(s) aberto(s).`,
      };
    }
    return { allowed: true, reason: 'Liberado para execução.' };
  }, [isConnected, activeSymbol, sessionStats, riskPolicy]);

  // Promover edge de pesquisa (Backtesting / Forex Lab) para o Desk
  const handlePromoteEdge = useCallback(
    (edge: PromotedResearchEdge) => {
      setPromotedEdge(edge);
      if (edge.symbol && edge.symbol !== activeSymbol) {
        setActiveSymbol(edge.symbol);
      }
      setActiveTab('desk');
      pushDecision(
        'research',
        `Edge promovido: ${edge.displayLabel}`,
        `${edge.ruleLabel} · WinRate ${(edge.winRate * 100).toFixed(1)}% · EV ${edge.evPct >= 0 ? '+' : ''}${edge.evPct.toFixed(1)}% · Horizonte ${edge.recommendedMinutes}m.`
      );
      toast({
        title: 'Pesquisa promovida ao Desk!',
        description: `${edge.displayLabel} carregado com horizonte ${edge.recommendedMinutes}m.`,
      });
    },
    [activeSymbol, setActiveSymbol, pushDecision, toast]
  );

  // Função central de execução real (Manual ou Automática) com validação de proposal & EV
  const dispatchOrder = useCallback(
    async (mode: 'manual' | 'auto') => {
      if (isPlacingOrder) return;
      if (!activeSymbol || !isConnected) {
        toast({
          title: 'Sem conexão Deriv',
          description: 'Conecte sua conta Demo ou Real para enviar ordens.',
          variant: 'destructive',
        });
        return;
      }

      if (mode === 'auto' && !sessionGate.allowed) {
        return;
      }

      if (mode === 'auto' && !executionPlan.ready) {
        return;
      }

      const now = Date.now();
      if (mode === 'auto' && now - lastOrderAtMs < riskPolicy.cooldownSeconds * 1000) {
        return;
      }

      const safeStake = Math.max(0.35, Number(riskPolicy.stakeUsd) || 1);
      setIsPlacingOrder(true);

      try {
        // 1. Consulta cotação real ao vivo (`proposal`) para checar payout e EV
        const proposalParams: Record<string, any> = {
          amount: safeStake,
          basis: 'stake',
          contract_type: executionPlan.contractType,
          currency: accountBalance.currency || 'USD',
          underlying_symbol: activeSymbol,
        };
        if (executionPlan.contractType.startsWith('MULT')) {
          proposalParams.multiplier = executionPlan.multiplier || 40;
        } else {
          proposalParams.duration = executionPlan.duration;
          proposalParams.duration_unit = executionPlan.durationUnit;
        }

        const propRes = await getProposal(proposalParams);
        const evCheck = evaluateProposalEv({
          proposalResponse: propRes,
          stake: safeStake,
          estimatedWinProb: executionPlan.estimatedWinProb,
          contractType: executionPlan.contractType,
        });

        setLiveQuoteInfo({
          payoutPct: evCheck.payoutPct,
          evPct: evCheck.evPct,
          valid: evCheck.valid,
          reason: evCheck.reason,
          checkedAt: new Date().toLocaleTimeString('pt-BR'),
        });

        if (!evCheck.valid) {
          pushDecision('gate', `Ordem vetada (${activeSymbol})`, evCheck.reason);
          if (mode === 'manual') {
            toast({
              title: 'Cotação recusada pela Deriv',
              description: evCheck.reason,
              variant: 'destructive',
            });
          }
          return;
        }

        if (mode === 'auto' && evCheck.evPct < riskPolicy.minEvPct) {
          pushDecision(
            'gate',
            `EV abaixo do piso (${evCheck.evPct.toFixed(1)}% < ${riskPolicy.minEvPct}%)`,
            `${executionPlan.contractType} ${executionPlan.horizonLabel} · ${evCheck.reason}`
          );
          return;
        }

        // 2. Dispara ordem real na corretora Deriv (Demo ou Real)
        const extraParams = executionPlan.contractType.startsWith('MULT')
          ? { multiplier: executionPlan.multiplier || 40 }
          : undefined;

        const strategyTag =
          mode === 'auto'
            ? `QuantStrike Auto (${executionPlan.contractType} · ${executionPlan.horizonLabel})`
            : `QuantStrike Manual (${executionPlan.contractType} · ${executionPlan.horizonLabel})`;

        const result = await executeTrade(
          executionPlan.contractType,
          safeStake,
          activeSymbol,
          executionPlan.direction,
          executionPlan.duration,
          executionPlan.durationUnit,
          mode === 'auto' ? 'Piloto' : 'HF_Strike',
          strategyTag,
          extraParams
        );

        if (result.success && result.contractId) {
          setLastOrderAtMs(Date.now());
          contractMetaRef.current[result.contractId] = {
            maxHoldSeconds: executionPlan.maxHoldSeconds,
            openedAtMs: Date.now(),
          };
          pushDecision(
            'entry',
            `${mode === 'auto' ? 'AUTO' : 'MANUAL'} ${executionPlan.contractType} · ${activeSymbol} (${executionPlan.horizonLabel})`,
            `Conta ${accountType.toUpperCase()} · Stake ${formatUsd(safeStake)} · ${evCheck.reason} · ${executionPlan.rationale}`
          );
          toast({
            title: `Ordem enviada (${accountType === 'real' ? 'REAL' : 'DEMO'})`,
            description: `${executionPlan.contractType} em ${activeSymbol} (${executionPlan.horizonLabel}) · Stake ${formatUsd(safeStake)}`,
          });
        } else {
          pushDecision(
            'gate',
            `Falha na execução (${activeSymbol})`,
            result.message || 'Corretora recusou a ordem.'
          );
          toast({
            title: 'Ordem não executada',
            description: result.message || 'A corretora retornou um erro.',
            variant: 'destructive',
          });
        }
      } catch (err: any) {
        const msg = err?.message || 'Erro inesperado ao enviar ordem.';
        pushDecision('gate', 'Erro de execução', msg);
        toast({ title: 'Erro de execução', description: msg, variant: 'destructive' });
      } finally {
        setIsPlacingOrder(false);
      }
    },
    [
      isPlacingOrder,
      activeSymbol,
      isConnected,
      sessionGate,
      executionPlan,
      lastOrderAtMs,
      riskPolicy,
      accountBalance.currency,
      accountType,
      getProposal,
      executeTrade,
      pushDecision,
      toast,
    ]
  );

  // Loop do Piloto Automático (avalia quando há sinal pronto + gate liberado)
  useEffect(() => {
    if (!autoPilotEnabled || !isConnected || isPlacingOrder) return;
    if (!sessionGate.allowed || !executionPlan.ready) return;

    const timer = setTimeout(() => {
      void dispatchOrder('auto');
    }, 900);
    return () => clearTimeout(timer);
  }, [
    autoPilotEnabled,
    isConnected,
    isPlacingOrder,
    sessionGate.allowed,
    executionPlan.ready,
    executionPlan.direction,
    executionPlan.confidence,
    dispatchOrder,
  ]);

  // Motor de Auto-Scalp em tempo real (polling 1.8s via `getContractSnapshot`)
  const handleManualScalpSell = useCallback(
    async (contractId: number, reasonLabel = 'Scalp manual acionado pelo usuário') => {
      if (sellingContractIdsRef.current.has(contractId)) return;
      sellingContractIdsRef.current.add(contractId);
      setLiveContracts((prev) =>
        prev[contractId] ? { ...prev, [contractId]: { ...prev[contractId], selling: true } } : prev
      );
      try {
        const res = await sellContract(contractId);
        if (res.success) {
          pushDecision('scalp', `Saída Scalp #${contractId}`, `${reasonLabel} · ${res.message}`);
          toast({
            title: 'Saída antecipada (Scalp)',
            description: res.message,
          });
        } else {
          toast({
            title: 'Não foi possível vender no scalp',
            description: res.message,
            variant: 'destructive',
          });
        }
      } finally {
        sellingContractIdsRef.current.delete(contractId);
        setLiveContracts((prev) =>
          prev[contractId] ? { ...prev, [contractId]: { ...prev[contractId], selling: false } } : prev
        );
      }
    },
    [sellContract, pushDecision, toast]
  );

  useEffect(() => {
    if (!isConnected) return;
    const openOps = sessionStats.pendingOps;
    if (openOps.length === 0) {
      setLiveContracts({});
      return;
    }

    let cancelled = false;
    const pollContracts = async () => {
      for (const op of openOps) {
        if (cancelled) return;
        const snap = await getContractSnapshot(op.id);
        if (!snap || cancelled) continue;

        const stake = snap.buyPrice && snap.buyPrice > 0 ? snap.buyPrice : op.stake || 1;
        const profit = snap.profit ?? 0;
        const profitPct = stake > 0 ? (profit / stake) * 100 : 0;
        const meta = contractMetaRef.current[op.id];
        const openedAtMs = meta?.openedAtMs ?? (Date.parse(op.timestamp) || Date.now());
        const maxHoldSeconds = meta?.maxHoldSeconds ?? scalpPolicy.maxMultiplierHoldSec;

        let nextItem: LiveContractMonitorItem | null = null;
        setLiveContracts((prev) => {
          const existing = prev[op.id];
          const peakProfitPct = Math.max(existing?.peakProfitPct ?? profitPct, profitPct);
          nextItem = {
            contractId: op.id,
            symbol: op.asset,
            contractType: snap.contractType || op.contractType || 'CALL',
            direction: op.direction,
            stake,
            openedAtMs,
            expirationTimeMs: snap.dateExpiry ? snap.dateExpiry * 1000 : op.expirationTime,
            maxHoldSeconds,
            isValidToSell: Boolean(snap.isValidToSell),
            bidPrice: snap.bidPrice ?? null,
            profit: snap.profit,
            profitPct,
            peakProfitPct,
            status: snap.status,
            lastCheckedAt: Date.now(),
            selling: existing?.selling,
          };
          return { ...prev, [op.id]: nextItem };
        });

        if (nextItem && snap.status === 'open') {
          const decision = evaluateScalpDecision(nextItem, scalpPolicy, Date.now());
          setLiveContracts((prev) =>
            prev[op.id]
              ? { ...prev, [op.id]: { ...prev[op.id], scalpReason: decision.message } }
              : prev
          );
          if (decision.action === 'SELL' && !sellingContractIdsRef.current.has(op.id)) {
            void handleManualScalpSell(op.id, decision.message);
          }
        }
      }
    };

    void pollContracts();
    const intervalId = setInterval(() => {
      void pollContracts();
    }, 1800);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [isConnected, sessionStats.pendingOps, getContractSnapshot, scalpPolicy, handleManualScalpSell]);

  // Toggle Piloto Automático com confirmação obrigatória em Conta Real
  const handleToggleAutoPilot = (checked: boolean) => {
    if (!checked) {
      setAutoPilotEnabled(false);
      return;
    }
    if (!isConnected) {
      toast({
        title: 'Conecte-se primeiro',
        description: 'A conexão WebSocket com a Deriv precisa estar ativa.',
        variant: 'destructive',
      });
      return;
    }
    if (accountType === 'real') {
      setRealConfirmOpen(true);
      return;
    }
    setAutoPilotEnabled(true);
    pushDecision(
      'research',
      'Piloto Automático armado (DEMO)',
      `Janela ${riskPolicy.windowMode} · Contrato ${riskPolicy.contractMode} · Auto-Scalp ${scalpPolicy.enabled ? `ON (+${scalpPolicy.takeProfitPct}%)` : 'OFF'}.`
    );
  };

  // Backtesting rápido integrado (motor HF)
  const handleRunHfBacktest = useCallback(async () => {
    if (!activeSymbol) {
      toast({ title: 'Selecione um ativo', variant: 'destructive' });
      return;
    }
    setIsHfBacktesting(true);
    setHfBacktestResults(null);
    setHfWalkForward(null);
    setHfMonteCarlo(null);
    try {
      const historicalData = (await getHistoricalData(activeSymbol, 'candles', 1200, '1m')) as CandleData[];
      setHfBacktestData(historicalData);
      if (historicalData.length < 100) {
        throw new Error('Dados históricos insuficientes para o backtest rápido.');
      }
      const results = runAllStrategiesBacktest(historicalData, hfConfig, activeSymbol, strategyParams);
      setHfBacktestResults(results);
      toast({ title: 'Backtest HF concluído!', description: `${historicalData.length} velas analisadas.` });
    } catch (e: any) {
      toast({ title: 'Erro no Backtest HF', description: e.message, variant: 'destructive' });
    } finally {
      setIsHfBacktesting(false);
    }
  }, [activeSymbol, getHistoricalData, hfConfig, strategyParams, toast]);

  const handleRunHfWalkForward = useCallback(async () => {
    if (!activeSymbol || hfBacktestData.length < 600) {
      toast({ title: 'Execute o Backtest Rápido primeiro', variant: 'destructive' });
      return;
    }
    setIsHfBacktesting(true);
    try {
      const results = runWalkForwardAnalysis(
        hfBacktestData,
        hfConfig,
        'STD_TREND_FOLLOW',
        activeSymbol,
        strategyParams
      );
      setHfWalkForward(results);
      toast({ title: 'Walk-Forward concluído!' });
    } catch (e: any) {
      toast({ title: 'Erro no Walk-Forward', description: e.message, variant: 'destructive' });
    } finally {
      setIsHfBacktesting(false);
    }
  }, [activeSymbol, hfBacktestData, hfConfig, strategyParams, toast]);

  const handleRunHfMonteCarlo = useCallback(async () => {
    if (!hfBacktestResults || hfBacktestData.length === 0) {
      toast({ title: 'Execute o Backtest Rápido primeiro', variant: 'destructive' });
      return;
    }
    const sorted = Object.entries(hfBacktestResults)
      .filter(([k]) => k !== '_optimalDurations')
      .sort(([, a], [, b]) => (b.metrics?.sharpeRatio || 0) - (a.metrics?.sharpeRatio || 0));
    const bestKey = sorted[0]?.[0];
    if (!bestKey) return;
    setIsHfBacktesting(true);
    try {
      const mc = runMonteCarloSimulation(
        hfBacktestResults[bestKey as StrategyType],
        hfBacktestData,
        1000
      );
      setHfMonteCarlo(mc);
      toast({ title: 'Monte Carlo concluído!' });
    } catch (e: any) {
      toast({ title: 'Erro no Monte Carlo', description: e.message, variant: 'destructive' });
    } finally {
      setIsHfBacktesting(false);
    }
  }, [hfBacktestResults, hfBacktestData, toast]);

  // Scanner real multi-ativos (Tab 4: Radar & Fusão)
  const handleRunOpportunityScan = useCallback(async () => {
    if (!isConnected) {
      toast({
        title: 'Conecte-se à Deriv',
        description: 'A varredura consulta contratos, velas e payouts reais ao vivo.',
        variant: 'destructive',
      });
      return;
    }
    setIsScanningRadar(true);
    const rows: RadarScanRow[] = [];
    try {
      for (const item of RADAR_WATCHLIST) {
        try {
          const [cfRes, candlesRaw] = await Promise.all([
            getContractsFor(item.symbol),
            getHistoricalData(item.symbol, 'candles', 60, '1m'),
          ]);
          const caps = parseBrokerCapabilities(item.symbol, cfRes, null);
          const candles = (candlesRaw as CandleData[]) || [];
          const micro = computeMicrostructure([], candles);
          const plan = buildExecutionPlan({
            symbol: item.symbol,
            signal: {
              direction: micro.candleSlopeBps >= 0 ? 'rise' : 'fall',
              confidence: Math.min(82, Math.round(58 + micro.kaufmanER * 35)),
            },
            micro,
            capabilities: caps,
            risk: riskPolicy,
            scalp: scalpPolicy,
          });

          let livePayoutPct: number | null = null;
          if (caps.supportsRiseFall || caps.supportsMultiplier) {
            const pParams: Record<string, any> = {
              amount: Math.max(1, riskPolicy.stakeUsd),
              basis: 'stake',
              contract_type: plan.contractType,
              currency: accountBalance.currency || 'USD',
              underlying_symbol: item.symbol,
            };
            if (plan.contractType.startsWith('MULT')) {
              pParams.multiplier = plan.multiplier || 40;
            } else {
              pParams.duration = plan.duration;
              pParams.duration_unit = plan.durationUnit;
            }
            const propRes = await getProposal(pParams);
            if (!propRes?.error && propRes?.proposal) {
              const ev = evaluateProposalEv({
                proposalResponse: propRes,
                stake: Math.max(1, riskPolicy.stakeUsd),
                estimatedWinProb: plan.estimatedWinProb,
                contractType: plan.contractType,
              });
              livePayoutPct = ev.payoutPct;
            }
          }

          const score =
            Math.round(
              micro.kaufmanER * 45 +
                (livePayoutPct ? Math.min(35, livePayoutPct * 0.35) : 10) +
                (plan.scalpable ? 15 : 5)
            );

          rows.push({
            symbol: item.symbol,
            label: item.label,
            category: item.category,
            regime: REGIME_LABELS[micro.regime] || micro.regime,
            supportsTicks: Boolean(caps.ticksRange && caps.ticksRange.max >= 5),
            supportsTimed: Boolean(caps.secondsRange || caps.minutesRange),
            supportsMultiplier: caps.supportsMultiplier,
            bestContract: plan.contractType,
            bestHorizon: plan.horizonLabel,
            livePayoutPct,
            rsi14: micro.rsi14,
            kaufmanER: micro.kaufmanER,
            score,
          });
        } catch {
          // Ignora ativo fechado/indisponível no momento
        }
      }
      rows.sort((a, b) => b.score - a.score);
      setRadarRows(rows);
      toast({
        title: 'Varredura concluída',
        description: `${rows.length} ativos auditados com contratos e payouts ao vivo.`,
      });
    } finally {
      setIsScanningRadar(false);
    }
  }, [
    isConnected,
    getContractsFor,
    getHistoricalData,
    getProposal,
    riskPolicy,
    scalpPolicy,
    accountBalance.currency,
    toast,
  ]);

  const liveOpenList = useMemo(() => Object.values(liveContracts), [liveContracts]);
  const totalOpenUnrealized = useMemo(
    () => liveOpenList.reduce((acc, c) => acc + (c.profit ?? 0), 0),
    [liveOpenList]
  );

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5">
      {/* Cabeçalho Executivo */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-border/70">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
              Quant Strike Suite
            </h1>
            <span className="text-xs font-medium text-muted-foreground">
              Pesquisa Estatística · Forex Lab · Auto-Execução &amp; Scalp
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
            Unifica backtesting rigoroso, pesquisa Forex e execução adaptativa na Deriv (5–10 ticks ou 15s–15m) com saída antecipada inteligente em contas Demo e Real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <AssetSelectorV2
            selectedAsset={activeSymbol || ''}
            onAssetChange={(asset) => setActiveSymbol(asset)}
            assetGroups={assetGroups}
            isAssetsLoading={isAssetsLoading}
          />
          <ApiStatusIndicatorV2 />

          <ToggleGroup
            type="single"
            value={accountType}
            onValueChange={(v) => {
              if (v === 'demo' || v === 'real') setAccountType(v);
            }}
            className="border border-border/80 rounded-xl p-0.5 bg-muted/40"
          >
            <ToggleGroupItem
              value="demo"
              className="h-8 px-3 text-xs font-medium rounded-lg data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-xs"
            >
              Demo
            </ToggleGroupItem>
            <ToggleGroupItem
              value="real"
              className="h-8 px-3 text-xs font-medium rounded-lg data-[state=on]:bg-rose-600 data-[state=on]:text-white"
            >
              Real
            </ToggleGroupItem>
          </ToggleGroup>

          <div className="text-right min-w-[92px]">
            {accountBalance.loading || isConnecting ? (
              <div className="space-y-1">
                <Skeleton className="h-3 w-14 ml-auto" />
                <Skeleton className="h-5 w-20 ml-auto" />
              </div>
            ) : accountBalance.balance !== null ? (
              <div>
                <p className="text-[11px] text-muted-foreground">
                  Saldo ·{' '}
                  <span
                    className={
                      accountType === 'real'
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : 'text-emerald-600 dark:text-emerald-400 font-medium'
                    }
                  >
                    {accountType === 'real' ? 'REAL' : 'DEMO'}
                  </span>
                </p>
                <p className="text-base font-bold font-headline tabular-nums">
                  {new Intl.NumberFormat('en-US', {
                    style: 'currency',
                    currency: accountBalance.currency || 'USD',
                  }).format(accountBalance.balance)}
                </p>
              </div>
            ) : null}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 rounded-xl"
            onClick={() =>
              openAjudaIa({
                prefill:
                  'Explique o plano atual da Quant Strike Suite, os parâmetros de 5–10 ticks vs 15s–15m e como configurar o Auto-Scalp com segurança.',
              })
            }
          >
            <Sparkles className="h-3.5 w-3.5 mr-1.5 text-primary" />
            Ajuda IA
          </Button>
        </div>
      </header>

      {/* Faixa de KPIs Executivos (4 células) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 border border-border/80 rounded-2xl bg-card shadow-sm divide-y lg:divide-y-0 lg:divide-x divide-border/70 overflow-hidden">
        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Regime &amp; Consenso Ao Vivo</p>
          <p className="text-base sm:text-lg font-semibold font-headline flex items-center gap-1.5">
            {executionPlan.direction === 'rise' ? (
              <ArrowUpRight className="h-4 w-4 text-emerald-500 shrink-0" />
            ) : (
              <ArrowDownRight className="h-4 w-4 text-rose-500 shrink-0" />
            )}
            <span className="truncate">{REGIME_LABELS[microstructure.regime]}</span>
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Confiança {executionPlan.confidence.toFixed(0)}% · ER {microstructure.kaufmanER.toFixed(2)} · RSI{' '}
            {microstructure.rsi14.toFixed(0)}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Contrato &amp; Duração (Auto)</p>
          <p className="text-base sm:text-lg font-semibold font-headline tabular-nums truncate">
            {executionPlan.contractType} · {executionPlan.horizonLabel}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {executionPlan.scalpable ? 'Scalp antecipado ativo' : 'Minicontrato rápido (ticks)'}
            {liveQuoteInfo ? ` · Payout ${liveQuoteInfo.payoutPct.toFixed(0)}%` : ''}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Resultado da Sessão (Hoje)</p>
          <p
            className={cn(
              'text-base sm:text-lg font-semibold font-headline tabular-nums',
              sessionStats.netPnl > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : sessionStats.netPnl < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-foreground'
            )}
          >
            {formatUsd(sessionStats.netPnl, true)}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {sessionStats.totalToday} ordens · Acerto {sessionStats.winRate.toFixed(0)}% · Limite -$
            {riskPolicy.maxDailyLossUsd}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Monitor Auto-Scalp</p>
          <p className="text-base sm:text-lg font-semibold font-headline tabular-nums">
            {sessionStats.pendingOps.length > 0
              ? `${sessionStats.pendingOps.length} aberto · ${formatUsd(totalOpenUnrealized, true)}`
              : autoPilotEnabled
                ? 'Piloto Armado'
                : 'Em Espera'}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Alvo +{scalpPolicy.takeProfitPct}% · Trail +{scalpPolicy.trailingArmPct}% / -{scalpPolicy.trailingStepPct}%
          </p>
        </div>
      </section>

      {/* Navegação por Abas Unificadas */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as QuantStrikeTab)}
        className="space-y-5"
      >
        <div className="overflow-x-auto pb-1">
          <TabsList className="inline-flex w-max sm:w-auto h-11 p-1 rounded-xl bg-muted/60 border border-border/70">
            <TabsTrigger value="desk" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <Zap className="h-3.5 w-3.5" />
              Desk &amp; Auto-Execução
            </TabsTrigger>
            <TabsTrigger value="backtest" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <FlaskConical className="h-3.5 w-3.5" />
              Pesquisa &amp; Backtesting
            </TabsTrigger>
            <TabsTrigger value="forex" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <Globe className="h-3.5 w-3.5" />
              Forex Lab
            </TabsTrigger>
            <TabsTrigger value="radar" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <Radar className="h-3.5 w-3.5" />
              Radar &amp; Fusão de Suítes
            </TabsTrigger>
          </TabsList>
        </div>

        {/* ================================================================= */}
        {/* ABA 1: DESK & AUTO-EXECUÇÃO (HF STRIKE + AUTO-SCALP + DEMO/REAL) */}
        {/* ================================================================= */}
        <TabsContent value="desk" className="space-y-5 mt-0">
          {promotedEdge && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-semibold text-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                  Pesquisa promovida ativa: {promotedEdge.displayLabel} · {promotedEdge.ruleLabel}
                </p>
                <p className="text-muted-foreground tabular-nums">
                  Origem: {promotedEdge.source.toUpperCase()} · WinRate {(promotedEdge.winRate * 100).toFixed(1)}% ·
                  Payout {promotedEdge.measuredPayoutPct.toFixed(0)}% · EV {promotedEdge.evPct >= 0 ? '+' : ''}
                  {promotedEdge.evPct.toFixed(1)}% · Horizonte {promotedEdge.recommendedMinutes}m
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="self-start sm:self-center h-8 px-2.5 text-xs"
                onClick={() => setPromotedEdge(null)}
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Desvincular
              </Button>
            </div>
          )}

          {accountType === 'real' && (
            <div className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/5 px-4 py-3 text-xs">
              <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-rose-700 dark:text-rose-400">
                  Conta REAL selecionada — ordens usam saldo real na Deriv
                </p>
                <p className="text-muted-foreground">
                  Travas ativas: Stop-Loss diário de {formatUsd(riskPolicy.maxDailyLossUsd)}, limite de{' '}
                  {riskPolicy.maxConsecutiveLosses} perdas seguidas e checagem obrigatória de EV &ge;{' '}
                  {riskPolicy.minEvPct}% antes de qualquer disparo automático.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Coluna Principal (Gráfico + Monitor de Scalp + Log) */}
            <div className="lg:col-span-8 space-y-5">
              {/* Gráfico ao Vivo */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-headline flex items-center gap-2">
                        <Activity className="h-4 w-4 text-primary" />
                        Gráfico em Tempo Real · {activeSymbol || 'Selecione um ativo'}
                      </CardTitle>
                      <CardDescription className="text-xs tabular-nums">
                        Ticks: {microstructure.tickCount} · Velas 1m: {microstructure.candleCount} · VR(4){' '}
                        {microstructure.varianceRatio4.toFixed(2)} · ATR {microstructure.atrBps.toFixed(1)} bps ·
                        Impulso Z {microstructure.tickImpulseZ.toFixed(2)}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <MarketChart
                    activeSymbol={activeSymbol || ''}
                    chartData={chartData}
                    isChartLoading={isChartLoading}
                    chartError={chartError}
                    chartType={chartType}
                    setChartType={setChartType}
                    timePeriod={timePeriod}
                    setTimePeriod={setTimePeriod}
                    operations={operationsLog}
                    indicators={fullIndicators}
                    tradeAnnotations={tradeAnnotations}
                    supplyDemandZones={(fullIndicators as any)?.supplyDemandZones}
                  />
                </CardContent>
              </Card>

              {/* Painel de Posições Abertas & Auto-Scalp em Tempo Real */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-headline flex items-center gap-2">
                        <Scissors className="h-4 w-4 text-primary" />
                        Monitor de Posições &amp; Saída Antecipada (Scalp)
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Avalia `bid_price` real a cada 1,8s e encerra automaticamente ao atingir lucro-alvo, trailing ou proteção.
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <Label htmlFor="auto-scalp-switch" className="text-xs text-muted-foreground">
                        Auto-Scalp
                      </Label>
                      <Switch
                        id="auto-scalp-switch"
                        checked={scalpPolicy.enabled}
                        onCheckedChange={(v) => setScalpPolicy((p) => ({ ...p, enabled: v }))}
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {liveOpenList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border/80 py-6 px-4 text-center text-xs text-muted-foreground">
                      Nenhuma posição aberta no momento. Contratos temporizados (15s–15m) e Multipliers aparecem aqui com saída antecipada em tempo real.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {liveOpenList.map((item) => (
                        <div
                          key={item.contractId}
                          className="rounded-xl border border-border/80 bg-muted/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs font-semibold">
                              <span>{item.symbol}</span>
                              <span className="text-muted-foreground">·</span>
                              <span>{item.contractType}</span>
                              <span className="text-muted-foreground">·</span>
                              <span className="tabular-nums">Stake {formatUsd(item.stake)}</span>
                              <span className="text-muted-foreground">·</span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                #{item.contractId}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {item.scalpReason || 'Acompanhando marcação a mercado...'}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <p
                                className={cn(
                                  'text-sm font-bold',
                                  (item.profit ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                )}
                              >
                                {formatUsd(item.profit ?? 0, true)} ({item.profitPct >= 0 ? '+' : ''}
                                {item.profitPct.toFixed(1)}%)
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                Pico +{item.peakProfitPct.toFixed(1)}%
                                {item.bidPrice !== null ? ` · Bid $${item.bidPrice.toFixed(2)}` : ''}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant={item.profitPct > 0 ? 'default' : 'outline'}
                              disabled={!item.isValidToSell || item.selling}
                              onClick={() => handleManualScalpSell(item.contractId)}
                              className="h-9"
                            >
                              {item.selling ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <>
                                  <Scissors className="h-3.5 w-3.5 mr-1.5" />
                                  Sair Scalp
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Parâmetros compactos do Auto-Scalp */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-border/60">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Alvo Scalp (%)</Label>
                      <Input
                        type="number"
                        min={10}
                        max={200}
                        value={scalpPolicy.takeProfitPct}
                        onChange={(e) =>
                          setScalpPolicy((p) => ({
                            ...p,
                            takeProfitPct: Math.max(10, Number(e.target.value) || 38),
                          }))
                        }
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Arma Trailing (%)</Label>
                      <Input
                        type="number"
                        min={5}
                        max={100}
                        value={scalpPolicy.trailingArmPct}
                        onChange={(e) =>
                          setScalpPolicy((p) => ({
                            ...p,
                            trailingArmPct: Math.max(5, Number(e.target.value) || 22),
                          }))
                        }
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Recuo Trailing (%)</Label>
                      <Input
                        type="number"
                        min={3}
                        max={50}
                        value={scalpPolicy.trailingStepPct}
                        onChange={(e) =>
                          setScalpPolicy((p) => ({
                            ...p,
                            trailingStepPct: Math.max(3, Number(e.target.value) || 10),
                          }))
                        }
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Teto Mult (min ≤ 15)</Label>
                      <Input
                        type="number"
                        min={1}
                        max={15}
                        value={Math.round(scalpPolicy.maxMultiplierHoldSec / 60)}
                        onChange={(e) => {
                          const mins = Math.max(1, Math.min(15, Number(e.target.value) || 5));
                          setScalpPolicy((p) => ({ ...p, maxMultiplierHoldSec: mins * 60 }));
                        }}
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Trilha de Auditoria Inteligente */}
              {decisionLog.length > 0 && (
                <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-sm font-headline">
                        Auditoria de Decisões &amp; Scalp
                      </CardTitle>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setDecisionLog([])}
                      >
                        Limpar
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 max-h-60 overflow-y-auto">
                    {decisionLog.map((d) => (
                      <div
                        key={d.id}
                        className="text-xs border-b border-border/60 pb-2 last:border-0 space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">{d.summary}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                            {d.time}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">{d.detail}</p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              {/* Histórico de Operações */}
              <HFExecutionLog
                operations={suiteOperations}
                clearActiveContracts={clearActiveContracts}
              />

              {/* Backtesting HF Rápido + Auto-Calibrador (retrátil para manter a tela limpa) */}
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button variant="outline" className="w-full h-10 rounded-xl" type="button">
                    <TestTube className="mr-2 h-4 w-4" />
                    Laboratório Rápido HF (Backtest 1200 velas · Walk-Forward · Monte Carlo · Auto-Calibrador)
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-4 space-y-4">
                  <BacktestPanel
                    results={hfBacktestResults}
                    walkForwardResults={hfWalkForward}
                    monteCarloResult={hfMonteCarlo}
                    onRunBacktest={handleRunHfBacktest}
                    isBacktesting={isHfBacktesting}
                    onRunWalkForward={handleRunHfWalkForward}
                    onRunMonteCarlo={handleRunHfMonteCarlo}
                  />
                  <HFAutoCalibrator
                    isCalibrating={isCalibrating}
                    calibrationProgress={calibrationProgress}
                    onCalibrate={triggerAutoCalibration}
                    calibrationResults={calibrationResults}
                    setCalibrationResults={setCalibrationResults}
                    lastCalibrationTime={lastCalibrationTime}
                  />
                </CollapsibleContent>
              </Collapsible>
            </div>

            {/* Coluna Lateral de Comando & Gestão de Risco */}
            <div className="lg:col-span-4 space-y-5">
              {/* Card de Comando: Piloto Automático + Strike Manual */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base font-headline flex items-center gap-2">
                      <Bot className="h-4 w-4 text-primary" />
                      Central de Execução
                    </CardTitle>
                    <div className="flex items-center gap-2">
                      <Label htmlFor="autopilot-switch" className="text-xs font-medium">
                        {autoPilotEnabled ? 'Piloto ON' : 'Piloto OFF'}
                      </Label>
                      <Switch
                        id="autopilot-switch"
                        checked={autoPilotEnabled}
                        onCheckedChange={handleToggleAutoPilot}
                      />
                    </div>
                  </div>
                  <CardDescription className="text-xs">
                    Escolhe automaticamente contrato, direção e duração (5–10 ticks ou 15s–15m) conforme regime e capacidades do ativo.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Resumo do Plano Atual */}
                  <div className="rounded-xl border border-border/80 bg-muted/25 p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Contrato sugerido</span>
                      <span className="font-semibold font-mono text-foreground">
                        {executionPlan.contractType} · {executionPlan.horizonLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Direção / Confiança</span>
                      <span
                        className={cn(
                          'font-semibold tabular-nums',
                          executionPlan.direction === 'rise'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        )}
                      >
                        {executionPlan.direction === 'rise' ? 'ALTA (CALL/UP)' : 'QUEDA (PUT/DOWN)'} ·{' '}
                        {executionPlan.confidence.toFixed(0)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Capacidades do ativo</span>
                      <span className="text-[11px] text-muted-foreground">
                        {[
                          effectiveCapabilities.ticksRange ? '5–10t' : null,
                          effectiveCapabilities.secondsRange || effectiveCapabilities.minutesRange
                            ? '15s–15m'
                            : null,
                          effectiveCapabilities.supportsMultiplier ? 'Mult' : null,
                          effectiveCapabilities.supportsReset ? 'Reset' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Carregando...'}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/60 leading-relaxed">
                      {executionPlan.rationale}
                    </p>
                    <p
                      className={cn(
                        'text-[11px] font-medium',
                        executionPlan.ready && sessionGate.allowed
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      )}
                    >
                      {!sessionGate.allowed ? sessionGate.reason : executionPlan.gateReason}
                    </p>
                  </div>

                  {/* Ações de Execução */}
                  <div className="grid grid-cols-1 gap-2.5">
                    <Button
                      type="button"
                      size="lg"
                      className="w-full h-11 rounded-xl font-semibold"
                      disabled={!isConnected || isPlacingOrder || !activeSymbol}
                      onClick={() => void dispatchOrder('manual')}
                    >
                      {isPlacingOrder ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <Zap className="h-4 w-4 mr-2" />
                      )}
                      Executar Ordem Agora ({accountType === 'real' ? 'REAL' : 'DEMO'})
                    </Button>

                    {autoPilotEnabled ? (
                      <Button
                        type="button"
                        variant="destructive"
                        className="w-full h-10 rounded-xl"
                        onClick={() => setAutoPilotEnabled(false)}
                      >
                        <Square className="h-3.5 w-3.5 mr-2" />
                        Pausar Piloto Automático
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full h-10 rounded-xl"
                        disabled={!isConnected}
                        onClick={() => handleToggleAutoPilot(true)}
                      >
                        <Play className="h-3.5 w-3.5 mr-2" />
                        Armar Piloto Automático ({accountType === 'real' ? 'REAL' : 'DEMO'})
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Controles de Janela, Contrato e Risco */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-headline flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    Regras de Contrato &amp; Risco
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Janela de Duração Permitida</Label>
                    <select
                      value={riskPolicy.windowMode}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          windowMode: e.target.value as ExecutionWindowMode,
                        }))
                      }
                      className="w-full h-10 sm:h-9 rounded-lg border border-input bg-background px-3 text-xs"
                    >
                      <option value="auto">Automático (5–10 ticks ou 15s–15m)</option>
                      <option value="ticks_5_10">Somente Minicontratos Rápidos (5–10 ticks)</option>
                      <option value="timed_15s_15m">Somente Temporizados / Scalp (15s–15m)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Seleção de Tipo de Contrato</Label>
                    <select
                      value={riskPolicy.contractMode}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          contractMode: e.target.value as ContractSelectionMode,
                        }))
                      }
                      className="w-full h-10 sm:h-9 rounded-lg border border-input bg-background px-3 text-xs"
                    >
                      <option value="auto">Automático (Rise/Fall · Multiplier · Reset)</option>
                      <option value="rise_fall">Rise / Fall (CALL / PUT)</option>
                      <option value="multiplier">Multipliers (MULTUP / MULTDOWN · Scalp)</option>
                      <option value="reset">Reset Call / Reset Put</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Stake (USD)</Label>
                      <Input
                        type="number"
                        step="0.5"
                        min={0.35}
                        value={riskPolicy.stakeUsd}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            stakeUsd: Math.max(0.35, Number(e.target.value) || 1),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Confiança Mín (%)</Label>
                      <Input
                        type="number"
                        min={50}
                        max={95}
                        value={riskPolicy.minConfidence}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            minConfidence: Math.max(50, Math.min(95, Number(e.target.value) || 68)),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Stop Diário ($)</Label>
                      <Input
                        type="number"
                        min={1}
                        value={riskPolicy.maxDailyLossUsd}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            maxDailyLossUsd: Math.max(1, Number(e.target.value) || 15),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Alvo Diário ($)</Label>
                      <Input
                        type="number"
                        min={1}
                        value={riskPolicy.dailyProfitTargetUsd}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            dailyProfitTargetUsd: Math.max(1, Number(e.target.value) || 25),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">EV Mín Auto (%)</Label>
                      <Input
                        type="number"
                        step="0.5"
                        value={riskPolicy.minEvPct}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            minEvPct: Number(e.target.value) || 0,
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Cooldown (seg)</Label>
                      <Input
                        type="number"
                        min={5}
                        max={300}
                        value={riskPolicy.cooldownSeconds}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            cooldownSeconds: Math.max(5, Number(e.target.value) || 20),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <Label htmlFor="prefer-scalpable" className="text-xs text-muted-foreground">
                      Priorizar contratos vendáveis no scalp
                    </Label>
                    <Switch
                      id="prefer-scalpable"
                      checked={riskPolicy.preferScalpable}
                      onCheckedChange={(v) => setRiskPolicy((p) => ({ ...p, preferScalpable: v }))}
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Monitor de Sinais das Estratégias HF */}
              <StrategySignalMonitor
                signals={allSignals}
                counts={strategyCounts}
                lastCalibrationTime={lastCalibrationTime}
              />
            </div>
          </div>
        </TabsContent>

        {/* ================================================================= */}
        {/* ABA 2: PESQUISA ESTATÍSTICA & BACKTESTING                         */}
        {/* ================================================================= */}
        <TabsContent value="backtest" className="mt-0">
          <BacktestingInterface onPromoteEdge={handlePromoteEdge} />
        </TabsContent>

        {/* ================================================================= */}
        {/* ABA 3: FOREX LAB                                                  */}
        {/* ================================================================= */}
        <TabsContent value="forex" className="mt-0">
          <ForexLabWorkspace onPromoteEdge={handlePromoteEdge} />
        </TabsContent>

        {/* ================================================================= */}
        {/* ABA 4: RADAR MULTI-ATIVOS & AUDITORIA DE FUSÃO DE SUÍTES          */}
        {/* ================================================================= */}
        <TabsContent value="radar" className="space-y-5 mt-0">
          <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-headline flex items-center gap-2">
                    <Radar className="h-4 w-4 text-primary" />
                    Radar de Oportunidades Deriv (Sintéticos · Forex · Ouro · Cripto)
                  </CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Varre contratos reais (`contracts_for`), velas 1m e payout ao vivo (`proposal`) para descobrir onde há melhor relação tendência × payout × scalp.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  onClick={() => void handleRunOpportunityScan()}
                  disabled={isScanningRadar || !isConnected}
                  className="h-10 sm:h-9 w-full sm:w-auto"
                >
                  {isScanningRadar ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4 mr-2" />
                  )}
                  {isScanningRadar ? 'Varrendo Deriv...' : 'Varrer Oportunidades Ao Vivo'}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {radarRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 py-10 px-4 text-center text-xs text-muted-foreground">
                  Clique em <strong>Varrer Oportunidades Ao Vivo</strong> para inspecionar 11 ativos reais da Deriv e ranquear automaticamente os melhores contratos (5–10 ticks ou 15s–15m).
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/70 text-left text-muted-foreground">
                        <th className="py-2.5 pr-3 font-medium">Ativo</th>
                        <th className="py-2.5 px-3 font-medium">Regime</th>
                        <th className="py-2.5 px-3 font-medium">Contrato Auto</th>
                        <th className="py-2.5 px-3 font-medium text-right">Payout</th>
                        <th className="py-2.5 px-3 font-medium text-right">ER / RSI</th>
                        <th className="py-2.5 px-3 font-medium text-right">Score</th>
                        <th className="py-2.5 pl-3 font-medium text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {radarRows.map((r) => (
                        <tr key={r.symbol} className="hover:bg-muted/20">
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-foreground">{r.label}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {r.category} · {r.symbol}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground">{r.regime}</td>
                          <td className="py-2.5 px-3 font-mono">
                            {r.bestContract} · {r.bestHorizon}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {r.livePayoutPct !== null ? `${r.livePayoutPct.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                            {r.kaufmanER.toFixed(2)} / {r.rsi14.toFixed(0)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                            {r.score}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={() => {
                                setActiveSymbol(r.symbol);
                                setActiveTab('desk');
                                toast({
                                  title: `${r.label} carregado no Desk`,
                                  description: `Contrato sugerido: ${r.bestContract} (${r.bestHorizon}).`,
                                });
                              }}
                            >
                              Abrir no Desk
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Mapa Transparente da Fusão e Recomendações de Próximas Unificações */}
          <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-headline flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary" />
                Auditoria de Arquitetura · Suítes Unificadas &amp; Ecossistema
              </CardTitle>
              <CardDescription className="text-xs">
                Resumo da fusão concluída e das demais suítes do aplicativo que complementam ou podem ser unificadas futuramente.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl border border-border/80 p-4 space-y-2">
                <p className="font-semibold text-foreground">Já unificadas nesta suíte</p>
                <ul className="space-y-1.5 text-muted-foreground">
                  <li>
                    <strong className="text-foreground">Backtesting Estatístico</strong> — Super Relatório Holm, OOS, Monte Carlo e MQL5, agora com botão <em>Promover ao Desk</em>.
                  </li>
                  <li>
                    <strong className="text-foreground">Forex Lab</strong> — Cesta USD, 190 regras, varredura de payout e coletor de assimetria conectados ao mesmo WebSocket Deriv.
                  </li>
                  <li>
                    <strong className="text-foreground">HF Strike Zone</strong> — Motor corrigido (antes não disparava ordens!), agora com execução real Demo/Real e Auto-Scalp.
                  </li>
                </ul>
              </div>

              <div className="rounded-xl border border-border/80 p-4 space-y-2.5">
                <p className="font-semibold text-foreground">Candidatas para futuras fusões (mantidas ativas)</p>
                <ul className="space-y-1.5 text-muted-foreground">
                  <li>
                    <Link href="/ai-quant-terminal-v4" className="font-medium text-primary hover:underline">
                      Crypto Lab V4
                    </Link>{' '}
                    — compartilha o mesmo motor estatístico de pesquisa (pode virar aba Cripto Lab aqui).
                  </li>
                  <li>
                    <Link href="/ai-quant-terminal-v3" className="font-medium text-primary hover:underline">
                      Quant Radar V3
                    </Link>{' '}
                    — monitoramento multi-ativo complementar ao Radar desta suíte.
                  </li>
                  <li>
                    <Link href="/apex-omni-desk-v10" className="font-medium text-primary hover:underline">
                      Apex Omni-Desk v10
                    </Link>{' '}
                    e{' '}
                    <Link href="/deriv-trader-digits" className="font-medium text-primary hover:underline">
                      Deriv Digits
                    </Link>{' '}
                    — motores especializados independentes (recomendado manter separados pela mecânica própria).
                  </li>
                </ul>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Modal de Confirmação Obrigatória para Piloto Automático em CONTA REAL */}
      <AlertDialog open={realConfirmOpen} onOpenChange={setRealConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="h-5 w-5" />
              Confirmar Piloto Automático em Conta REAL
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-xs leading-relaxed">
              <p>
                Você está prestes a habilitar execução automática com <strong>dinheiro real</strong> na corretora Deriv. Nenhuma estratégia financeira garante lucro.
              </p>
              <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1 text-foreground tabular-nums">
                <p>Ativo: <strong>{activeSymbol}</strong> · Stake: <strong>{formatUsd(riskPolicy.stakeUsd)}</strong></p>
                <p>Stop-Loss Diário: <strong>{formatUsd(riskPolicy.maxDailyLossUsd)}</strong> · Alvo Diário: <strong>{formatUsd(riskPolicy.dailyProfitTargetUsd)}</strong></p>
                <p>Janela: <strong>{riskPolicy.windowMode}</strong> · Auto-Scalp: <strong>{scalpPolicy.enabled ? `Ativo (+${scalpPolicy.takeProfitPct}%)` : 'Desativado'}</strong></p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={() => {
                setAutoPilotEnabled(true);
                pushDecision(
                  'research',
                  'Piloto Automático armado em CONTA REAL',
                  `Stake ${formatUsd(riskPolicy.stakeUsd)} · Stop ${formatUsd(riskPolicy.maxDailyLossUsd)} · EV mín ${riskPolicy.minEvPct}%.`
                );
              }}
            >
              Confirmar em Conta Real
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function QuantStrikeSuite({ initialTab = 'desk' }: { initialTab?: QuantStrikeTab }) {
  return (
    <DerivApiProviderV2>
      <QuantStrikeSuiteInner initialTab={initialTab} />
    </DerivApiProviderV2>
  );
}
