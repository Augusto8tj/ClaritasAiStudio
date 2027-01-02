// /src/lib/ajudaIaTypes.ts
// Tipos compartilhados e parser resiliente para a Ajuda IA Flutuante do Claritas
// (incluindo voz/áudio, mercado ao vivo Deriv, Balões Explicativos e Passo a Passo Roteirizado).

import { stripThinkingTags } from './nvidia-nim';
import type { QuantCommandOperation, QuantCommandParams } from './quantCommandBridge';

export interface GuidedTourStep {
  alvoId: string;
  rotaOuAba: string;
  titulo: string;
  descricao: string;
  /** Dica prática opcional de como calibrar este controle/painel. */
  dicaCalibracao?: string;
  /** Ação concreta esperada do usuário neste passo. */
  acaoEsperada?: string;
}

export interface ScriptedTourDefinition {
  id: string;
  title: string;
  subtitle: string;
  route: string;
  estimatedMinutes: number;
  level: 'Iniciante' | 'Calibração' | 'Avançado';
  steps: GuidedTourStep[];
}

export type AjudaIaAction =
  | {
      type: 'add_transaction';
      description: string;
      amount: number;
      transactionType: 'income' | 'expense';
      category: string;
      date: string;
    }
  | {
      type: 'update_transaction';
      transactionId?: string;
      matchDescription?: string;
      description?: string;
      amount?: number;
      transactionType?: 'income' | 'expense';
      category?: string;
      date?: string;
    }
  | {
      type: 'delete_transaction';
      transactionId?: string;
      matchDescription?: string;
    }
  | {
      type: 'add_goal';
      name: string;
      targetAmount: number;
      currentAmount: number;
      deadline?: string;
    }
  | {
      type: 'update_goal';
      goalId?: string;
      matchName?: string;
      name?: string;
      targetAmount?: number;
      currentAmount?: number;
      deadline?: string;
    }
  | {
      type: 'delete_goal';
      goalId?: string;
      matchName?: string;
    }
  | {
      type: 'update_budget_limit';
      category: string;
      newLimit: number;
    }
  | {
      type: 'rename_budget_category';
      oldCategory: string;
      newCategory: string;
      newLimit?: number;
    }
  | {
      type: 'delete_budget_category';
      category: string;
    }
  | {
      type: 'quant_command';
      op: QuantCommandOperation;
      params?: QuantCommandParams;
    }
  | {
      type: 'navigate';
      route: string;
      label?: string;
    }
  | {
      type: 'set_screen_field';
      field: string;
      value: string;
      fieldId?: string;
      kind?: 'input' | 'select' | 'switch' | 'slider' | 'checkbox';
    }
  | {
      type: 'click_screen_control';
      target: string;
      controlKind?: 'tab' | 'button' | 'toggle';
    };

export interface AjudaIaFinancialSnapshot {
  authenticated: boolean;
  todayIso: string;
  summary: {
    income: number;
    expenses: number;
    balance: number;
  };
  budgets: Array<{
    name: string;
    budgeted: number;
    spent: number;
  }>;
  goals: Array<{
    id?: string;
    name: string;
    currentAmount: number;
    targetAmount: number;
    deadline?: string;
  }>;
  recentTransactions: Array<{
    id?: string;
    date: string;
    type: 'income' | 'expense';
    category: string;
    description: string;
    amount: number;
  }>;
  tradingSummary?: {
    totalLogs: number;
    wins: number;
    losses: number;
    netProfitUsd: number;
    recentSymbols: string[];
  };
}

export interface AjudaIaResponsePayload {
  resposta: string;
  passosGuiados: GuidedTourStep[];
  acoes?: AjudaIaAction[];
  model: string;
  provider?: 'gemini' | 'nvidia-nim';
  supportsVision: boolean;
  visionNotice?: string;
  redactedCount?: number;
  latencyMs?: number;
  marketSnapshotUsed?: boolean;
  financialSnapshotUsed?: boolean;
}

