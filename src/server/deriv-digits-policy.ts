import { z } from 'zod';
import {
  MIN_DERIV_DIGIT_STAKE_USD,
  type DigitContractCode,
} from '@/engines/deriv-digits-casino-engine';

/**
 * Ativos sintéticos explicitamente permitidos pelo servidor para contratos de Dígitos.
 */
export const ALLOWED_DIGITS_SYMBOLS = [
  '1HZ10V',
  '1HZ25V',
  '1HZ50V',
  '1HZ75V',
  '1HZ100V',
  '1HZ150V',
  '1HZ200V',
  '1HZ250V',
  'R_10',
  'R_25',
  'R_50',
  'R_75',
  'R_100',
  'RDBEAR',
  'RDBULL',
] as const;

export const ALLOWED_DIGITS_SYMBOL_SET = new Set<string>(ALLOWED_DIGITS_SYMBOLS);

export const ALLOWED_DIGITS_CONTRACTS: readonly DigitContractCode[] = [
  'DIGITEVEN',
  'DIGITODD',
  'DIGITOVER',
  'DIGITUNDER',
  'DIGITMATCH',
  'DIGITDIFF',
] as const;

export const ALLOWED_DIGITS_CONTRACT_SET = new Set<string>(ALLOWED_DIGITS_CONTRACTS);

export const HARD_MAX_STAKE_CEILING_USD = 50.0;
export const HARD_MAX_DAILY_LOSS_CEILING_USD = 500.0;

export const DEFAULT_SERVER_MAX_STAKE_USD = (() => {
  const raw = Number(process.env.DERIV_DIGITS_MAX_STAKE_USD);
  if (Number.isFinite(raw) && raw >= MIN_DERIV_DIGIT_STAKE_USD && raw <= HARD_MAX_STAKE_CEILING_USD) {
    return Math.round(raw * 100) / 100;
  }
  return 10.0;
})();

export const DEFAULT_SERVER_DAILY_LOSS_LIMIT_USD = (() => {
  const raw = Number(process.env.DERIV_DIGITS_DAILY_LOSS_LIMIT_USD);
  if (Number.isFinite(raw) && raw >= 1.0 && raw <= HARD_MAX_DAILY_LOSS_CEILING_USD) {
    return Math.round(raw * 100) / 100;
  }
  return 25.0;
})();

export const orderIntentSchema = z.object({
  idempotencyKey: z
    .string()
    .trim()
    .min(8, 'Chave de idempotência deve ter ao menos 8 caracteres.')
    .max(128, 'Chave de idempotência muito longa.')
    .regex(/^[A-Za-z0-9._:-]+$/, 'Chave de idempotência contém caracteres inválidos.'),
  accountType: z.enum(['demo', 'real']),
  symbol: z.string().trim().min(2).max(20),
  contractType: z.enum([
    'DIGITEVEN',
    'DIGITODD',
    'DIGITOVER',
    'DIGITUNDER',
    'DIGITMATCH',
    'DIGITDIFF',
  ]),
  barrier: z.number().int().min(0).max(9).optional(),
  stakeUsd: z.number().finite().positive(),
  durationTicks: z.number().int().min(1).max(10).default(1),
  initiator: z.enum(['Manual', 'Piloto', 'IA']).default('Manual'),
  strategy: z.string().trim().max(120).optional(),
  cycleStep: z.number().int().min(0).max(10).default(0),
});

export type ValidatedOrderIntent = z.infer<typeof orderIntentSchema>;

export const killSwitchSchema = z.object({
  active: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});

export const updatePolicySchema = z.object({
  maxStakeUsd: z
    .number()
    .finite()
    .min(MIN_DERIV_DIGIT_STAKE_USD)
    .max(HARD_MAX_STAKE_CEILING_USD)
    .optional(),
  dailyLossLimitUsd: z
    .number()
    .finite()
    .min(1.0)
    .max(HARD_MAX_DAILY_LOSS_CEILING_USD)
    .optional(),
});

export interface ServerPolicyState {
  killSwitchActive: boolean;
  killSwitchReason: string | null;
  maxStakeUsd: number;
  dailyLossLimitUsd: number;
  updatedAtMs: number;
}

export interface DailyRiskSummary {
  dayKey: string;
  realizedPnlUsd: number;
  pendingExposureUsd: number;
  settledCount: number;
  pendingCount: number;
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  code:
    | 'OK'
    | 'KILL_SWITCH_ACTIVE'
    | 'SYMBOL_NOT_ALLOWED'
    | 'CONTRACT_NOT_ALLOWED'
    | 'INVALID_BARRIER'
    | 'STAKE_BELOW_MIN'
    | 'STAKE_EXCEEDS_MAX'
    | 'DAILY_LOSS_LIMIT_EXCEEDED'
    | 'REAL_ACCOUNT_DISABLED';
  reason: string;
}

/**
 * Valida se os escopos reportados pela Deriv cumprem o princípio de menor privilégio:
 * - Exige `read` e `trade`.
 * - Bloqueia escopos excessivos (`admin`, `payments`) em Conta Real.
 */
