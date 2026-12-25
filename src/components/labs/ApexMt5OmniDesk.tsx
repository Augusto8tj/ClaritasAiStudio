// /src/components/labs/ApexMt5OmniDesk.tsx
// Suíte Institucional "Apex MT5 Omni-Desk v9.1" para o Claritas:
// 1. Universal Broker Bridge & Telemetry Engine (Deriv.com Ao Vivo Paper + Ponte Python MT5 + B3/CVM)
// 2. Micro-Account Armor ($10–$100 banca Deriv, risco fixo $1+, Trava Lote Mínimo, HWM 50% Profit Lock, Meta Diária)
// 3. Microstructure & Order Flow Radar (Tick Imbalance, Aggression Delta, Spread-to-ATR Efficiency Ratio)
// 4. Multi-Regime Adaptive Strategy Matrix (Kaufman ER + ATR Z-Score + Breakout/Reversão/Spike + Arena Shadow 3x)
// 5. Cockpit de Alta Densidade + Modal Setup Ponte Windows (Python FastAPI + MetaTrader5)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Lock,
  Pause,
  Play,
  PlugZap,
  Power,
  Radio,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  Trophy,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  B3_CAPITAL_PRESETS,
  DEFAULT_RISK_CONFIG,
  DERIV_MICRO_PRESETS,
  OMNI_MAGIC_NUMBER,
  findSymbolSpec,
  getSymbolsForEnvironment,
  type BankrollPreset,
  type DecisionLogEntry,
  type DecisionLogLevel,
  type MarketRegime,
  type MicrostructureSnapshot,
  type Mt5AccountTelemetry,
  type Mt5BridgeConfig,
  type Mt5BridgeMode,
  type Mt5BridgeStatus,
  type Mt5Candle,
  type Mt5ClosedTrade,
  type Mt5Environment,
  type Mt5Position,
  type Mt5SymbolSpec,
  type Mt5Tick,
  type OrderSide,
  type RegimeTelemetry,
  type RiskGovernorConfig,
  type RiskGovernorState,
  type ShadowVariantConfig,
  type ShadowVariantState,
} from '@/types/mt5-omni-desk';
import {
  ShadowArenaEngine,
  buildOrderLevels,
  calculatePositionSize,
  classifyRegimeAndSignal,
  computeMicrostructure,
  evaluateHwmAndDailyTarget,
  evaluatePositionManagement,
  formatMt5Currency,
  formatMt5Price,
  formatMt5Volume,
} from '@/engines/omni-quant-engine';
import { MT5BridgeAdapter } from '@/services/mt5-bridge-adapter';
import { OmniCandleChart } from './OmniCandleChart';
import { Mt5PythonBridgeModal } from './Mt5PythonBridgeModal';

type DeskTab = 'positions' | 'shadow' | 'risk' | 'logs';

const STORAGE_KEY_RISK = 'claritas_mt5_omni_risk_v9_1';
const DEFAULT_DERIV_MICRO_SYMBOL = 'Volatility 10 (1s) Index';

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function getRegimePresentation(regime: MarketRegime): {
  label: string;
  toneClass: string;
} {
  switch (regime) {
    case 'TREND_CLEAN':
      return {
        label: 'Tendência Limpa',
        toneClass: 'text-emerald-600 dark:text-emerald-400',
      };
    case 'MEAN_REVERSION':
      return {
        label: 'Reversão à Média',
        toneClass: 'text-sky-600 dark:text-sky-400',
      };
    case 'EXHAUSTION_SPIKE':
      return {
        label: 'Exaustão / Spike',
        toneClass: 'text-rose-600 dark:text-rose-400',
      };
    case 'NEUTRAL_TRANSITION':
      return {
        label: 'Transição Neutra',
        toneClass: 'text-amber-600 dark:text-amber-400',
      };
    default:
      return {
        label: 'Aquecendo Série',
        toneClass: 'text-muted-foreground',
      };
  }
}