export interface AjudaIaStatusPayload {
  configured: boolean;
  model: string;
  provider?: 'gemini' | 'nvidia-nim' | 'none';
  supportsVision: boolean;
  supportsGeminiAudio?: boolean;
  supportsFreeNeuralVoice?: boolean;
  supportsLiveMarket?: boolean;
}

export interface AjudaIaHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export function isNvidiaVisionModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  return /(vision|vlm|-vl\b|_vl\b|neva|kosmos|pixtral|internvl|llava|gemma-3|gemini-)/.test(m);
}

export function resolveAjudaIaModel(): string {
  return (
    process.env.NVIDIA_MODEL ||
    process.env.NVIDIA_NIM_MODEL ||
    'nvidia/nemotron-3.5-lightning-30b-a3b'
  ).trim();
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SENSITIVE_FIELD_RE =
  /password|passwd|senha|token|secret|api[_\s-]?key|chave|credential|bearer|private[_\s-]?key|oauth|auth[_\s-]?code|seed|mnemonic|cvv|card[_\s-]?number/i;
const BLOCKED_CONTROL_RE =
  /apagar\s+tudo|excluir\s+tudo|deletar\s+conta|excluir\s+conta|limpar\s+banco|resetar\s+tudo|confirmar\s+em\s+conta\s+real|executar\s+ordem\s+agora\s*\(\s*real\s*\)|piloto\s+autom[aá]tico\s*\(\s*real\s*\)|confirmar\s+piloto\s+real|enviar\s+ordem\s+real/i;

function sanitizeAmount(val: unknown, allowZero = false): number | null {
  const n = typeof val === 'number' ? val : Number(String(val ?? '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  if (allowZero ? n < 0 : n <= 0) return null;
  if (n > 1_000_000_000) return null;
  return Math.round(n * 100) / 100;
}

export function sanitizeAjudaIaActions(rawActions: unknown): AjudaIaAction[] {
  if (!Array.isArray(rawActions)) return [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const clean: AjudaIaAction[] = [];

  for (const item of rawActions) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const type = typeof rec.type === 'string' ? rec.type.trim() : '';

    if (type === 'add_transaction') {
      const description = typeof rec.description === 'string' ? rec.description.trim().slice(0, 120) : '';
      const amount = sanitizeAmount(rec.amount, false);
      const rawTxType = typeof rec.transactionType === 'string' ? rec.transactionType.trim().toLowerCase() : '';
      const transactionType: 'income' | 'expense' =
        rawTxType === 'income' || rawTxType === 'receita' ? 'income' : 'expense';
      const category =
        typeof rec.category === 'string' && rec.category.trim()
          ? rec.category.trim().slice(0, 48)
          : transactionType === 'income'
            ? 'Receita'
            : 'Outros';
      const rawDate = typeof rec.date === 'string' ? rec.date.trim() : '';
      const date = ISO_DATE_RE.test(rawDate) ? rawDate : todayIso;

      if (description && amount !== null) {
        clean.push({
          type: 'add_transaction',
          description,
          amount,
          transactionType,
          category,
          date,
        });
      }
    } else if (type === 'update_transaction') {
      const transactionId =
        typeof rec.transactionId === 'string' && rec.transactionId.trim()
          ? rec.transactionId.trim().slice(0, 80)
          : undefined;
      const matchDescription =
        typeof rec.matchDescription === 'string' && rec.matchDescription.trim()
          ? rec.matchDescription.trim().slice(0, 120)
          : undefined;
      const description =
        typeof rec.description === 'string' && rec.description.trim()
          ? rec.description.trim().slice(0, 120)
          : undefined;
      const amount =
        rec.amount !== undefined && rec.amount !== null ? sanitizeAmount(rec.amount, false) : null;
      const rawTxType = typeof rec.transactionType === 'string' ? rec.transactionType.trim().toLowerCase() : '';
      const transactionType =
        rawTxType === 'income' || rawTxType === 'receita'
          ? 'income'
          : rawTxType === 'expense' || rawTxType === 'despesa'
            ? 'expense'
            : undefined;
      const category =
        typeof rec.category === 'string' && rec.category.trim()
          ? rec.category.trim().slice(0, 48)
          : undefined;
      const rawDate = typeof rec.date === 'string' ? rec.date.trim() : '';
      const date = ISO_DATE_RE.test(rawDate) ? rawDate : undefined;

      if ((transactionId || matchDescription || description) && (description || amount !== null || transactionType || category || date)) {
        clean.push({
          type: 'update_transaction',
          ...(transactionId ? { transactionId } : {}),
          ...(matchDescription ? { matchDescription } : {}),
          ...(description ? { description } : {}),
          ...(amount !== null ? { amount } : {}),
          ...(transactionType ? { transactionType } : {}),
          ...(category ? { category } : {}),
          ...(date ? { date } : {}),
        });
      }
    } else if (type === 'delete_transaction') {
      const transactionId =
        typeof rec.transactionId === 'string' && rec.transactionId.trim()
          ? rec.transactionId.trim().slice(0, 80)
          : undefined;
      const matchDescription =
        typeof rec.matchDescription === 'string' && rec.matchDescription.trim()
          ? rec.matchDescription.trim().slice(0, 120)
          : typeof rec.description === 'string' && rec.description.trim()
            ? rec.description.trim().slice(0, 120)
            : undefined;
      if (transactionId || matchDescription) {
        clean.push({
          type: 'delete_transaction',
          ...(transactionId ? { transactionId } : {}),
          ...(matchDescription ? { matchDescription } : {}),
        });
      }
    } else if (type === 'add_goal') {
      const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 100) : '';
      const targetAmount = sanitizeAmount(rec.targetAmount, false);
      const currentAmount = sanitizeAmount(rec.currentAmount ?? 0, true) ?? 0;
      const rawDeadline = typeof rec.deadline === 'string' ? rec.deadline.trim() : '';
      const deadline = ISO_DATE_RE.test(rawDeadline) ? rawDeadline : undefined;

      if (name && targetAmount !== null) {
        clean.push({
          type: 'add_goal',
          name,
          targetAmount,
          currentAmount,
          ...(deadline ? { deadline } : {}),
        });
      }
    } else if (type === 'update_goal') {
      const goalId =
        typeof rec.goalId === 'string' && rec.goalId.trim()
          ? rec.goalId.trim().slice(0, 80)
          : undefined;
      const matchName =
        typeof rec.matchName === 'string' && rec.matchName.trim()
          ? rec.matchName.trim().slice(0, 100)
          : undefined;
      const name =
        typeof rec.name === 'string' && rec.name.trim()
          ? rec.name.trim().slice(0, 100)
          : undefined;
      const targetAmount =
        rec.targetAmount !== undefined && rec.targetAmount !== null
          ? sanitizeAmount(rec.targetAmount, false)
          : null;
      const currentAmount =
        rec.currentAmount !== undefined && rec.currentAmount !== null
          ? sanitizeAmount(rec.currentAmount, true)
          : null;
      const rawDeadline = typeof rec.deadline === 'string' ? rec.deadline.trim() : '';
      const deadline = ISO_DATE_RE.test(rawDeadline) ? rawDeadline : undefined;

      if ((goalId || matchName || name) && (name || targetAmount !== null || currentAmount !== null || deadline)) {
        clean.push({
          type: 'update_goal',
          ...(goalId ? { goalId } : {}),
          ...(matchName ? { matchName } : {}),
          ...(name ? { name } : {}),
          ...(targetAmount !== null ? { targetAmount } : {}),
          ...(currentAmount !== null ? { currentAmount } : {}),
          ...(deadline ? { deadline } : {}),
        });
      }
    } else if (type === 'delete_goal') {
      const goalId =
        typeof rec.goalId === 'string' && rec.goalId.trim()
          ? rec.goalId.trim().slice(0, 80)
          : undefined;
      const matchName =
        typeof rec.matchName === 'string' && rec.matchName.trim()
          ? rec.matchName.trim().slice(0, 100)
          : typeof rec.name === 'string' && rec.name.trim()
            ? rec.name.trim().slice(0, 100)
            : undefined;
      if (goalId || matchName) {
        clean.push({
          type: 'delete_goal',
          ...(goalId ? { goalId } : {}),
          ...(matchName ? { matchName } : {}),
        });
      }
    } else if (type === 'update_budget_limit') {
      const category = typeof rec.category === 'string' ? rec.category.trim().slice(0, 48) : '';
      const newLimit = sanitizeAmount(rec.newLimit, true);
      if (category && newLimit !== null) {
        clean.push({
          type: 'update_budget_limit',
          category,
          newLimit,
        });
      }
    } else if (type === 'rename_budget_category') {
      const oldCategory =
        typeof rec.oldCategory === 'string' ? rec.oldCategory.trim().slice(0, 48) : '';
      const newCategory =
        typeof rec.newCategory === 'string' ? rec.newCategory.trim().slice(0, 48) : '';
      const newLimit =
        rec.newLimit !== undefined && rec.newLimit !== null
          ? sanitizeAmount(rec.newLimit, true)
          : null;
      if (oldCategory && newCategory) {
        clean.push({
          type: 'rename_budget_category',
          oldCategory,
          newCategory,
          ...(newLimit !== null ? { newLimit } : {}),
        });
      }
    } else if (type === 'delete_budget_category') {
      const category = typeof rec.category === 'string' ? rec.category.trim().slice(0, 48) : '';
      if (category) {
        clean.push({
          type: 'delete_budget_category',
          category,
        });
      }
    } else if (type === 'quant_command') {
      const allowedOps: QuantCommandOperation[] = [
        'set_params',
        'execute_order',
        'start_auto_arena',
        'stop_auto_arena',
        'start_autopilot',
        'stop_autopilot',
        'close_open_positions',
        'run_radar_scan',
        'run_backtest',
      ];
      const rawOp = typeof rec.op === 'string' ? rec.op.trim() : '';
      if (allowedOps.includes(rawOp as QuantCommandOperation)) {
        const src = (rec.params && typeof rec.params === 'object' ? rec.params : rec) as Record<string, unknown>;
        const params: QuantCommandParams = {};
        const num = (v: unknown) => {
          const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'));
          return Number.isFinite(n) ? n : undefined;
        };
        const bool = (v: unknown) => {
          if (typeof v === 'boolean') return v;
          if (v === 'true' || v === '1' || v === 'on') return true;
          if (v === 'false' || v === '0' || v === 'off') return false;
          return undefined;
        };
        if (src.tab === 'desk' || src.tab === 'backtest' || src.tab === 'forex' || src.tab === 'radar') {
          params.tab = src.tab;
        }
        if (src.commandMode === 'manual' || src.commandMode === 'pilot' || src.commandMode === 'arena') {
          params.commandMode = src.commandMode;
        }
        if (
          src.workspacePanel === 'arena' ||
          src.workspacePanel === 'journal' ||
          src.workspacePanel === 'specialists' ||
          src.workspacePanel === 'signals'
        ) {
          params.workspacePanel = src.workspacePanel;
        }
        if (typeof src.symbol === 'string' && src.symbol.trim()) {
          params.symbol = src.symbol.trim().slice(0, 24);
        }
        if (src.accountType === 'demo' || src.accountType === 'real') {
          params.accountType = src.accountType;
        }
        if (src.direction === 'rise' || src.direction === 'fall' || src.direction === 'auto') {
          params.direction = src.direction;
        }
        const stakeUsd = num(src.stakeUsd);
        if (stakeUsd !== undefined && stakeUsd >= 0.35 && stakeUsd <= 10000) params.stakeUsd = stakeUsd;
        const minConfidence = num(src.minConfidence);
        if (minConfidence !== undefined && minConfidence >= 50 && minConfidence <= 95) params.minConfidence = minConfidence;
        const maxDailyLossUsd = num(src.maxDailyLossUsd);
        if (maxDailyLossUsd !== undefined && maxDailyLossUsd >= 1 && maxDailyLossUsd <= 100000) params.maxDailyLossUsd = maxDailyLossUsd;
        const dailyProfitTargetUsd = num(src.dailyProfitTargetUsd);
        if (dailyProfitTargetUsd !== undefined && dailyProfitTargetUsd >= 1 && dailyProfitTargetUsd <= 100000) params.dailyProfitTargetUsd = dailyProfitTargetUsd;
        const maxConsecutiveLosses = num(src.maxConsecutiveLosses);
        if (maxConsecutiveLosses !== undefined && maxConsecutiveLosses >= 0 && maxConsecutiveLosses <= 20) {
          params.maxConsecutiveLosses = Math.round(maxConsecutiveLosses);
        }
        const maxDailyOrders = num(src.maxDailyOrders);
        if (maxDailyOrders !== undefined && maxDailyOrders >= 1 && maxDailyOrders <= 500) {
          params.maxDailyOrders = Math.round(maxDailyOrders);
        }
        const minPayoutPct = num(src.minPayoutPct);
        if (minPayoutPct !== undefined && minPayoutPct >= 50 && minPayoutPct <= 98) {
          params.minPayoutPct = minPayoutPct;
        }
        const minEvPct = num(src.minEvPct);
        if (minEvPct !== undefined && minEvPct >= -20 && minEvPct <= 100) params.minEvPct = minEvPct;
        const cooldownSeconds = num(src.cooldownSeconds);
        if (cooldownSeconds !== undefined && cooldownSeconds >= 5 && cooldownSeconds <= 300) params.cooldownSeconds = cooldownSeconds;
        if (src.windowMode === 'auto' || src.windowMode === 'ticks_5_10' || src.windowMode === 'timed_15s_15m') {
          params.windowMode = src.windowMode;
        }
        if (src.contractMode === 'auto' || src.contractMode === 'rise_fall' || src.contractMode === 'multiplier' || src.contractMode === 'reset') {
          params.contractMode = src.contractMode;
        }
        const preferScalpable = bool(src.preferScalpable);
        if (preferScalpable !== undefined) params.preferScalpable = preferScalpable;
        const scalpEnabled = bool(src.scalpEnabled);
        if (scalpEnabled !== undefined) params.scalpEnabled = scalpEnabled;
        const takeProfitPct = num(src.takeProfitPct);
        if (takeProfitPct !== undefined && takeProfitPct >= 5 && takeProfitPct <= 200) params.takeProfitPct = takeProfitPct;
        const trailingArmPct = num(src.trailingArmPct);
        if (trailingArmPct !== undefined && trailingArmPct >= 5 && trailingArmPct <= 100) params.trailingArmPct = trailingArmPct;
        const trailingStepPct = num(src.trailingStepPct);
        if (trailingStepPct !== undefined && trailingStepPct >= 3 && trailingStepPct <= 50) params.trailingStepPct = trailingStepPct;
        const maxMultiplierHoldSec = num(src.maxMultiplierHoldSec);
        if (maxMultiplierHoldSec !== undefined && maxMultiplierHoldSec >= 30 && maxMultiplierHoldSec <= 900) {
          params.maxMultiplierHoldSec = maxMultiplierHoldSec;
        }
        const minConsensusPct = num(src.minConsensusPct);
        if (minConsensusPct !== undefined && minConsensusPct >= 50 && minConsensusPct <= 90) params.minConsensusPct = minConsensusPct;
        const minQuorum = num(src.minQuorum);
        if (minQuorum !== undefined && minQuorum >= 1 && minQuorum <= 4) params.minQuorum = Math.round(minQuorum);
        const cycleIntervalSec = num(src.cycleIntervalSec);
        if (cycleIntervalSec !== undefined && cycleIntervalSec >= 4 && cycleIntervalSec <= 30) params.cycleIntervalSec = cycleIntervalSec;
        const autoSwitchAsset = bool(src.autoSwitchAsset);
        if (autoSwitchAsset !== undefined) params.autoSwitchAsset = autoSwitchAsset;

        const martingaleEnabled = bool(src.martingaleEnabled);
        if (martingaleEnabled !== undefined) params.martingaleEnabled = martingaleEnabled;
        if (
          src.martingaleMode === 'soros_gale' ||
          src.martingaleMode === 'payout_exact' ||
          src.martingaleMode === 'dalembert_quant' ||
          src.martingaleMode === 'anti_martingale'
        ) {
          params.martingaleMode = src.martingaleMode;
        }
        const martingaleMaxSteps = num(src.martingaleMaxSteps);
        if (martingaleMaxSteps !== undefined && martingaleMaxSteps >= 1 && martingaleMaxSteps <= 6) {
          params.martingaleMaxSteps = Math.round(martingaleMaxSteps);
        }
        const martingaleMaxStakeUsd = num(src.martingaleMaxStakeUsd);
        if (martingaleMaxStakeUsd !== undefined && martingaleMaxStakeUsd >= 1 && martingaleMaxStakeUsd <= 10000) {
          params.martingaleMaxStakeUsd = martingaleMaxStakeUsd;
        }
        if (src.martingaleTargetMode === 'recover_only' || src.martingaleTargetMode === 'recover_plus_base') {
          params.martingaleTargetMode = src.martingaleTargetMode;
        }
        const martingaleScoreBoost = num(src.martingaleScoreBoost);
        if (martingaleScoreBoost !== undefined && martingaleScoreBoost >= 0 && martingaleScoreBoost <= 10) {
          params.martingaleScoreBoost = Math.round(martingaleScoreBoost);
        }
        const martingaleCooldownMultiplier = num(src.martingaleCooldownMultiplier);
        if (
          martingaleCooldownMultiplier !== undefined &&
          martingaleCooldownMultiplier >= 1 &&
          martingaleCooldownMultiplier <= 3
        ) {
          params.martingaleCooldownMultiplier = martingaleCooldownMultiplier;
        }
        if (src.martingaleOnMaxSteps === 'reset_to_base' || src.martingaleOnMaxSteps === 'pause_session') {
          params.martingaleOnMaxSteps = src.martingaleOnMaxSteps;
        }
        const martingaleRespectDailyStop = bool(src.martingaleRespectDailyStop);
        if (martingaleRespectDailyStop !== undefined) {
          params.martingaleRespectDailyStop = martingaleRespectDailyStop;
        }
        const resetStreak = bool(src.resetStreak);
        if (resetStreak !== undefined) params.resetStreak = resetStreak;
        const resetMartingaleCycle = bool(src.resetMartingaleCycle);
        if (resetMartingaleCycle !== undefined) params.resetMartingaleCycle = resetMartingaleCycle;

        clean.push({
          type: 'quant_command',
          op: rawOp as QuantCommandOperation,
          ...(Object.keys(params).length > 0 ? { params } : {}),
        });
      }
    } else if (type === 'navigate') {
      const route = typeof rec.route === 'string' ? rec.route.trim().slice(0, 120) : '';
      const label =
        typeof rec.label === 'string' && rec.label.trim()
          ? rec.label.trim().slice(0, 80)
          : undefined;
      if (route.startsWith('/') && !route.startsWith('//') && !/^\/\s*javascript:/i.test(route)) {
        clean.push({
          type: 'navigate',
          route,
          ...(label ? { label } : {}),
        });
      }
    } else if (type === 'set_screen_field') {
      const field = typeof rec.field === 'string' ? rec.field.trim().slice(0, 120) : '';
      const fieldId =
        typeof rec.fieldId === 'string' && rec.fieldId.trim()
          ? rec.fieldId.trim().slice(0, 80)
          : undefined;
      const rawVal = rec.value;
      const value =
        typeof rawVal === 'string'
          ? rawVal.trim().slice(0, 240)
          : typeof rawVal === 'number' || typeof rawVal === 'boolean'
            ? String(rawVal)
            : '';
      const rawKind = typeof rec.kind === 'string' ? rec.kind.trim().toLowerCase() : '';
      const kind =
        rawKind === 'input' ||
        rawKind === 'select' ||
        rawKind === 'switch' ||
        rawKind === 'slider' ||
        rawKind === 'checkbox'
          ? rawKind
          : undefined;

      const isSensitive =
        SENSITIVE_FIELD_RE.test(field) || (fieldId ? SENSITIVE_FIELD_RE.test(fieldId) : false);

      if ((field || fieldId) && value !== '' && !isSensitive) {
        clean.push({
          type: 'set_screen_field',
          field: field || fieldId || '',
          value,
          ...(fieldId ? { fieldId } : {}),
          ...(kind ? { kind } : {}),
        });
      }
    } else if (type === 'click_screen_control') {
      const target = typeof rec.target === 'string' ? rec.target.trim().slice(0, 100) : '';
      const rawCtrlKind =
        typeof rec.controlKind === 'string' ? rec.controlKind.trim().toLowerCase() : '';
      const controlKind =
        rawCtrlKind === 'tab' || rawCtrlKind === 'button' || rawCtrlKind === 'toggle'
          ? rawCtrlKind
          : undefined;

      if (target && !BLOCKED_CONTROL_RE.test(target)) {
        clean.push({
          type: 'click_screen_control',
          target,
          ...(controlKind ? { controlKind } : {}),
        });
      }
    }

    if (clean.length >= 12) break;
  }

  return clean;
}

function sanitizeGuidedSteps(rawSteps: unknown): GuidedTourStep[] {
  if (!Array.isArray(rawSteps)) return [];

  const clean: GuidedTourStep[] = [];
  for (const step of rawSteps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;
    const alvoId = typeof s.alvoId === 'string' ? s.alvoId.trim().slice(0, 80) : '';
    const rotaRaw = typeof s.rotaOuAba === 'string' ? s.rotaOuAba.trim().slice(0, 120) : '/';
    const titulo = typeof s.titulo === 'string' ? s.titulo.trim().slice(0, 120) : '';
    const descricao = typeof s.descricao === 'string' ? s.descricao.trim().slice(0, 420) : '';
    const dicaCalibracao =
      typeof s.dicaCalibracao === 'string' && s.dicaCalibracao.trim()
        ? s.dicaCalibracao.trim().slice(0, 260)
        : undefined;
    const acaoEsperada =
      typeof s.acaoEsperada === 'string' && s.acaoEsperada.trim()
        ? s.acaoEsperada.trim().slice(0, 160)
        : undefined;

    // Aceita apenas rotas internas iniciando com '/' (bloqueia esquemas externos/javascript:)
    const rotaOuAba = rotaRaw.startsWith('/') && !rotaRaw.startsWith('//') ? rotaRaw : '/';

    if (alvoId && titulo && descricao) {
      clean.push({
        alvoId,
        rotaOuAba,
        titulo,
        descricao,
        ...(dicaCalibracao ? { dicaCalibracao } : {}),
        ...(acaoEsperada ? { acaoEsperada } : {}),
      });
    }
    if (clean.length >= 8) break;
  }

  return clean;
}

function escapeControlCharsInsideStrings(jsonLike: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonLike.length; i += 1) {
    const ch = jsonLike[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

function extractBalancedArray(text: string, keyName: string): unknown[] | null {
  const regex = new RegExp(`"${keyName}"\\s*:\\s*(\\[[\\s\\S]*)`);
  const match = text.match(regex);
  if (!match) return null;
  const rawArr = match[1];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let endIdx = -1;
  for (let i = 0; i < rawArr.length; i += 1) {
    const ch = rawArr[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '[') depth += 1;
      else if (ch === ']') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
  }
  if (endIdx === -1) return null;
  try {
    const parsedArr = JSON.parse(escapeControlCharsInsideStrings(rawArr.slice(0, endIdx + 1)));
    return Array.isArray(parsedArr) ? parsedArr : null;
  } catch {
    return null;
  }
}

function extractFieldsLoosely(text: string): {
  resposta: string;
  passosGuiados: GuidedTourStep[];
  acoes: AjudaIaAction[];
} | null {
  const respMatch = text.match(/"resposta"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (!respMatch) return null;

  let resposta = '';
  try {
    resposta = JSON.parse(`"${respMatch[1].replace(/\r?\n/g, '\\n')}"`);
  } catch {
    resposta = respMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
  resposta = resposta.trim();
  if (!resposta) return null;

  const rawSteps = extractBalancedArray(text, 'passosGuiados');
  const rawActions = extractBalancedArray(text, 'acoes');

  return {
    resposta,
    passosGuiados: sanitizeGuidedSteps(rawSteps),
    acoes: sanitizeAjudaIaActions(rawActions),
  };
}

/**
 * Faz parse estruturado de `{ resposta, passosGuiados, acoes }` a partir da saída da IA (Gemini ou NVIDIA NIM),
 * com reparo automático de quirks comuns de LLMs e fallback seguro para texto puro.
 */
export function parseAjudaIaLlmOutput(rawText: string): {
  resposta: string;
  passosGuiados: GuidedTourStep[];
  acoes: AjudaIaAction[];
} {
  const cleaned = stripThinkingTags(rawText || '').trim();
  if (!cleaned) {
    return {
      resposta: 'Não recebi conteúdo útil do modelo agora. Tente reformular sua pergunta.',
      passosGuiados: [],
      acoes: [],
    };
  }

  const unfenced = cleaned
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (
    candidate: string
  ): { resposta: string; passosGuiados: GuidedTourStep[]; acoes: AjudaIaAction[] } | null => {
    const attempts = [candidate, escapeControlCharsInsideStrings(candidate)];
    for (const text of attempts) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.resposta === 'string') {
          return {
            resposta: parsed.resposta.trim(),
            passosGuiados: sanitizeGuidedSteps(parsed.passosGuiados),
            acoes: sanitizeAjudaIaActions(parsed.acoes),
          };
        }
        if (Array.isArray(parsed)) {
          const merged: Record<string, unknown> = {};
          for (const item of parsed) {
            if (item && typeof item === 'object' && !Array.isArray(item)) {
              Object.assign(merged, item);
            }
          }
          if (typeof merged.resposta === 'string' && merged.resposta.trim()) {
            return {
              resposta: merged.resposta.trim(),
              passosGuiados: sanitizeGuidedSteps(merged.passosGuiados),
              acoes: sanitizeAjudaIaActions(merged.acoes),
            };
          }
        }
      } catch {
        // tenta próxima estratégia
      }
    }
    return null;
  };

  const direct = tryParse(unfenced);
  if (direct && direct.resposta) return direct;

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = unfenced.slice(firstBrace, lastBrace + 1);

    const sliced = tryParse(slice);
    if (sliced && sliced.resposta) return sliced;

    const repairedStrayBrace = slice.replace(/\}\s*,\s*"passosGuiados"\s*:/g, ',"passosGuiados":');
    const fixedStray = tryParse(repairedStrayBrace);
    if (fixedStray && fixedStray.resposta) return fixedStray;

    const asArrayComma = tryParse(`[${slice}]`);
    if (asArrayComma && asArrayComma.resposta) return asArrayComma;

    const normalizedAdjacent = slice.replace(/\}\s*\{/g, '},{');
    const asArrayMerged = tryParse(`[${normalizedAdjacent}]`);
    if (asArrayMerged && asArrayMerged.resposta) return asArrayMerged;

    const loose = extractFieldsLoosely(slice);
    if (loose && loose.resposta) return loose;
  }

  return {
    resposta: cleaned,
    passosGuiados: [],
    acoes: [],
  };
}