export function validateDerivTokenScopes(
  scopes: readonly string[] | undefined,
  accountType: 'demo' | 'real'
): { valid: boolean; missing: string[]; forbidden: string[]; reason: string } {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return {
      valid: true,
      missing: [],
      forbidden: [],
      reason: 'Escopos não reportados explicitamente pelo túnel OTP; operando sob política do servidor.',
    };
  }

  const normalized = new Set(scopes.map((s) => String(s).trim().toLowerCase()));
  const required = ['read', 'trade'];
  const missing = required.filter((r) => !normalized.has(r));
  const forbidden = ['admin', 'payments'].filter((f) => normalized.has(f));

  if (missing.length > 0) {
    return {
      valid: false,
      missing,
      forbidden,
      reason: `Token Deriv sem escopos mínimos obrigatórios (${missing.join(', ')}). Gere um token com apenas read + trade.`,
    };
  }

  if (accountType === 'real' && forbidden.length > 0) {
    return {
      valid: false,
      missing,
      forbidden,
      reason: `Token de Conta Real possui escopos excessivos (${forbidden.join(', ')}). Por segurança, use um token restrito a read + trade.`,
    };
  }

  return {
    valid: true,
    missing: [],
    forbidden: [],
    reason: 'Escopos mínimos read + trade validados.',
  };
}

/**
 * Validação pura e autoritativa de todas as travas de servidor antes de enviar qualquer ordem à Deriv.
 */
export function evaluateServerOrderPolicy(params: {
  intent: ValidatedOrderIntent;
  policy: ServerPolicyState;
  dailyRisk: DailyRiskSummary;
  realTokenConfigured: boolean;
}): PolicyEvaluationResult {
  const { intent, policy, dailyRisk, realTokenConfigured } = params;

  if (policy.killSwitchActive) {
    return {
      allowed: false,
      code: 'KILL_SWITCH_ACTIVE',
      reason: policy.killSwitchReason
        ? `Botão de parada do servidor ativo: ${policy.killSwitchReason}`
        : 'Botão de parada de emergência do servidor ativo. Novas ordens bloqueadas.',
    };
  }

  if (intent.accountType === 'real' && !realTokenConfigured) {
    return {
      allowed: false,
      code: 'REAL_ACCOUNT_DISABLED',
      reason:
        'Conta Real desativada no servidor: configure DERIV_REAL_TOKEN (escopos read + trade) nas variáveis de ambiente do servidor.',
    };
  }

  if (!ALLOWED_DIGITS_SYMBOL_SET.has(intent.symbol)) {
    return {
      allowed: false,
      code: 'SYMBOL_NOT_ALLOWED',
      reason: `Ativo "${intent.symbol}" não está na lista de ativos permitidos pelo servidor para Dígitos.`,
    };
  }

  if (!ALLOWED_DIGITS_CONTRACT_SET.has(intent.contractType)) {
    return {
      allowed: false,
      code: 'CONTRACT_NOT_ALLOWED',
      reason: `Contrato "${intent.contractType}" não é permitido pelo servidor.`,
    };
  }

  const requiresBarrier = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(
    intent.contractType
  );
  if (requiresBarrier) {
    if (
      typeof intent.barrier !== 'number' ||
      !Number.isInteger(intent.barrier) ||
      intent.barrier < 0 ||
      intent.barrier > 9
    ) {
      return {
        allowed: false,
        code: 'INVALID_BARRIER',
        reason: `Barreira (0–9) obrigatória e inválida para ${intent.contractType}.`,
      };
    }
    if (intent.contractType === 'DIGITOVER' && intent.barrier === 9) {
      return {
        allowed: false,
        code: 'INVALID_BARRIER',
        reason: 'DIGITOVER 9 tem probabilidade 0% e é rejeitado pelo servidor.',
      };
    }
    if (intent.contractType === 'DIGITUNDER' && intent.barrier === 0) {
      return {
        allowed: false,
        code: 'INVALID_BARRIER',
        reason: 'DIGITUNDER 0 tem probabilidade 0% e é rejeitado pelo servidor.',
      };
    }
  }

  const roundedStake = Math.round(intent.stakeUsd * 100) / 100;
  if (roundedStake < MIN_DERIV_DIGIT_STAKE_USD) {
    return {
      allowed: false,
      code: 'STAKE_BELOW_MIN',
      reason: `Stake $${roundedStake.toFixed(2)} abaixo do mínimo Deriv ($${MIN_DERIV_DIGIT_STAKE_USD.toFixed(2)}).`,
    };
  }

  if (roundedStake > policy.maxStakeUsd + 1e-6) {
    return {
      allowed: false,
      code: 'STAKE_EXCEEDS_MAX',
      reason: `Stake $${roundedStake.toFixed(2)} excede o limite máximo imposto pelo servidor ($${policy.maxStakeUsd.toFixed(2)}).`,
    };
  }

  // Perda diária projetada = prejuízo já realizado hoje + exposição pendente + stake desta nova ordem
  const worstCaseDailyPnl =
    dailyRisk.realizedPnlUsd - dailyRisk.pendingExposureUsd - roundedStake;
  if (worstCaseDailyPnl < -policy.dailyLossLimitUsd - 1e-6) {
    return {
      allowed: false,
      code: 'DAILY_LOSS_LIMIT_EXCEEDED',
      reason: `Limite de perda diária do servidor ($${policy.dailyLossLimitUsd.toFixed(2)}) seria violado (PnL hoje $${dailyRisk.realizedPnlUsd.toFixed(2)}, em aberto $${dailyRisk.pendingExposureUsd.toFixed(2)}, nova ordem $${roundedStake.toFixed(2)}).`,
    };
  }

  return {
    allowed: true,
    code: 'OK',
    reason: 'Intenção aprovada pela política do servidor.',
  };
}

export function getUtcDayKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}
