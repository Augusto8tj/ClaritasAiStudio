'use client';

/**
 * Ponte tipada de comandos entre a Ajuda IA Claritas e a Quant Strike Suite.
 * Permite alterar variáveis diretamente no estado React, trocar abas/ativos/contas,
 * iniciar/pausar Auto-Arena ou Piloto Automático, fechar posições no scalp e
 * executar ordens diretamente em conta DEMO (em conta REAL sempre abre a
 * confirmação manual para proteger o capital).
 */

export type QuantCommandOperation =
  | 'set_params'
  | 'execute_order'
  | 'start_auto_arena'
  | 'stop_auto_arena'
  | 'start_autopilot'
  | 'stop_autopilot'
  | 'close_open_positions'
  | 'run_radar_scan'
  | 'run_backtest';

export interface QuantCommandParams {
  tab?: 'desk' | 'backtest' | 'forex' | 'radar';
  commandMode?: 'manual' | 'pilot' | 'arena';
  workspacePanel?: 'arena' | 'journal' | 'specialists' | 'signals';
  symbol?: string;
  accountType?: 'demo' | 'real';
  direction?: 'rise' | 'fall' | 'auto';
  stakeUsd?: number;
  minConfidence?: number;
  maxDailyLossUsd?: number;
  dailyProfitTargetUsd?: number;
  maxConsecutiveLosses?: number;
  maxDailyOrders?: number;
  minPayoutPct?: number;
  minEvPct?: number;
  cooldownSeconds?: number;
  windowMode?: 'auto' | 'ticks_5_10' | 'timed_15s_15m';
  contractMode?: 'auto' | 'rise_fall' | 'multiplier' | 'reset';
  preferScalpable?: boolean;
  scalpEnabled?: boolean;
  takeProfitPct?: number;
  trailingArmPct?: number;
  trailingStepPct?: number;
  maxMultiplierHoldSec?: number;
  minConsensusPct?: number;
  minQuorum?: number;
  cycleIntervalSec?: number;
  autoSwitchAsset?: boolean;
  martingaleEnabled?: boolean;
  martingaleMode?: 'soros_gale' | 'payout_exact' | 'dalembert_quant' | 'anti_martingale';
  martingaleMaxSteps?: number;
  martingaleMaxStakeUsd?: number;
  martingaleTargetMode?: 'recover_only' | 'recover_plus_base';
  martingaleScoreBoost?: number;
  martingaleCooldownMultiplier?: number;
  martingaleOnMaxSteps?: 'reset_to_base' | 'pause_session';
  martingaleRespectDailyStop?: boolean;
  resetStreak?: boolean;
  resetMartingaleCycle?: boolean;
}

export interface QuantCommandRequest {
  op: QuantCommandOperation;
  params?: QuantCommandParams;
}

export interface QuantCommandResult {
  ok: boolean;
  message: string;
}

type QuantCommandHandler = (req: QuantCommandRequest) => Promise<QuantCommandResult> | QuantCommandResult;

let activeQuantHandler: QuantCommandHandler | null = null;

export function registerQuantCommandHandler(handler: QuantCommandHandler): () => void {
  activeQuantHandler = handler;
  return () => {
    if (activeQuantHandler === handler) {
      activeQuantHandler = null;
    }
  };
}

export function isQuantBridgeMounted(): boolean {
  return activeQuantHandler !== null;
}

export async function waitForQuantBridge(timeoutMs = 7000): Promise<boolean> {
  if (activeQuantHandler) return true;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((resolve) => window.setTimeout(resolve, 140));
    if (activeQuantHandler) return true;
  }
  return false;
}

export async function dispatchQuantCommand(
  req: QuantCommandRequest
): Promise<QuantCommandResult> {
  if (!activeQuantHandler) {
    return {
      ok: false,
      message: 'A Quant Strike Suite não está aberta no momento.',
    };
  }
  try {
    return await activeQuantHandler(req);
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : 'Erro ao executar comando na Quant Strike Suite.',
    };
  }
}