export function ApexMt5OmniDesk() {
  const [environment, setEnvironment] = useState<Mt5Environment>('DERIV_MT5');
  const [symbol, setSymbol] = useState<string>(DEFAULT_DERIV_MICRO_SYMBOL);
  const [customTickerInput, setCustomTickerInput] = useState<string>('');
  const [spec, setSpec] = useState<Mt5SymbolSpec>(() =>
    findSymbolSpec(DEFAULT_DERIV_MICRO_SYMBOL)
  );

  const [bridgeConfig, setBridgeConfig] = useState<Mt5BridgeConfig>({
    mode: 'DERIV_LIVE_PAPER',
    httpUrl: 'http://127.0.0.1:8765',
    wsUrl: 'ws://127.0.0.1:8765/ws',
    authToken: '',
  });
  const [bridgeStatus, setBridgeStatus] = useState<Mt5BridgeStatus>('CONNECTING');
  const [bridgeNote, setBridgeNote] = useState<string>(
    'Conectando ao feed real Deriv.com (Paper MT5)...'
  );
  const [bridgeModalOpen, setBridgeModalOpen] = useState(false);

  const [riskConfig, setRiskConfig] = useState<RiskGovernorConfig>(DEFAULT_RISK_CONFIG);
  const [capitalInput, setCapitalInput] = useState<string>(
    String(DEFAULT_RISK_CONFIG.allocatedCapital)
  );
  const [riskState, setRiskState] = useState<RiskGovernorState>({
    armed: false,
    killSwitchTripped: false,
    dailyLossLocked: false,
    hwmProfitLocked: false,
    dailyTargetReached: false,
    peakDailyProfit: 0,
    hwmFloorAmount: 0,
    consecutiveLosses: 0,
    cooldownUntilMs: 0,
    dailyDrawdownAmount: 0,
    dailyDrawdownPct: 0,
    lastBlockReason: null,
  });

  // Fluxo de mercado & execução
  const [candles, setCandles] = useState<Mt5Candle[]>([]);
  const [lastTick, setLastTick] = useState<Mt5Tick | null>(null);
  const [account, setAccount] = useState<Mt5AccountTelemetry>({
    environment: 'DERIV_MT5',
    serverName: 'Deriv.com Live Feed (Paper MT5)',
    accountLogin: 'MICRO-USD',
    currency: 'USD',
    balance: DEFAULT_RISK_CONFIG.allocatedCapital,
    equity: DEFAULT_RISK_CONFIG.allocatedCapital,
    margin: 0,
    freeMargin: DEFAULT_RISK_CONFIG.allocatedCapital,
    marginLevelPct: 0,
    floatingPnl: 0,
    dailyRealizedPnl: 0,
    dailyStartBalance: DEFAULT_RISK_CONFIG.allocatedCapital,
    pingMs: 42,
    lastHeartbeatMs: Date.now(),
    isDemo: true,
  });
  const [positions, setPositions] = useState<Mt5Position[]>([]);
  const [closedTrades, setClosedTrades] = useState<Mt5ClosedTrade[]>([]);

  // Microestrutura, Regime e Arena Shadow
  const [micro, setMicro] = useState<MicrostructureSnapshot>({
    tickWindowSize: 0,
    buyTicks: 0,
    sellTicks: 0,
    neutralTicks: 0,
    buyVolume: 0,
    sellVolume: 0,
    tickImbalanceRatio: 0,
    aggressionDelta: 0,
    spreadPoints: 14,
    spreadPrice: 0.14,
    atrPrice: 1.8,
    spreadToAtrRatio: 0.08,
    spreadBlocked: false,
    ticksPerSecond: 0,
    sessionOpen: true,
    sessionStatusLabel: '24/7 Contínuo',
    sessionBlockReason: null,
  });
  const [regime, setRegime] = useState<RegimeTelemetry>({
    regime: 'INSUFFICIENT_DATA',
    kaufmanEr: 0.5,
    atr14: 0,
    atrZScore: 0,
    priceZScore: 0,
    vwap: 9240.5,
    keltnerMid: 9240.5,
    keltnerUpper: 9245,
    keltnerLower: 9236,
    breakoutHigh: 9244,
    breakoutLow: 9237,
    activeStrategyName: 'Inicializando matriz adaptativa',
    cooldownRemainingSec: 0,
    signalSide: null,
    signalStrength: 0,
    evaluationReason: 'Carregando velas reais da Deriv.com...',
  });
  const [shadowStates, setShadowStates] = useState<ShadowVariantState[]>([]);

  // Controles de UI
  const [activeTab, setActiveTab] = useState<DeskTab>('positions');
  const [showVwap, setShowVwap] = useState(true);
  const [showKeltner, setShowKeltner] = useState(true);
  const [showBreakoutBounds, setShowBreakoutBounds] = useState(true);
  const [logs, setLogs] = useState<DecisionLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<'ALL' | DecisionLogLevel>('ALL');
  const [logsPaused, setLogsPaused] = useState(false);

  // Refs mutáveis para acesso zero-stale dentro do callback de ticks
  const adapterRef = useRef<MT5BridgeAdapter | null>(null);
  const shadowArenaRef = useRef<ShadowArenaEngine>(
    new ShadowArenaEngine(DEFAULT_RISK_CONFIG.allocatedCapital)
  );
  const ticksWindowRef = useRef<Mt5Tick[]>([]);
  const specRef = useRef<Mt5SymbolSpec>(spec);
  const riskConfigRef = useRef<RiskGovernorConfig>(riskConfig);
  const riskStateRef = useRef<RiskGovernorState>(riskState);
  const lastRegimeRef = useRef<MarketRegime>('INSUFFICIENT_DATA');
  const lastAutoEntryMsRef = useRef<number>(0);
  const logsPausedRef = useRef<boolean>(false);

  useEffect(() => {
    specRef.current = spec;
  }, [spec]);

  useEffect(() => {
    riskConfigRef.current = riskConfig;
    try {
      window.localStorage.setItem(STORAGE_KEY_RISK, JSON.stringify(riskConfig));
    } catch {
      // ignore
    }
  }, [riskConfig]);

  useEffect(() => {
    riskStateRef.current = riskState;
  }, [riskState]);

  useEffect(() => {
    logsPausedRef.current = logsPaused;
  }, [logsPaused]);

  // Carrega calibração de risco v9.1 persistida e sincroniza banca paper
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY_RISK);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<RiskGovernorConfig>;
        const merged: RiskGovernorConfig = {
          ...DEFAULT_RISK_CONFIG,
          ...parsed,
          magicNumber: OMNI_MAGIC_NUMBER,
        };
        setRiskConfig(merged);
        setCapitalInput(String(merged.allocatedCapital));
        if (adapterRef.current && merged.allocatedCapital > 0) {
          const updatedAcc = adapterRef.current.setPaperCapital(merged.allocatedCapital);
          setAccount(updatedAcc);
          setShadowStates(shadowArenaRef.current.reset(merged.allocatedCapital));
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const pushLog = useCallback(
    (level: DecisionLogLevel, tag: string, message: string, details?: string) => {
      if (logsPausedRef.current) return;
      const entry: DecisionLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        level,
        tag,
        message,
        details,
      };
      setLogs((prev) => [entry, ...prev].slice(0, 140));
    },
    []
  );

  // Inicializa adaptador MT5 (Deriv Ao Vivo Paper, Simulador ou Ponte Real)
  useEffect(() => {
    const adapter = new MT5BridgeAdapter(
      symbol,
      bridgeConfig,
      {
        onStatusChange: (st, note) => {
          setBridgeStatus(st);
          setBridgeNote(note);
          pushLog('BRIDGE', st, note);
        },
        onSymbolSpecUpdated: (updatedSpec) => {
          specRef.current = updatedSpec;
          setSpec(updatedSpec);
          pushLog(
            'BRIDGE',
            'AUTO-SPEC',
            `Especificação hidratada do MT5: ${updatedSpec.symbol} | Lote mín ${updatedSpec.volumeMin} (passo ${updatedSpec.volumeStep}) | Tick ${updatedSpec.tickSize}`
          );
        },
        onPositionClosed: (closed) => {
          setClosedTrades((prev) => [closed, ...prev].slice(0, 80));
          pushLog(
            'EXEC',
            closed.exitReason,
            `#${closed.ticket} ${closed.side} ${closed.symbol} fechado @ ${formatMt5Price(closed.closePrice, specRef.current)} | PnL: ${formatMt5Currency(closed.realizedPnl, specRef.current.currency)} (${closed.rMultiple >= 0 ? '+' : ''}${closed.rMultiple.toFixed(2)}R)`
          );

          // Atualiza circuito de perdas consecutivas e cooldown automático
          setRiskState((prev) => {
            const cfg = riskConfigRef.current;
            if (closed.realizedPnl < 0) {
              const nextStreak = prev.consecutiveLosses + 1;
              const triggerCooldown = nextStreak >= cfg.consecutiveLossLimit;
              const cooldownUntilMs = triggerCooldown
                ? Date.now() + cfg.cooldownMinutes * 60_000
                : prev.cooldownUntilMs;
              if (triggerCooldown) {
                pushLog(
                  'RISK',
                  'COOLDOWN',
                  `${nextStreak} stops consecutivos atingidos. Motor pausado por ${cfg.cooldownMinutes} min para proteção de capital.`
                );
              }
              return {
                ...prev,
                consecutiveLosses: nextStreak,
                cooldownUntilMs,
                lastBlockReason: triggerCooldown
                  ? `Cooldown ativo por ${cfg.cooldownMinutes} min (${nextStreak} stops seguidos).`
                  : prev.lastBlockReason,
              };
            }
            return {
              ...prev,
              consecutiveLosses: 0,
            };
          });
        },
        onTick: (tick, nextCandles, nextAccount, nextPositions) => {
          const currSpec = specRef.current;
          const currCfg = riskConfigRef.current;
          const currRisk = riskStateRef.current;

          ticksWindowRef.current = [...ticksWindowRef.current.slice(-79), tick];
          setLastTick(tick);
          setCandles(nextCandles);
          setAccount(nextAccount);
          setPositions(nextPositions);

          // 1) Atualiza Drawdown Diário, Meta Diária e High-Water Mark (HWM 50%) Profit Lock
          const dailyNet = nextAccount.dailyRealizedPnl + nextAccount.floatingPnl;
          const effectiveCap =
            currCfg.allocatedCapital > 0
              ? Math.min(nextAccount.dailyStartBalance, currCfg.allocatedCapital)
              : nextAccount.dailyStartBalance;
          const dailyDrawdownAmount = Math.max(0, -dailyNet);
          const dailyDrawdownPct =
            effectiveCap > 0 ? (dailyDrawdownAmount / effectiveCap) * 100 : 0;

          const hwmEval = evaluateHwmAndDailyTarget({
            dailyNetPnl: dailyNet,
            prevPeakDailyProfit: currRisk.peakDailyProfit,
            config: currCfg,
            effectiveCapital: effectiveCap,
          });

          if (
            !currRisk.dailyLossLocked &&
            dailyDrawdownAmount >= currCfg.maxDailyLossAmount
          ) {
            pushLog(
              'RISK',
              'DAILY LOCK',
              `Perda diária atingiu ${formatMt5Currency(dailyDrawdownAmount, currSpec.currency)} (teto ${formatMt5Currency(currCfg.maxDailyLossAmount, currSpec.currency)}). Executando POSITION_CLOSE_ALL e travando robô.`
            );
            setRiskState((prev) => ({
              ...prev,
              armed: false,
              dailyLossLocked: true,
              dailyDrawdownAmount,
              dailyDrawdownPct,
              peakDailyProfit: hwmEval.nextPeakDailyProfit,
              hwmFloorAmount: hwmEval.hwmFloorAmount,
              lastBlockReason: 'Daily Max Drawdown Lock disparado.',
            }));
            void adapterRef.current?.closeAllPositions('DAILY_LOCK');
          } else if (!currRisk.dailyTargetReached && hwmEval.dailyTargetReached) {
            pushLog(
              'RISK',
              'META DIÁRIA',
              `Meta de lucro diário atingida (${formatMt5Currency(dailyNet, currSpec.currency)} >= ${formatMt5Currency(currCfg.dailyProfitTargetAmount, currSpec.currency)}). Lucro protegido e motor desarmado.`
            );
            setRiskState((prev) => ({
              ...prev,
              armed: false,
              dailyTargetReached: true,
              dailyDrawdownAmount,
              dailyDrawdownPct,
              peakDailyProfit: hwmEval.nextPeakDailyProfit,
              hwmFloorAmount: hwmEval.hwmFloorAmount,
              lastBlockReason: 'Meta de lucro diário batida e protegida.',
            }));
            void adapterRef.current?.closeAllPositions('DAILY_TARGET');
          } else if (!currRisk.hwmProfitLocked && hwmEval.hwmTriggered) {
            pushLog(
              'RISK',
              'HWM LOCK',
              `Trava High-Water Mark (${currCfg.hwmRetentionPct}%) acionada: pico diário ${formatMt5Currency(hwmEval.nextPeakDailyProfit, currSpec.currency)} protegido no piso ${formatMt5Currency(hwmEval.hwmFloorAmount, currSpec.currency)}.`
            );
            setRiskState((prev) => ({
              ...prev,
              armed: false,
              hwmProfitLocked: true,
              dailyDrawdownAmount,
              dailyDrawdownPct,
              peakDailyProfit: hwmEval.nextPeakDailyProfit,
              hwmFloorAmount: hwmEval.hwmFloorAmount,
              lastBlockReason: `HWM Profit Lock travou lucro em ${formatMt5Currency(dailyNet, currSpec.currency)}.`,
            }));
            void adapterRef.current?.closeAllPositions('HWM_LOCK');
          } else {
            setRiskState((prev) => ({
              ...prev,
              dailyDrawdownAmount,
              dailyDrawdownPct,
              peakDailyProfit: hwmEval.nextPeakDailyProfit,
              hwmFloorAmount: hwmEval.hwmFloorAmount,
            }));
          }

          // 2) Calcula Microestrutura & Regime Quantitativo
          const prelimAtr =
            nextCandles.length >= 2
              ? Math.max(
                  currSpec.tickSize * 2,
                  (nextCandles[nextCandles.length - 1].keltnerUpper -
                    nextCandles[nextCandles.length - 1].keltnerLower) /
                    3.6
                )
              : currSpec.tickSize * 10;

          const nextMicro = computeMicrostructure(
            ticksWindowRef.current,
            prelimAtr,
            currSpec,
            currCfg,
            tick.timestamp
          );
          const cooldownRemSec = Math.max(
            0,
            Math.ceil((currRisk.cooldownUntilMs - tick.timestamp) / 1000)
          );
          const nextRegime = classifyRegimeAndSignal(
            nextCandles,
            nextMicro,
            currCfg,
            cooldownRemSec
          );
          // Recalcula razão Spread/ATR com ATR14 exato
          const refinedMicro: MicrostructureSnapshot = {
            ...nextMicro,
            atrPrice: Math.max(nextRegime.atr14, currSpec.point * 2),
            spreadToAtrRatio:
              nextMicro.spreadPrice / Math.max(nextRegime.atr14, currSpec.point * 2),
            spreadBlocked:
              nextMicro.spreadPrice / Math.max(nextRegime.atr14, currSpec.point * 2) >
              currCfg.maxSpreadToAtrRatio,
          };

          setMicro(refinedMicro);
          setRegime(nextRegime);

          if (
            nextRegime.regime !== lastRegimeRef.current &&
            nextRegime.regime !== 'INSUFFICIENT_DATA'
          ) {
            lastRegimeRef.current = nextRegime.regime;
            pushLog(
              'REGIME',
              nextRegime.regime,
              `REGIME: ${nextRegime.regime} (ER=${nextRegime.kaufmanEr.toFixed(2)}, Z=${nextRegime.priceZScore.toFixed(2)}) | ${nextRegime.activeStrategyName}`
            );
          }

          // 3) Passo da Arena Shadow (3 modelos rodando em paralelo em paper memory)
          const shadowStep = shadowArenaRef.current.step({
            tick,
            candles: nextCandles,
            micro: refinedMicro,
            baseConfig: currCfg,
            spec: currSpec,
          });
          setShadowStates(shadowStep.states);
          if (shadowStep.eventLog) {
            pushLog('SHADOW', 'ARENA', shadowStep.eventLog);
          }

          // 4) Gestão ativa de Break-Even (1R) e Trailing Stop ATR nas posições abertas
          for (const pos of nextPositions) {
            const mgmt = evaluatePositionManagement({
              position: pos,
              tick,
              atrPrice: nextRegime.atr14,
              spec: currSpec,
              config: currCfg,
            });
            if (mgmt) {
              void adapterRef.current?.modifyPosition({
                ticket: pos.ticket,
                symbol: pos.symbol,
                stopLoss: mgmt.newStopLoss,
                takeProfit: pos.takeProfit,
                reason: mgmt.reason,
              });
              pushLog('EXEC', mgmt.reason, mgmt.logMessage);
            }
          }

          // 5) Execução Autônoma quando Robô está ARMADO e sem travas
          const canTradeAuto =
            currRisk.armed &&
            !currRisk.killSwitchTripped &&
            !currRisk.dailyLossLocked &&
            !currRisk.hwmProfitLocked &&
            !currRisk.dailyTargetReached &&
            cooldownRemSec === 0 &&
            refinedMicro.sessionOpen &&
            !refinedMicro.spreadBlocked &&
            nextPositions.length < currCfg.maxOpenPositions &&
            nextRegime.signalSide !== null &&
            tick.timestamp - lastAutoEntryMsRef.current >= 4500;

          if (canTradeAuto && nextRegime.signalSide) {
            lastAutoEntryMsRef.current = tick.timestamp;
            const side = nextRegime.signalSide;
            const entryPrice = side === 'BUY' ? tick.ask : tick.bid;
            const levels = buildOrderLevels({
              side,
              entryPrice,
              regime: nextRegime.regime,
              atrPrice: nextRegime.atr14,
              vwap: nextRegime.vwap,
              keltnerMid: nextRegime.keltnerMid,
              spec: currSpec,
              config: currCfg,
            });
            const sizing = calculatePositionSize({
              equity: nextAccount.equity,
              freeMargin: nextAccount.freeMargin,
              riskPerTradePct: currCfg.riskPerTradePct,
              entryPrice,
              stopLossPrice: levels.stopLoss,
              spec: currSpec,
              allocatedCapitalCap: currCfg.allocatedCapital,
              riskSizingMode: currCfg.riskSizingMode,
              fixedRiskAmount: currCfg.fixedRiskAmount,
              blockIfMinLotExceedsRisk: currCfg.blockIfMinLotExceedsRisk,
              maxMinLotOvershootFactor: currCfg.maxMinLotOvershootFactor,
            });

            if (!sizing.feasible) {
              pushLog('RISK', 'MICRO-GUARD', `Ordem ${side} bloqueada: ${sizing.reason}`);
              return;
            }

            const clientOrderId = `omni-${currCfg.magicNumber}-${tick.timestamp}-${side}`;
            const comment = `OMNI_${levels.strategyTag.slice(0, 14)}`;

            void adapterRef.current
              ?.placeOrder({
                clientOrderId,
                magicNumber: currCfg.magicNumber,
                symbol: currSpec.symbol,
                side,
                volume: sizing.volume,
                stopLoss: levels.stopLoss,
                takeProfit: levels.takeProfit,
                comment,
                regimeAtEntry: nextRegime.regime,
                strategyTag: levels.strategyTag,
              })
              .then((res) => {
                if (res.ok) {
                  pushLog(
                    'EXEC',
                    `${side} #${res.ticket}`,
                    `REGIME: ${nextRegime.regime} (ER=${nextRegime.kaufmanEr.toFixed(2)}) | SPREAD OK (${refinedMicro.spreadPoints} pts) | ${side} ${formatMt5Volume(sizing.volume, currSpec)} ${currSpec.symbol} @ ${formatMt5Price(res.executedPrice ?? entryPrice, currSpec)} | Risco ${formatMt5Currency(sizing.riskAmount, currSpec.currency)} | SL: ${formatMt5Price(levels.stopLoss, currSpec)} | TP: ${formatMt5Price(levels.takeProfit, currSpec)} (${res.latencyMs}ms)`
                  );
                } else {
                  pushLog('RISK', 'REJECTED', res.error || 'Ordem recusada pelo terminal MT5.');
                }
              });
          }
        },
      },
      riskConfig.allocatedCapital
    );

    adapterRef.current = adapter;
    const snap = adapter.getInitialSnapshot();
    setSpec(snap.spec);
    setCandles(snap.candles);
    setAccount(snap.account);
    setPositions(snap.positions);
    setShadowStates(shadowArenaRef.current.reset(snap.account.balance));
    adapter.start();

    return () => {
      adapter.dispose();
      adapterRef.current = null;
    };
    // Inicializa uma vez; trocas de símbolo/config usam métodos dedicados no adapterRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Aplica preset de banca (ex.: $10, $25, $50, $100 Deriv ou R$ 1.000–R$ 25.000 B3)
  const handleApplyBankrollPreset = (preset: BankrollPreset) => {
    setCapitalInput(String(preset.capital));
    setRiskConfig((prev) => ({
      ...prev,
      allocatedCapital: preset.capital,
      riskSizingMode: 'FIXED_AMOUNT',
      fixedRiskAmount: preset.fixedRisk,
      maxDailyLossAmount: preset.dailyLoss,
      dailyProfitTargetAmount: preset.dailyTarget,
    }));
    const updatedAcc = adapterRef.current?.setPaperCapital(preset.capital);
    if (updatedAcc) {
      setAccount(updatedAcc);
    }
    setPositions([]);
    setClosedTrades([]);
    setShadowStates(shadowArenaRef.current.reset(preset.capital));
    setRiskState((prev) => ({
      ...prev,
      armed: false,
      dailyLossLocked: false,
      hwmProfitLocked: false,
      dailyTargetReached: false,
      peakDailyProfit: 0,
      hwmFloorAmount: 0,
      consecutiveLosses: 0,
      cooldownUntilMs: 0,
      dailyDrawdownAmount: 0,
      dailyDrawdownPct: 0,
      lastBlockReason: null,
    }));
    pushLog(
      'RISK',
      'BANCA',
      `Preset ${preset.label} aplicado: Banca ${formatMt5Currency(preset.capital, preset.currency)} · Risco fixo ${formatMt5Currency(preset.fixedRisk, preset.currency)}/trade · Stop Diário ${formatMt5Currency(preset.dailyLoss, preset.currency)} · Meta ${formatMt5Currency(preset.dailyTarget, preset.currency)}.`
    );
  };

  // Aplica banca personalizada digitada pelo usuário
  const handleApplyCustomCapital = () => {
    const parsed = Number(capitalInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 10) return;
    const minRisk = spec.currency === 'BRL' ? 10 : 1;
    const suggestedLoss = Number(Math.max(minRisk * 2, parsed * 0.1).toFixed(2));
    const suggestedTarget = Number(Math.max(minRisk * 3, parsed * 0.2).toFixed(2));

    setRiskConfig((prev) => ({
      ...prev,
      allocatedCapital: parsed,
      maxDailyLossAmount: Math.min(prev.maxDailyLossAmount, suggestedLoss) || suggestedLoss,
      dailyProfitTargetAmount: prev.dailyProfitTargetAmount > 0 ? suggestedTarget : 0,
    }));
    const updatedAcc = adapterRef.current?.setPaperCapital(parsed);
    if (updatedAcc) {
      setAccount(updatedAcc);
    }
    setPositions([]);
    setClosedTrades([]);
    setShadowStates(shadowArenaRef.current.reset(parsed));
    setRiskState((prev) => ({
      ...prev,
      armed: false,
      dailyLossLocked: false,
      hwmProfitLocked: false,
      dailyTargetReached: false,
      peakDailyProfit: 0,
      hwmFloorAmount: 0,
      consecutiveLosses: 0,
      cooldownUntilMs: 0,
      lastBlockReason: null,
    }));
    pushLog(
      'RISK',
      'BANCA',
      `Banca dedicada atualizada para ${formatMt5Currency(parsed, spec.currency)} (Teto de Capital + Paper Balance sincronizados).`
    );
  };

  // Troca rápida de modo de feed (Deriv Ao Vivo Paper | Simulador | Ponte MT5 Real)
  const handleSwitchFeedMode = (nextMode: Mt5BridgeMode) => {
    if (nextMode === 'BRIDGE_LIVE') {
      setBridgeModalOpen(true);
      return;
    }
    const nextCfg: Mt5BridgeConfig = { ...bridgeConfig, mode: nextMode };
    setBridgeConfig(nextCfg);
    adapterRef.current?.updateConfig(nextCfg);
  };

  // Troca de Ambiente (DERIV MT5 <-> B3 CVM)
  const handleSelectEnvironment = (nextEnv: Mt5Environment) => {
    if (nextEnv === environment) return;
    const envSymbols = getSymbolsForEnvironment(nextEnv);
    const defaultSym =
      nextEnv === 'DERIV_MT5'
        ? DEFAULT_DERIV_MICRO_SYMBOL
        : envSymbols[0]?.symbol || symbol;
    setEnvironment(nextEnv);
    const defaultPreset =
      nextEnv === 'DERIV_MT5' ? DERIV_MICRO_PRESETS[2] : B3_CAPITAL_PRESETS[1];
    handleSelectSymbol(defaultSym, nextEnv, defaultPreset);
  };

  // Troca de Ativo com Auto-Spec (suporta também tickers personalizados)
  const handleSelectSymbol = (
    nextSymbol: string,
    envOverride?: Mt5Environment,
    presetOverride?: BankrollPreset
  ) => {
    const cleanSym = nextSymbol.trim();
    if (!cleanSym) return;
    setSymbol(cleanSym);
    ticksWindowRef.current = [];
    lastRegimeRef.current = 'INSUFFICIENT_DATA';
    const nextSnap = adapterRef.current?.switchSymbol(
      cleanSym,
      envOverride ?? environment,
      presetOverride?.capital
    );
    if (nextSnap) {
      specRef.current = nextSnap.spec;
      setSpec(nextSnap.spec);
      setEnvironment(nextSnap.spec.environment);
      setCandles(nextSnap.candles);
      setAccount(nextSnap.account);
      setPositions([]);
      setClosedTrades([]);
      setShadowStates(shadowArenaRef.current.reset(nextSnap.account.balance));
      if (presetOverride) {
        setCapitalInput(String(presetOverride.capital));
        setRiskConfig((prev) => ({
          ...prev,
          allocatedCapital: presetOverride.capital,
          riskSizingMode: 'FIXED_AMOUNT',
          fixedRiskAmount: presetOverride.fixedRisk,
          maxDailyLossAmount: presetOverride.dailyLoss,
          dailyProfitTargetAmount: presetOverride.dailyTarget,
        }));
      }
      setRiskState((prev) => ({
        ...prev,
        armed: false,
        dailyLossLocked: false,
        hwmProfitLocked: false,
        dailyTargetReached: false,
        peakDailyProfit: 0,
        hwmFloorAmount: 0,
        killSwitchTripped: false,
        consecutiveLosses: 0,
        cooldownUntilMs: 0,
        lastBlockReason: null,
      }));
      pushLog(
        'BRIDGE',
        'AUTO-SPEC',
        `Ativo alterado para ${nextSnap.spec.displayName} (${envOverride || nextSnap.spec.environment}) · Lote mín ${nextSnap.spec.volumeMin} · Passo ${nextSnap.spec.volumeStep} · Moeda ${nextSnap.spec.currency}`
      );
    }
  };

  const handleApplyCustomTicker = () => {
    const trimmed = customTickerInput.trim();
    if (!trimmed) return;
    handleSelectSymbol(trimmed, environment);
    setCustomTickerInput('');
  };

  // Execução manual com Position Sizing Institucional automático
  const handleManualOrder = async (side: OrderSide) => {
    if (!adapterRef.current || !lastTick) return;
    if (
      riskState.dailyLossLocked ||
      riskState.killSwitchTripped ||
      riskState.hwmProfitLocked ||
      riskState.dailyTargetReached
    ) {
      pushLog(
        'RISK',
        'LOCKED',
        'Desarme o Kill Switch, Daily Lock ou Trava de Lucro (Rearmar Motor) antes de enviar novas ordens.'
      );
      return;
    }

    const entryPrice = side === 'BUY' ? lastTick.ask : lastTick.bid;
    const levels = buildOrderLevels({
      side,
      entryPrice,
      regime: regime.regime === 'INSUFFICIENT_DATA' ? 'TREND_CLEAN' : regime.regime,
      atrPrice: Math.max(regime.atr14, spec.tickSize * 12),
      vwap: regime.vwap,
      keltnerMid: regime.keltnerMid,
      spec,
      config: riskConfig,
    });
    const sizing = calculatePositionSize({
      equity: account.equity,
      freeMargin: account.freeMargin,
      riskPerTradePct: riskConfig.riskPerTradePct,
      entryPrice,
      stopLossPrice: levels.stopLoss,
      spec,
      allocatedCapitalCap: riskConfig.allocatedCapital,
      riskSizingMode: riskConfig.riskSizingMode,
      fixedRiskAmount: riskConfig.fixedRiskAmount,
      blockIfMinLotExceedsRisk: riskConfig.blockIfMinLotExceedsRisk,
      maxMinLotOvershootFactor: riskConfig.maxMinLotOvershootFactor,
    });

    if (!sizing.feasible) {
      pushLog('RISK', 'MICRO-GUARD', `Ordem manual ${side} bloqueada: ${sizing.reason}`);
      return;
    }

    const res = await adapterRef.current.placeOrder({
      clientOrderId: `manual-${riskConfig.magicNumber}-${Date.now()}-${side}`,
      magicNumber: riskConfig.magicNumber,
      symbol: spec.symbol,
      side,
      volume: sizing.volume,
      stopLoss: levels.stopLoss,
      takeProfit: levels.takeProfit,
      comment: 'OMNI_MANUAL',
      regimeAtEntry: regime.regime,
      strategyTag: 'MANUAL_EXEC',
    });

    if (res.ok) {
      pushLog(
        'EXEC',
        `MANUAL ${side}`,
        `Ordem manual #${res.ticket} ${side} ${formatMt5Volume(sizing.volume, spec)} ${spec.symbol} @ ${formatMt5Price(res.executedPrice ?? entryPrice, spec)} | Risco ${formatMt5Currency(sizing.riskAmount, spec.currency)} | SL ${formatMt5Price(levels.stopLoss, spec)} | TP ${formatMt5Price(levels.takeProfit, spec)} (${res.latencyMs}ms)`
      );
    } else {
      pushLog('RISK', 'REJECTED', res.error || 'Falha ao enviar ordem manual.');
    }
  };

  // Toggle Armar / Desarmar Robô
  const handleToggleArm = () => {
    if (
      riskState.killSwitchTripped ||
      riskState.dailyLossLocked ||
      riskState.hwmProfitLocked ||
      riskState.dailyTargetReached
    ) {
      setRiskState((prev) => ({
        ...prev,
        killSwitchTripped: false,
        dailyLossLocked: false,
        hwmProfitLocked: false,
        dailyTargetReached: false,
        peakDailyProfit: 0,
        hwmFloorAmount: 0,
        consecutiveLosses: 0,
        cooldownUntilMs: 0,
        lastBlockReason: null,
        armed: true,
      }));
      pushLog('RISK', 'REARMED', 'Travas rearmadas pelo operador. Motor autônomo ARMADO.');
      return;
    }

    const nextArmed = !riskState.armed;
    setRiskState((prev) => ({ ...prev, armed: nextArmed }));
    const riskDesc =
      riskConfig.riskSizingMode === 'FIXED_AMOUNT'
        ? `${formatMt5Currency(riskConfig.fixedRiskAmount, spec.currency)} fixo/trade`
        : `${riskConfig.riskPerTradePct}% da banca/trade`;
    pushLog(
      'RISK',
      nextArmed ? 'ARMED' : 'STANDBY',
      nextArmed
        ? `Motor autônomo ARMADO em ${spec.symbol} (Banca ${formatMt5Currency(riskConfig.allocatedCapital, spec.currency)} · Risco ${riskDesc} · Magic ${riskConfig.magicNumber}).`
        : 'Motor autônomo desarmado. Posições abertas seguem monitoradas para Break-Even e Trailing.'
    );
  };

  // KILL SWITCH (POSITION_CLOSE_ALL + Trava imediata)
  const handleKillSwitch = async () => {
    setRiskState((prev) => ({
      ...prev,
      armed: false,
      killSwitchTripped: true,
      lastBlockReason: 'Kill Switch manual acionado (POSITION_CLOSE_ALL).',
    }));
    const closedCount = (await adapterRef.current?.closeAllPositions('KILL_SWITCH')) || 0;
    pushLog(
      'RISK',
      'KILL SWITCH',
      `KILL SWITCH ACIONADO · ${closedCount} posição(ões) encerrada(s) a mercado (POSITION_CLOSE_ALL) · Robô bloqueado.`
    );
  };

  // Promove variante vencedora da Arena Shadow para o motor principal
  const handlePromoteShadowVariant = (variant: ShadowVariantConfig) => {
    setRiskConfig((prev) => ({
      ...prev,
      erTrendThreshold: variant.erTrendThreshold,
      erRangeThreshold: variant.erRangeThreshold,
      atrSlMultiplier: variant.atrSlMultiplier,
      atrTpMultiplier: variant.atrTpMultiplier,
      breakEvenAtR: variant.breakEvenAtR,
      trailingAtrMultiplier: variant.trailingAtrMultiplier,
      riskPerTradePct: variant.riskPerTradePct,
    }));
    pushLog(
      'SHADOW',
      'PROMOTED',
      `Parâmetros do modelo "${variant.name}" promovidos para o motor principal (ER>${variant.erTrendThreshold}, SL ${variant.atrSlMultiplier}x ATR, TP ${variant.atrTpMultiplier}x ATR, BE ${variant.breakEvenAtR}R).`
    );
  };

  const handleExportLogs = () => {
    const payload = {
      suite: 'Apex MT5 Omni-Desk v9.1',
      exportedAt: new Date().toISOString(),
      environment,
      symbol: spec.symbol,
      bridgeMode: bridgeConfig.mode,
      account,
      riskConfig,
      closedTrades,
      shadowStates,
      logs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-mt5-omni-v9.1-${spec.symbol.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // Cálculo ao vivo do próximo lote pelo Position Sizer (incluindo Trava Micro)
  const liveSizingPreview = useMemo(() => {
    const refPrice = lastTick?.ask || spec.basePrice;
    const estAtr = Math.max(regime.atr14, spec.tickSize * 12);
    const estSl = refPrice - estAtr * riskConfig.atrSlMultiplier;
    return calculatePositionSize({
      equity: account.equity,
      freeMargin: account.freeMargin,
      riskPerTradePct: riskConfig.riskPerTradePct,
      entryPrice: refPrice,
      stopLossPrice: estSl,
      spec,
      allocatedCapitalCap: riskConfig.allocatedCapital,
      riskSizingMode: riskConfig.riskSizingMode,
      fixedRiskAmount: riskConfig.fixedRiskAmount,
      blockIfMinLotExceedsRisk: riskConfig.blockIfMinLotExceedsRisk,
      maxMinLotOvershootFactor: riskConfig.maxMinLotOvershootFactor,
    });
  }, [
    lastTick,
    spec,
    regime.atr14,
    riskConfig.atrSlMultiplier,
    riskConfig.riskPerTradePct,
    riskConfig.allocatedCapital,
    riskConfig.riskSizingMode,
    riskConfig.fixedRiskAmount,
    riskConfig.blockIfMinLotExceedsRisk,
    riskConfig.maxMinLotOvershootFactor,
    account.equity,
    account.freeMargin,
  ]);

  // Estatísticas da sessão fechada
  const sessionStats = useMemo(() => {
    const total = closedTrades.length;
    const wins = closedTrades.filter((t) => t.realizedPnl >= 0);
    const losses = closedTrades.filter((t) => t.realizedPnl < 0);
    const grossProfit = wins.reduce((acc, t) => acc + t.realizedPnl, 0);
    const grossLoss = losses.reduce((acc, t) => acc + Math.abs(t.realizedPnl), 0);
    const netPnl = closedTrades.reduce((acc, t) => acc + t.realizedPnl, 0);
    const avgR =
      total > 0 ? closedTrades.reduce((acc, t) => acc + t.rMultiple, 0) / total : 0;
    const pf = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;
    return {
      total,
      winRate: total > 0 ? (wins.length / total) * 100 : 0,
      netPnl,
      avgR,
      pf,
    };
  }, [closedTrades]);

  const envSymbols = useMemo(() => getSymbolsForEnvironment(environment), [environment]);
  const regimeUi = getRegimePresentation(regime.regime);
  const shadowLeader = useMemo(() => shadowArenaRef.current.getRecommendedLeader(), [shadowStates]);

  const filteredLogs = useMemo(
    () => (logFilter === 'ALL' ? logs : logs.filter((l) => l.level === logFilter)),
    [logs, logFilter]
  );

  const buyPct =
    micro.buyTicks + micro.sellTicks > 0
      ? Math.round((micro.buyTicks / (micro.buyTicks + micro.sellTicks)) * 100)
      : 50;
  const sellPct = 100 - buyPct;
  const spreadRatioPct = Math.min(100, Math.round(micro.spreadToAtrRatio * 100));
  const dailyNet = account.dailyRealizedPnl + account.floatingPnl;

  const activeBankrollPresets =
    environment === 'DERIV_MT5' ? DERIV_MICRO_PRESETS : B3_CAPITAL_PRESETS;
  const anyHardLockActive =
    riskState.killSwitchTripped ||
    riskState.dailyLossLocked ||
    riskState.hwmProfitLocked ||
    riskState.dailyTargetReached;

  return (
    <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-4 space-y-4">
      {/* ================= 1. HEADER DE TELEMETRIA E COMANDO MESTRE ================= */}
      <section
        data-tip="omni-mt5-header"
        className="surface-panel p-4 space-y-3.5"
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Esquerda: Título + Status + Ambiente + Ativo + Feed */}
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="font-headline text-lg sm:text-xl font-semibold tracking-tight text-foreground">
                Apex MT5 Omni-Desk
              </h1>
              <span className="text-xs text-muted-foreground font-mono">
                v9.1 · Magic {riskConfig.magicNumber}
              </span>
              <span aria-hidden="true" className="text-muted-foreground/50">·</span>
              <span
                className={`text-xs font-medium inline-flex items-center gap-1 ${
                  bridgeStatus === 'CONNECTED' || bridgeStatus === 'LIVE_PAPER'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : bridgeStatus === 'SIMULATED'
                      ? 'text-primary'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                <Radio className="h-3 w-3 shrink-0" />
                {bridgeStatus === 'CONNECTED'
                  ? 'Ponte MT5 Real'
                  : bridgeStatus === 'LIVE_PAPER'
                    ? 'Deriv.com Ao Vivo (Paper)'
                    : bridgeStatus === 'SIMULATED'
                      ? 'Simulador Offline'
                      : bridgeStatus === 'CONNECTING'
                        ? 'Conectando Feed'
                        : 'Feed Degradado'}
              </span>
              <span aria-hidden="true" className="text-muted-foreground/50">·</span>
              <span className="text-xs text-muted-foreground font-mono truncate">
                {account.serverName}
              </span>
            </div>

            {/* Controles de Seleção: Ambiente | Feed | Ativo | Ticker Custom | Ponte Python */}
            <div
              data-tip="omni-mt5-env-selector"
              className="flex flex-wrap items-center gap-2"
            >
              <div className="inline-flex items-center p-0.5 rounded-lg bg-muted border border-border/70">
                <button
                  type="button"
                  onClick={() => handleSelectEnvironment('DERIV_MT5')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    environment === 'DERIV_MT5'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Deriv MT5
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectEnvironment('B3_CVM')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    environment === 'B3_CVM'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  B3 / CVM
                </button>
              </div>

              <div className="inline-flex items-center p-0.5 rounded-lg bg-muted border border-border/70">
                <button
                  type="button"
                  onClick={() => handleSwitchFeedMode('DERIV_LIVE_PAPER')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    bridgeConfig.mode === 'DERIV_LIVE_PAPER'
                      ? 'bg-background text-emerald-600 dark:text-emerald-400 shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Deriv Ao Vivo (Paper)
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchFeedMode('SIMULATION')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    bridgeConfig.mode === 'SIMULATION'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Simulador
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchFeedMode('BRIDGE_LIVE')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    bridgeConfig.mode === 'BRIDGE_LIVE'
                      ? 'bg-background text-primary shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  MT5 Real (Python)
                </button>
              </div>

              <select
                aria-label="Selecionar ativo MT5"
                value={envSymbols.some((s) => s.symbol === symbol) ? symbol : envSymbols[0]?.symbol || symbol}
                onChange={(e) => handleSelectSymbol(e.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-3 text-xs font-medium text-foreground min-w-[200px]"
              >
                {envSymbols.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.displayName} ({s.currency} · Lote {s.volumeMin})
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  aria-label="Ticker MT5 personalizado"
                  value={customTickerInput}
                  onChange={(e) => setCustomTickerInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyCustomTicker();
                  }}
                  placeholder={environment === 'DERIV_MT5' ? 'Ticker (ex: EURUSDm)' : 'Contrato (ex: WINM26)'}
                  className="h-9 w-[150px] rounded-lg border border-input bg-background px-2.5 text-xs font-mono text-foreground placeholder:text-muted-foreground"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleApplyCustomTicker}
                  className="h-9 px-2.5 text-xs whitespace-nowrap"
                >
                  Usar
                </Button>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                data-tip="omni-mt5-bridge-btn"
                onClick={() => setBridgeModalOpen(true)}
                className="h-9 px-3 text-xs whitespace-nowrap"
              >
                <PlugZap className="h-3.5 w-3.5 mr-1.5 text-primary" />
                Setup Ponte Windows
              </Button>
            </div>
          </div>

          {/* Direita: Botões Mestres (Armar Robô + Kill Switch) */}
          <div
            data-tip="omni-mt5-kill-switch"
            className="flex flex-wrap items-center gap-2 shrink-0"
          >
            <Button
              type="button"
              onClick={handleToggleArm}
              className={`h-10 px-4 text-xs font-semibold whitespace-nowrap ${
                riskState.armed
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-primary hover:bg-primary/90 text-primary-foreground'
              }`}
            >
              {anyHardLockActive ? (
                <>
                  <Unlock className="h-4 w-4 mr-1.5" />
                  Rearmar Motor
                </>
              ) : riskState.armed ? (
                <>
                  <Power className="h-4 w-4 mr-1.5" />
                  Robô Armado (Desarmar)
                </>
              ) : (
                <>
                  <Power className="h-4 w-4 mr-1.5" />
                  Armar Robô
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="destructive"
              onClick={handleKillSwitch}
              className="h-10 px-4 text-xs font-semibold whitespace-nowrap"
            >
              <AlertOctagon className="h-4 w-4 mr-1.5" />
              Kill Switch (Zerar Tudo)
            </Button>
          </div>
        </div>

        {/* Faixa de Calibração Rápida de Banca Micro ($10–$100) & Risco por Trade */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-border/70">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground mr-1">
              <Wallet className="h-3.5 w-3.5 text-primary" />
              Banca:
            </span>
            {activeBankrollPresets.map((preset) => {
              const isSelected = Math.abs(riskConfig.allocatedCapital - preset.capital) < 0.01;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleApplyBankrollPreset(preset)}
                  className={`h-7 px-2.5 rounded-md border text-xs font-mono tabular-nums whitespace-nowrap transition-colors ${
                    isSelected
                      ? 'border-primary bg-primary/10 text-primary font-semibold'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            <div className="inline-flex items-center gap-1 ml-1">
              <input
                type="number"
                min="10"
                step="5"
                aria-label="Valor personalizado da banca"
                value={capitalInput}
                onChange={(e) => setCapitalInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleApplyCustomCapital();
                }}
                className="h-7 w-20 rounded-md border border-input bg-background px-2 text-xs font-mono tabular-nums text-foreground"
              />
              <button
                type="button"
                onClick={handleApplyCustomCapital}
                className="h-7 px-2.5 rounded-md border border-border bg-muted/60 hover:bg-muted text-xs font-medium text-foreground whitespace-nowrap"
              >
                Aplicar
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center p-0.5 rounded-md bg-muted border border-border/70">
              <button
                type="button"
                onClick={() =>
                  setRiskConfig((p) => ({ ...p, riskSizingMode: 'FIXED_AMOUNT' }))
                }
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                  riskConfig.riskSizingMode === 'FIXED_AMOUNT'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Risco Fixo ({spec.currency === 'BRL' ? 'R$' : '$'})
              </button>
              <button
                type="button"
                onClick={() =>
                  setRiskConfig((p) => ({ ...p, riskSizingMode: 'PERCENT_EQUITY' }))
                }
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                  riskConfig.riskSizingMode === 'PERCENT_EQUITY'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                % Banca
              </button>
            </div>

            {riskConfig.riskSizingMode === 'FIXED_AMOUNT' ? (
              <label className="inline-flex items-center gap-1 font-mono tabular-nums">
                <span className="text-muted-foreground font-sans">Risco/Trade:</span>
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  value={riskConfig.fixedRiskAmount}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      fixedRiskAmount: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs font-mono text-foreground"
                />
              </label>
            ) : (
              <label className="inline-flex items-center gap-1 font-mono tabular-nums">
                <span className="text-muted-foreground font-sans">Risco:</span>
                <input
                  type="number"
                  min="0.5"
                  max="10"
                  step="0.5"
                  value={riskConfig.riskPerTradePct}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      riskPerTradePct: Math.max(0.5, Math.min(10, Number(e.target.value) || 2)),
                    }))
                  }
                  className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs font-mono text-foreground"
                />
                <span className="text-muted-foreground">%</span>
              </label>
            )}

            <span aria-hidden="true" className="text-muted-foreground/40">·</span>
            <span
              className={`font-mono tabular-nums font-medium ${
                liveSizingPreview.compatibility === 'OPTIMAL'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : liveSizingPreview.compatibility === 'CAUTION'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {liveSizingPreview.compatibility === 'OPTIMAL'
                ? `Compatível · Lote mín ${formatMt5Currency(liveSizingPreview.minLotRiskAmount, spec.currency)}`
                : liveSizingPreview.compatibility === 'CAUTION'
                  ? `Atenção · Lote mín ${formatMt5Currency(liveSizingPreview.minLotRiskAmount, spec.currency)}`
                  : `Trava Micro · Lote mín ${formatMt5Currency(liveSizingPreview.minLotRiskAmount, spec.currency)}`}
            </span>
          </div>
        </div>

        {/* Faixa de Telemetria da Conta (6 colunas planas com divisores hairline) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-border/70 rounded-lg overflow-hidden border border-border/70">
          <div className="bg-background/90 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">Balance</p>
            <p className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-foreground">
              {formatMt5Currency(account.balance, spec.currency)}
            </p>
          </div>
          <div className="bg-background/90 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">
              Equity · Teto {formatMt5Currency(riskConfig.allocatedCapital, spec.currency)}
            </p>
            <p className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-foreground">
              {formatMt5Currency(account.equity, spec.currency)}
            </p>
          </div>
          <div className="bg-background/90 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">Lucro Flutuante</p>
            <p
              className={`mt-0.5 text-sm font-semibold font-mono tabular-nums ${
                account.floatingPnl > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : account.floatingPnl < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-foreground'
              }`}
            >
              {account.floatingPnl >= 0 ? '+' : ''}
              {formatMt5Currency(account.floatingPnl, spec.currency)}
            </p>
          </div>
          <div className="bg-background/90 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">
              Margem Livre · Nível
            </p>
            <p className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-foreground truncate">
              {formatMt5Currency(account.freeMargin, spec.currency)}{' '}
              <span className="text-[11px] font-normal text-muted-foreground">
                {account.marginLevelPct > 0 ? `${Math.round(account.marginLevelPct)}%` : '∞'}
              </span>
            </p>
          </div>
          <div className="bg-background/90 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground">Spread · Ping Feed</p>
            <p className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-foreground">
              {micro.spreadPoints} pts{' '}
              <span className="text-xs font-normal text-muted-foreground">
                · {account.pingMs} ms
              </span>
            </p>
          </div>
          <div className="bg-background/90 px-3 py-2.5">
            <p className="text-[11px] text-muted-foreground truncate">
              PnL Diário ·{' '}
              {riskState.hwmFloorAmount > 0
                ? `HWM +${formatMt5Currency(riskState.hwmFloorAmount, spec.currency)}`
                : `Stop -${formatMt5Currency(riskConfig.maxDailyLossAmount, spec.currency)}`}
            </p>
            <p
              className={`mt-0.5 text-sm font-semibold font-mono tabular-nums ${
                dailyNet > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : dailyNet < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-foreground'
              }`}
            >
              {dailyNet >= 0 ? '+' : ''}
              {formatMt5Currency(dailyNet, spec.currency)}
              {riskConfig.dailyProfitTargetAmount > 0 && (
                <span className="text-[11px] font-normal text-muted-foreground">
                  {' '}
                  / +{formatMt5Currency(riskConfig.dailyProfitTargetAmount, spec.currency)}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Alerta explícito se alguma trava de governança, Trava Micro ou aviso de feed estiver ativo */}
        {(anyHardLockActive ||
          !micro.sessionOpen ||
          regime.cooldownRemainingSec > 0 ||
          liveSizingPreview.minLotOvershootBlocked ||
          bridgeStatus === 'DEGRADED') && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              riskState.dailyTargetReached || riskState.hwmProfitLocked
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {riskState.dailyTargetReached
                  ? `Meta de lucro diário atingida (+${formatMt5Currency(riskConfig.dailyProfitTargetAmount, spec.currency)}). Lucro protegido — clique em Rearmar Motor apenas se quiser nova sessão.`
                  : riskState.hwmProfitLocked
                    ? `Trava HWM (${riskConfig.hwmRetentionPct}%) protegeu seu lucro após pico de ${formatMt5Currency(riskState.peakDailyProfit, spec.currency)}.`
                    : riskState.killSwitchTripped
                      ? 'Kill Switch acionado: novas ordens bloqueadas até você clicar em Rearmar Motor.'
                      : riskState.dailyLossLocked
                        ? `Daily Max Drawdown Lock atingido (${formatMt5Currency(riskState.dailyDrawdownAmount, spec.currency)}).`
                        : bridgeStatus === 'DEGRADED'
                          ? bridgeNote
                          : liveSizingPreview.minLotOvershootBlocked
                            ? liveSizingPreview.reason
                            : !micro.sessionOpen
                              ? micro.sessionBlockReason || 'Pregão B3 fechado.'
                              : `Cooldown ativo após sequência de stops ou spike (${regime.cooldownRemainingSec}s restantes).`}
              </span>
            </div>
            {!micro.sessionOpen && spec.environment === 'B3_CVM' && (
              <button
                type="button"
                onClick={() =>
                  setRiskConfig((prev) => ({ ...prev, enableB3SessionGuard: false }))
                }
                className="text-xs font-semibold underline whitespace-nowrap"
              >
                Liberar Override Lab B3
              </button>
            )}
            {liveSizingPreview.minLotOvershootBlocked &&
              spec.environment === 'DERIV_MT5' &&
              spec.symbol !== 'Volatility 10 (1s) Index' && (
                <button
                  type="button"
                  onClick={() => handleSelectSymbol('Volatility 10 (1s) Index', 'DERIV_MT5')}
                  className="text-xs font-semibold underline whitespace-nowrap"
                >
                  Ir para Volatility 10 (1s) Micro
                </button>
              )}
          </div>
        )}
      </section>

      {/* ================= 2. PAINEL CENTRAL: GRÁFICO + RADAR MICROESTRUTURA ================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Esquerda (8 colunas): Gráfico de Velas + Matriz de Regime + Ordem Rápida */}
        <section
          data-tip="omni-mt5-chart"
          className="lg:col-span-8 surface-panel overflow-hidden flex flex-col"
        >
          {/* Barra superior do gráfico */}
          <div className="px-4 py-2.5 border-b border-border/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-foreground">{spec.displayName}</span>
              <span aria-hidden="true" className="text-muted-foreground/50">·</span>
              <span className={`font-semibold ${regimeUi.toneClass}`}>{regimeUi.label}</span>
              <span aria-hidden="true" className="text-muted-foreground/50">·</span>
              <span className="text-muted-foreground truncate max-w-[260px]">
                {regime.activeStrategyName}
              </span>
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-muted/70 border border-border/60">
              <button
                type="button"
                onClick={() => setShowVwap((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                  showVwap
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                VWAP
              </button>
              <button
                type="button"
                onClick={() => setShowKeltner((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                  showKeltner
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Keltner
              </button>
              <button
                type="button"
                onClick={() => setShowBreakoutBounds((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                  showBreakoutBounds
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Breakout
              </button>
            </div>
          </div>

          {/* Gráfico SVG Interativo */}
          <div className="flex-1">
            <OmniCandleChart
              candles={candles}
              positions={positions}
              lastTick={lastTick}
              regime={regime}
              spec={spec}
              showVwap={showVwap}
              showKeltner={showKeltner}
              showBreakoutBounds={showBreakoutBounds}
            />
          </div>

          {/* Faixa inferior do Gráfico: Métricas do Cérebro Quantitativo + Boleta Rápida */}
          <div className="px-4 py-3 border-t border-border/80 bg-muted/20 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
              <div>
                <span className="block text-[11px] font-sans text-muted-foreground">
                  Kaufman ER (10)
                </span>
                <span className={`font-semibold ${regimeUi.toneClass}`}>
                  {regime.kaufmanEr.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="block text-[11px] font-sans text-muted-foreground">
                  Wilder ATR (14)
                </span>
                <span className="font-semibold text-foreground">
                  {formatMt5Price(regime.atr14, spec)}
                </span>
              </div>
              <div>
                <span className="block text-[11px] font-sans text-muted-foreground">
                  Z-Score Preço
                </span>
                <span
                  className={`font-semibold ${
                    Math.abs(regime.priceZScore) > riskConfig.spikeZThreshold
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-foreground'
                  }`}
                >
                  {regime.priceZScore >= 0 ? '+' : ''}
                  {regime.priceZScore.toFixed(2)}σ
                </span>
              </div>
              <div>
                <span className="block text-[11px] font-sans text-muted-foreground">
                  Z-Score ATR
                </span>
                <span className="font-semibold text-foreground">
                  {regime.atrZScore >= 0 ? '+' : ''}
                  {regime.atrZScore.toFixed(2)}σ
                </span>
              </div>
              <div>
                <span className="block text-[11px] font-sans text-muted-foreground">
                  Lote Auto-Sizer
                </span>
                <span className="font-semibold text-primary">
                  {formatMt5Volume(liveSizingPreview.volume, spec)}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-border/60">
              <p className="text-[11.5px] text-muted-foreground leading-snug">
                {regime.evaluationReason}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleManualOrder('BUY')}
                  className="h-8 px-3 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                >
                  <ArrowUpRight className="h-3.5 w-3.5 mr-1" />
                  Compra {formatMt5Volume(liveSizingPreview.volume, spec)}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleManualOrder('SELL')}
                  className="h-8 px-3 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white whitespace-nowrap"
                >
                  <ArrowDownRight className="h-3.5 w-3.5 mr-1" />
                  Venda {formatMt5Volume(liveSizingPreview.volume, spec)}
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Direita (4 colunas): Microstructure & Order Flow Radar + Auto-Spec */}
        <section
          data-tip="omni-mt5-orderflow"
          className="lg:col-span-4 surface-panel p-4 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Activity className="h-4 w-4 text-primary" />
                Radar de Microestrutura (Sub-Vela)
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                {micro.ticksPerSecond.toFixed(1)} ticks/s
              </span>
            </div>

            {/* Cotações Bid / Ask ao vivo */}
            <div className="grid grid-cols-2 gap-px bg-border/70 rounded-lg overflow-hidden border border-border/70">
              <div className="bg-background px-3 py-2.5">
                <span className="block text-[11px] text-muted-foreground">BID (Venda)</span>
                <span className="mt-0.5 block text-base font-semibold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                  {lastTick ? formatMt5Price(lastTick.bid, spec) : '—'}
                </span>
              </div>
              <div className="bg-background px-3 py-2.5">
                <span className="block text-[11px] text-muted-foreground">ASK (Compra)</span>
                <span className="mt-0.5 block text-base font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {lastTick ? formatMt5Price(lastTick.ask, spec) : '—'}
                </span>
              </div>
            </div>

            {/* Tick Imbalance & Aggression Delta */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  Tick Imbalance & Aggression Delta
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    micro.tickImbalanceRatio > 0.1
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : micro.tickImbalanceRatio < -0.1
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-muted-foreground'
                  }`}
                >
                  {micro.tickImbalanceRatio >= 0 ? '+' : ''}
                  {(micro.tickImbalanceRatio * 100).toFixed(0)}%
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full overflow-hidden bg-muted flex">
                <div
                  className="bg-emerald-500 transition-all duration-150"
                  style={{ width: `${buyPct}%` }}
                />
                <div
                  className="bg-rose-500 transition-all duration-150"
                  style={{ width: `${sellPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-muted-foreground">
                <span>
                  Compra: {micro.buyTicks} ({Math.round(micro.buyVolume)} vol)
                </span>
                <span>
                  Delta: {micro.aggressionDelta >= 0 ? '+' : ''}
                  {Math.round(micro.aggressionDelta)}
                </span>
                <span>
                  Venda: {micro.sellTicks} ({Math.round(micro.sellVolume)} vol)
                </span>
              </div>
            </div>

            {/* Spread-to-ATR Efficiency Ratio */}
            <div className="space-y-2 pt-3 border-t border-border/70">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  Spread-to-ATR Efficiency Ratio
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    micro.spreadBlocked
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {(micro.spreadToAtrRatio * 100).toFixed(1)}% ·{' '}
                  {micro.spreadBlocked ? 'Bloqueado' : 'Liberado'}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    micro.spreadBlocked ? 'bg-rose-500' : 'bg-primary'
                  }`}
                  style={{ width: `${Math.min(100, spreadRatioPct * 2)}%` }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground font-mono tabular-nums">
                Spread {micro.spreadPoints} pts ({formatMt5Price(micro.spreadPrice, spec)}) / ATR{' '}
                {formatMt5Price(micro.atrPrice, spec)} · Teto{' '}
                {Math.round(riskConfig.maxSpreadToAtrRatio * 100)}%
              </p>
            </div>
          </div>

          {/* Normalizador de Contratos (Auto-Spec) */}
          <div className="pt-3 border-t border-border/70 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Normalizador Auto-Spec
              </span>
              <span
                className={`text-[11px] font-medium ${
                  micro.sessionOpen
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {micro.sessionStatusLabel}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11.5px] font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="font-sans text-muted-foreground">Lote Mín/Passo</span>
                <span className="text-foreground">
                  {spec.volumeMin} / {spec.volumeStep}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-muted-foreground">Tick / Valor</span>
                <span className="text-foreground">
                  {spec.tickSize} · {formatMt5Currency(spec.tickValue, spec.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-muted-foreground">Classe</span>
                <span className="text-foreground">{spec.assetClass}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-muted-foreground">Risco Estimado</span>
                <span className="text-foreground">
                  {formatMt5Currency(liveSizingPreview.riskAmount, spec.currency)}
                </span>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {spec.description}
            </p>
          </div>
        </section>
      </div>

      {/* ================= 3. WORKSPACE INFERIOR EM ABAS INSTITUCIONAIS ================= */}
      <section data-tip="omni-mt5-tabs" className="surface-panel overflow-hidden">
        <div className="px-4 py-2.5 border-b border-border/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-muted/70 border border-border/60">
            {(
              [
                { id: 'positions', label: `Posições & Histórico (${positions.length})` },
                { id: 'shadow', label: 'Arena Shadow (3 Modelos)' },
                { id: 'risk', label: 'Governança de Risco' },
                { id: 'logs', label: `Matriz de Decisão (${logs.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  activeTab === tab.id
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-muted-foreground">
            <span>Trades: {sessionStats.total}</span>
            <span aria-hidden="true">·</span>
            <span>Win: {sessionStats.winRate.toFixed(0)}%</span>
            <span aria-hidden="true">·</span>
            <span>PF: {sessionStats.pf.toFixed(2)}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                sessionStats.avgR >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }
            >
              E(R): {sessionStats.avgR >= 0 ? '+' : ''}
              {sessionStats.avgR.toFixed(2)}R
            </span>
          </div>
        </div>

        {/* ---------- ABA 1: POSIÇÕES ABERTAS & HISTÓRICO ---------- */}
        {activeTab === 'positions' && (
          <div className="p-4 space-y-5">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">
                Posições Abertas no Terminal MT5
              </h3>
              {positions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border py-6 px-4 text-center space-y-1.5">
                  <p className="text-xs font-medium text-foreground">
                    Nenhuma posição aberta em {spec.displayName}.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Clique em Armar Robô para execução autônoma por regime ou use os botões Compra / Venda abaixo do gráfico para testar Position Sizing e Break-Even 1R.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground text-left">
                        <th className="py-2 pr-3 font-sans font-medium">Ticket</th>
                        <th className="py-2 pr-3 font-sans font-medium">Lado</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Volume</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Entrada</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Atual</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Stop Loss</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Take Profit</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Múltiplo R</th>
                        <th className="py-2 pr-3 font-sans font-medium">Proteção</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Flutuante</th>
                        <th className="py-2 font-sans font-medium text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {positions.map((pos) => (
                        <tr key={pos.ticket} className="hover:bg-muted/30">
                          <td className="py-2.5 pr-3 text-foreground">
                            #{pos.ticket}
                            <span className="block text-[10px] text-muted-foreground">
                              {pos.strategyTag}
                            </span>
                          </td>
                          <td
                            className={`py-2.5 pr-3 font-semibold ${
                              pos.side === 'BUY'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {pos.side}
                          </td>
                          <td className="py-2.5 pr-3 text-right">
                            {formatMt5Volume(pos.volume, spec)}
                          </td>
                          <td className="py-2.5 pr-3 text-right">
                            {formatMt5Price(pos.openPrice, spec)}
                          </td>
                          <td className="py-2.5 pr-3 text-right">
                            {formatMt5Price(pos.currentPrice, spec)}
                          </td>
                          <td className="py-2.5 pr-3 text-right text-rose-600 dark:text-rose-400">
                            {formatMt5Price(pos.stopLoss, spec)}
                          </td>
                          <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">
                            {formatMt5Price(pos.takeProfit, spec)}
                          </td>
                          <td
                            className={`py-2.5 pr-3 text-right font-semibold ${
                              pos.rMultiple >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {pos.rMultiple >= 0 ? '+' : ''}
                            {pos.rMultiple.toFixed(2)}R
                          </td>
                          <td className="py-2.5 pr-3 font-sans text-muted-foreground">
                            {pos.trailingUpdates > 0
                              ? `Trailing (${pos.trailingUpdates}x)`
                              : pos.breakEvenArmed
                                ? 'Break-Even 1R'
                                : 'Stop Inicial'}
                          </td>
                          <td
                            className={`py-2.5 pr-3 text-right font-semibold ${
                              pos.unrealizedPnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {pos.unrealizedPnl >= 0 ? '+' : ''}
                            {formatMt5Currency(pos.unrealizedPnl, spec.currency)}
                          </td>
                          <td className="py-2.5 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                void adapterRef.current?.closePosition(pos.ticket, 'MANUAL')
                              }
                              className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-500/10 whitespace-nowrap"
                            >
                              <X className="h-3.5 w-3.5 mr-1" />
                              Fechar
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Histórico de Operações Encerradas */}
            {closedTrades.length > 0 && (
              <div className="space-y-2 pt-4 border-t border-border/70">
                <h3 className="text-xs font-semibold text-foreground">
                  Histórico da Sessão ({closedTrades.length})
                </h3>
                <div className="overflow-x-auto max-h-[240px]">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground text-left">
                        <th className="py-2 pr-3 font-sans font-medium">Hora</th>
                        <th className="py-2 pr-3 font-sans font-medium">Ticket</th>
                        <th className="py-2 pr-3 font-sans font-medium">Lado</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Vol</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">Entrada → Saída</th>
                        <th className="py-2 pr-3 font-sans font-medium">Motivo</th>
                        <th className="py-2 pr-3 font-sans font-medium text-right">R</th>
                        <th className="py-2 font-sans font-medium text-right">Realizado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {closedTrades.map((t) => (
                        <tr key={`${t.ticket}-${t.closeTime}`} className="hover:bg-muted/25">
                          <td className="py-2 pr-3 text-muted-foreground">
                            {formatClock(t.closeTime)}
                          </td>
                          <td className="py-2 pr-3">#{t.ticket}</td>
                          <td
                            className={`py-2 pr-3 font-semibold ${
                              t.side === 'BUY'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {t.side}
                          </td>
                          <td className="py-2 pr-3 text-right">
                            {formatMt5Volume(t.volume, spec)}
                          </td>
                          <td className="py-2 pr-3 text-right">
                            {formatMt5Price(t.openPrice, spec)} → {formatMt5Price(t.closePrice, spec)}
                          </td>
                          <td className="py-2 pr-3 font-sans text-muted-foreground">
                            {t.exitReason}
                          </td>
                          <td
                            className={`py-2 pr-3 text-right ${
                              t.rMultiple >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {t.rMultiple >= 0 ? '+' : ''}
                            {t.rMultiple.toFixed(2)}R
                          </td>
                          <td
                            className={`py-2 text-right font-semibold ${
                              t.realizedPnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {t.realizedPnl >= 0 ? '+' : ''}
                            {formatMt5Currency(t.realizedPnl, spec.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---------- ABA 2: ARENA COMPETITIVA SHADOW (3 VARIANTES) ---------- */}
        {activeTab === 'shadow' && (
          <div data-tip="omni-mt5-shadow-arena" className="p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Arena Shadow Local (Paper Trading Paralelo em Memória)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Três perfis quantitativos competem em tempo real no mesmo fluxo de ticks antes de você promover os parâmetros vencedores para a execução MT5.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setShadowStates(shadowArenaRef.current.reset(account.balance))
                }
                className="h-8 px-3 text-xs whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Resetar Arena
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {shadowStates.map((variant) => {
                const isLeader = shadowLeader?.id === variant.config.id;
                return (
                  <div
                    key={variant.config.id}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                      isLeader
                        ? 'border-primary/60 bg-primary/[0.04]'
                        : 'border-border bg-background/60'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                            {isLeader && <Trophy className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
                            {variant.config.name}
                          </h4>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {variant.config.tagline}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-y-2 gap-x-3 pt-2 border-t border-border/60 text-xs font-mono tabular-nums">
                        <div>
                          <span className="block text-[11px] font-sans text-muted-foreground">
                            PnL Líquido
                          </span>
                          <span
                            className={`font-semibold ${
                              variant.netPnl > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : variant.netPnl < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-foreground'
                            }`}
                          >
                            {variant.netPnl >= 0 ? '+' : ''}
                            {formatMt5Currency(variant.netPnl, spec.currency)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] font-sans text-muted-foreground">
                            Expectância / PF
                          </span>
                          <span className="font-semibold text-foreground">
                            {variant.expectancyR >= 0 ? '+' : ''}
                            {variant.expectancyR.toFixed(2)}R · PF {variant.profitFactor.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] font-sans text-muted-foreground">
                            Win Rate · Trades
                          </span>
                          <span className="text-foreground">
                            {variant.winRatePct.toFixed(0)}% ({variant.tradesCount})
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] font-sans text-muted-foreground">
                            Max Drawdown
                          </span>
                          <span className="text-rose-600 dark:text-rose-400">
                            -{formatMt5Currency(variant.maxDrawdown, spec.currency)}
                          </span>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-border/60 text-[11px] font-mono text-muted-foreground space-y-1">
                        <div>
                          ER Tendência &gt; {variant.config.erTrendThreshold} · SL{' '}
                          {variant.config.atrSlMultiplier}x · TP {variant.config.atrTpMultiplier}x ·
                          BE {variant.config.breakEvenAtR}R
                        </div>
                        <div className="text-foreground truncate">
                          {variant.openPosition
                            ? `Posição Shadow: ${variant.openPosition.side} @ ${formatMt5Price(variant.openPosition.entryPrice, spec)}`
                            : variant.lastActionNote}
                        </div>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant={isLeader ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => handlePromoteShadowVariant(variant.config)}
                      className="w-full h-8 text-xs whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                      Promover para Execução MT5
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ---------- ABA 3: GOVERNANÇA DE RISCO & CALIBRAÇÃO MICRO ---------- */}
        {activeTab === 'risk' && (
          <div data-tip="omni-mt5-risk-governor" className="p-4 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">
                  Institutional Risk & Micro-Account Governor (v9.1)
                </h3>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setRiskConfig(DEFAULT_RISK_CONFIG);
                  setCapitalInput(String(DEFAULT_RISK_CONFIG.allocatedCapital));
                  const acc = adapterRef.current?.setPaperCapital(DEFAULT_RISK_CONFIG.allocatedCapital);
                  if (acc) setAccount(acc);
                }}
                className="h-8 px-3 text-xs whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Restaurar Padrão Micro ($50 / $1)
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  Banca Dedicada / Teto ({spec.currency})
                </span>
                <input
                  type="number"
                  step="5"
                  min="10"
                  value={riskConfig.allocatedCapital}
                  onChange={(e) => {
                    const val = Math.max(10, Number(e.target.value) || 50);
                    setCapitalInput(String(val));
                    setRiskConfig((p) => ({ ...p, allocatedCapital: val }));
                  }}
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  Risco Fixo por Trade ({spec.currency}, mín 1)
                </span>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  value={riskConfig.fixedRiskAmount}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      fixedRiskAmount: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  Daily Max Drawdown Lock ({spec.currency})
                </span>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={riskConfig.maxDailyLossAmount}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      maxDailyLossAmount: Math.max(1, Number(e.target.value) || 5),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  Meta de Lucro Diário ({spec.currency} · 0 = off)
                </span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={riskConfig.dailyProfitTargetAmount}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      dailyProfitTargetAmount: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Risco % (Modo Percentual)</span>
                <input
                  type="number"
                  step="0.25"
                  min="0.25"
                  max="10"
                  value={riskConfig.riskPerTradePct}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      riskPerTradePct: Math.max(0.25, Math.min(10, Number(e.target.value) || 2)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">HWM Retenção Lucro (%)</span>
                <input
                  type="number"
                  step="5"
                  min="20"
                  max="90"
                  value={riskConfig.hwmRetentionPct}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      hwmRetentionPct: Math.max(20, Math.min(90, Number(e.target.value) || 50)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Stops Seguidos p/ Cooldown</span>
                <input
                  type="number"
                  min="1"
                  max="10"
                  value={riskConfig.consecutiveLossLimit}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      consecutiveLossLimit: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Duração do Cooldown (min)</span>
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={riskConfig.cooldownMinutes}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      cooldownMinutes: Math.max(1, Math.min(120, Number(e.target.value) || 10)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Teto Spread / ATR (fração)</span>
                <input
                  type="number"
                  step="0.02"
                  min="0.05"
                  max="0.6"
                  value={riskConfig.maxSpreadToAtrRatio}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      maxSpreadToAtrRatio: Math.max(0.05, Math.min(0.6, Number(e.target.value) || 0.24)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Kaufman ER Tendência (&gt;)</span>
                <input
                  type="number"
                  step="0.02"
                  min="0.4"
                  max="0.9"
                  value={riskConfig.erTrendThreshold}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      erTrendThreshold: Math.max(0.4, Math.min(0.9, Number(e.target.value) || 0.6)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Kaufman ER Reversão (&lt;)</span>
                <input
                  type="number"
                  step="0.02"
                  min="0.1"
                  max="0.45"
                  value={riskConfig.erRangeThreshold}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      erRangeThreshold: Math.max(0.1, Math.min(0.45, Number(e.target.value) || 0.3)),
                    }))
                  }
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 font-mono text-foreground"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Gatilho Break-Even (R) · Trailing ATR</span>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="3"
                    value={riskConfig.breakEvenAtR}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        breakEvenAtR: Math.max(0.5, Math.min(3, Number(e.target.value) || 1.0)),
                      }))
                    }
                    className="w-full h-9 rounded-lg border border-input bg-background px-2.5 font-mono text-foreground"
                    title="Break-Even em múltiplos de R"
                  />
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="3"
                    value={riskConfig.trailingAtrMultiplier}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        trailingAtrMultiplier: Math.max(
                          0.5,
                          Math.min(3, Number(e.target.value) || 1.1)
                        ),
                      }))
                    }
                    className="w-full h-9 rounded-lg border border-input bg-background px-2.5 font-mono text-foreground"
                    title="Distância do Trailing Stop em ATR"
                  />
                </div>
              </label>
            </div>

            <div className="flex flex-col gap-3 pt-3 border-t border-border/70 text-xs">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={riskConfig.blockIfMinLotExceedsRisk}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        blockIfMinLotExceedsRisk: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  <span className="text-foreground font-medium">
                    Trava Conta Micro (bloquear se lote mínimo da corretora exceder {riskConfig.maxMinLotOvershootFactor}x o risco)
                  </span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={riskConfig.enableHwmProfitLock}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        enableHwmProfitLock: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  <span className="text-foreground font-medium">
                    Trava High-Water Mark ({riskConfig.hwmRetentionPct}% do pico diário protegido)
                  </span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={riskConfig.enableB3SessionGuard}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        enableB3SessionGuard: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  <span className="text-foreground font-medium">
                    Trava Pregão & Leilões B3/CVM
                  </span>
                </label>
              </div>

              <div className="font-mono tabular-nums text-muted-foreground">
                <ShieldAlert className="h-3.5 w-3.5 inline mr-1.5 text-primary" />
                {liveSizingPreview.reason}
              </div>
            </div>
          </div>
        )}

        {/* ---------- ABA 4: MATRIZ DE DECISÃO & LOGS ESTRUTURADOS ---------- */}
        {activeTab === 'logs' && (
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-muted/70 border border-border/60">
                {(['ALL', 'EXEC', 'REGIME', 'RISK', 'SHADOW', 'BRIDGE'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLogFilter(lvl)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                      logFilter === lvl
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {lvl === 'ALL' ? 'Todos' : lvl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLogsPaused((p) => !p)}
                  className="h-8 px-2.5 text-xs whitespace-nowrap"
                >
                  {logsPaused ? (
                    <>
                      <Play className="h-3.5 w-3.5 mr-1" />
                      Retomar
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 mr-1" />
                      Pausar
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportLogs}
                  className="h-8 px-2.5 text-xs whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 mr-1" />
                  Exportar JSON
                </Button>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-slate-950 text-slate-200 font-mono text-[11.5px] leading-relaxed p-3 max-h-[300px] overflow-y-auto space-y-1.5">
              {filteredLogs.length === 0 ? (
                <div className="text-slate-400 flex items-center gap-2 py-4 justify-center">
                  <Terminal className="h-4 w-4" />
                  Aguardando eventos da matriz de decisão...
                </div>
              ) : (
                filteredLogs.map((entry) => (
                  <div key={entry.id} className="flex items-start gap-2">
                    <span className="text-slate-500 shrink-0 tabular-nums">
                      [{formatClock(entry.timestamp)}]
                    </span>
                    <span
                      className={`shrink-0 font-semibold w-16 ${
                        entry.level === 'EXEC'
                          ? 'text-emerald-400'
                          : entry.level === 'RISK'
                            ? 'text-rose-400'
                            : entry.level === 'REGIME'
                              ? 'text-sky-400'
                              : entry.level === 'SHADOW'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                      }`}
                    >
                      {entry.level}
                    </span>
                    <span className="text-slate-100 break-words">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* Modal Setup Ponte Windows (Python MT5) */}
      <Mt5PythonBridgeModal
        open={bridgeModalOpen}
        onOpenChange={setBridgeModalOpen}
        bridgeConfig={bridgeConfig}
        onSaveAndConnect={(nextCfg) => {
          setBridgeConfig(nextCfg);
          adapterRef.current?.updateConfig(nextCfg);
        }}
        onTestHealth={(url, token) =>
          adapterRef.current
            ? adapterRef.current.testBridgeHealth(url, token)
            : Promise.resolve({
                ok: false,
                latencyMs: 0,
                detail: 'Adaptador não inicializado.',
              })
        }
      />
    </div>
  );
}
