// src/features/trading/services/deriv-connection-helper.ts
'use client';

/**
 * Helper unificado para conexão WebSocket Deriv (OTP v3 + Secrets do servidor).
 * Garante que TODOS os laboratórios (V1, V2, V3, Digits, Accumulators, Multipliers, Reset)
 * compartilhem o mesmo handshake seguro via DERIV_API_KEY / DERIV_DEMO_TOKEN / DERIV_REAL_TOKEN
 * sem jamais expor o token PAT privado ao navegador.
 */

import { getDerivServerEnvStatus, getDerivWebSocketUrl } from '@/app/actions';

export type DerivAccountType = 'demo' | 'real';

export interface DerivServerSecretsStatus {
  hasApiKey: boolean;
  hasDemoToken: boolean;
  hasRealToken: boolean;
}

export const DERIV_DEFAULT_ACCOUNT_IDS: Record<DerivAccountType, string> = {
  demo: 'DOT93059550',
  real: 'DOT93059550',
};

let cachedSecretsPromise: Promise<DerivServerSecretsStatus> | null = null;
let cachedSecretsTimestamp = 0;
const SECRETS_CACHE_TTL_MS = 30000;

export async function getCachedDerivServerSecrets(): Promise<DerivServerSecretsStatus> {
  const now = Date.now();
  if (cachedSecretsPromise && now - cachedSecretsTimestamp < SECRETS_CACHE_TTL_MS) {
    return cachedSecretsPromise;
  }
  cachedSecretsTimestamp = now;
  cachedSecretsPromise = getDerivServerEnvStatus().catch(() => ({
    hasApiKey: false,
    hasDemoToken: false,
    hasRealToken: false,
  }));
  return cachedSecretsPromise;
}

export function hasDerivServerSecret(
  status: DerivServerSecretsStatus,
  accountType: DerivAccountType
): boolean {
  return accountType === 'real'
    ? status.hasRealToken || status.hasApiKey
    : status.hasDemoToken || status.hasApiKey;
}

export async function resolveUnifiedDerivWsUrl(params: {
  activeToken: string | null;
  accountType: DerivAccountType;
  accountId?: string;
}): Promise<{
  success: boolean;
  url?: string;
  usedServerSecret: boolean;
  error?: string;
}> {
  const trimmedToken = params.activeToken ? params.activeToken.trim() : '';
  const accountId = params.accountId || DERIV_DEFAULT_ACCOUNT_IDS[params.accountType];
  const otpResult = await getDerivWebSocketUrl(trimmedToken, accountId, params.accountType);

  if (!otpResult.success || !otpResult.url) {
    return {
      success: false,
      usedServerSecret: !trimmedToken,
      error: otpResult.error || 'Falha ao obter túnel WebSocket seguro (OTP) da Deriv.',
    };
  }

  return {
    success: true,
    url: otpResult.url,
    usedServerSecret: !trimmedToken,
  };
}

/**
 * Executa `authorize` somente quando há token explícito no cliente.
 * Em conexões OTP via Secrets do servidor, o túnel WebSocket já nasce autenticado —
 * enviar `{ authorize: null }` derrubaria a sessão indevidamente.
 */
export async function authorizeDerivSocketIfNeeded(
  makeRequest: (req: any) => Promise<any>,
  activeToken: string | null
): Promise<{ ok: boolean; viaOtp: boolean; error?: string }> {
  const trimmed = activeToken ? activeToken.trim() : '';
  if (!trimmed) {
    return { ok: true, viaOtp: true };
  }

  try {
    const authRes: any = await makeRequest({ authorize: trimmed });
    if (authRes?.error) {
      const msg = String(authRes.error.message || '');
      if (msg.includes('no recognized method')) {
        return { ok: true, viaOtp: true };
      }
      return { ok: false, viaOtp: false, error: msg || 'Falha na autenticação Deriv.' };
    }
    return { ok: true, viaOtp: false };
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (msg.includes('no recognized method')) {
      return { ok: true, viaOtp: true };
    }
    return { ok: false, viaOtp: false, error: msg || 'Falha na autenticação Deriv.' };
  }
}
