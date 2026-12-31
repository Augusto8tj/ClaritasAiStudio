import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDerivDigitsLedgerDb, type DerivDigitsLedgerDb } from './deriv-digits-db';

const DEFAULT_TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 horas

const globalForAuthSecret = globalThis as unknown as {
  __derivDigitsSessionSecret?: Buffer;
};

function getSessionSigningKey(): Buffer {
  const envSecret = (process.env.DERIV_DIGITS_SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  if (!globalForAuthSecret.__derivDigitsSessionSecret) {
    globalForAuthSecret.__derivDigitsSessionSecret = crypto.randomBytes(32);
  }
  return globalForAuthSecret.__derivDigitsSessionSecret;
}

function getEnvOperatorPasscode(): string {
  const raw = (process.env.DERIV_DIGITS_OPERATOR_PASSCODE || '').trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashPasscodeScrypt(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasscodeScrypt(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(passcode, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface OperatorTokenPayload {
  sub: 'operator';
  iat: number;
  exp: number;
  jti: string;
}

export function issueOperatorBearerToken(ttlMs: number = DEFAULT_TOKEN_TTL_MS): {
  token: string;
  expiresAtMs: number;
} {
  const now = Date.now();
  const safeTtl = Math.max(60_000, Math.min(24 * 60 * 60 * 1000, ttlMs));
  const payload: OperatorTokenPayload = {
    sub: 'operator',
    iat: now,
    exp: now + safeTtl,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAtMs: payload.exp,
  };
}

export function verifyOperatorBearerToken(
  authHeaderOrToken: string | null | undefined,
  nowMs: number = Date.now()
): { valid: boolean; payload?: OperatorTokenPayload; reason?: string } {
  if (!authHeaderOrToken || typeof authHeaderOrToken !== 'string') {
    return { valid: false, reason: 'Cabeçalho Authorization Bearer ausente.' };
  }
  const trimmed = authHeaderOrToken.trim();
  const rawToken = trimmed.toLowerCase().startsWith('bearer ')
    ? trimmed.slice(7).trim()
    : trimmed;

  const dotIdx = rawToken.indexOf('.');
  if (dotIdx <= 0 || dotIdx === rawToken.length - 1) {
    return { valid: false, reason: 'Formato de token Bearer inválido.' };
  }

  const payloadB64 = rawToken.slice(0, dotIdx);
  const sigB64 = rawToken.slice(dotIdx + 1);

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSigningKey())
      .update(payloadB64)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length) {
      return { valid: false, reason: 'Assinatura do token inválida.' };
    }
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) {
      return { valid: false, reason: 'Assinatura do token não confere.' };
    }

    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as OperatorTokenPayload;
    if (!decoded || decoded.sub !== 'operator' || typeof decoded.exp !== 'number') {
      return { valid: false, reason: 'Payload do token inválido.' };
    }
    if (nowMs >= decoded.exp) {
      return { valid: false, reason: 'Sessão do operador expirada. Autentique novamente.' };
    }
    return { valid: true, payload: decoded };
  } catch {
    return { valid: false, reason: 'Falha ao validar token Bearer.' };
  }
}

export interface OperatorAuthStatus {
  envPasscodeConfigured: boolean;
  requiresBootstrapClaim: boolean;
}

export function getOperatorAuthStatus(
  db: DerivDigitsLedgerDb = getDerivDigitsLedgerDb()
): OperatorAuthStatus {
  const envPasscode = getEnvOperatorPasscode();
  if (envPasscode.length > 0) {
    return {
      envPasscodeConfigured: true,
      requiresBootstrapClaim: false,
    };
  }
  const storedHash = db.getStoredPasscodeHash();
  return {
    envPasscodeConfigured: false,
    requiresBootstrapClaim: !storedHash,
  };
}

export const operatorAuthRequestSchema = z.object({
  passcode: z.string().trim().min(4, 'A senha do operador precisa ter ao menos 4 caracteres.').max(128),
  mode: z.enum(['login', 'claim']).default('login'),
});

export function authenticateOrClaimOperator(params: {
  db?: DerivDigitsLedgerDb;
  passcode: string;
  mode?: 'login' | 'claim';
}): {
  ok: boolean;
  status: number;
  token?: string;
  expiresAtMs?: number;
  claimed?: boolean;
  error?: string;
} {
  const db = params.db ?? getDerivDigitsLedgerDb();
  const passcode = String(params.passcode || '').trim();
  const mode = params.mode ?? 'login';

  if (passcode.length < 4) {
    return {
      ok: false,
      status: 400,
      error: 'A senha do operador precisa ter ao menos 4 caracteres.',
    };
  }

  // 1) Se DERIV_DIGITS_OPERATOR_PASSCODE estiver configurada no servidor, ela tem precedência absoluta
  const envPasscode = getEnvOperatorPasscode();
  if (envPasscode.length > 0) {
    if (!constantTimeStringEqual(passcode, envPasscode)) {
      db.appendAuditEvent('OPERATOR_AUTH_FAILED', null, 'Tentativa de login com senha incorreta (env).');
      return { ok: false, status: 401, error: 'Senha de operador inválida.' };
    }
    const issued = issueOperatorBearerToken();
    db.appendAuditEvent('OPERATOR_AUTH_SUCCESS', null, 'Sessão de operador autenticada via variável de ambiente.');
    return { ok: true, status: 200, token: issued.token, expiresAtMs: issued.expiresAtMs, claimed: false };
  }

  // 2) Modo bootstrap local (sem env var): reivindica senha na primeira execução com scrypt
  const existingHash = db.getStoredPasscodeHash();
  if (!existingHash) {
    if (mode !== 'claim') {
      return {
        ok: false,
        status: 409,
        error: 'Nenhuma senha de operador configurada ainda. Defina a senha inicial para ativar o gateway.',
      };
    }
    if (passcode.length < 6) {
      return {
        ok: false,
        status: 400,
        error: 'Na configuração inicial, defina uma senha de operador com pelo menos 6 caracteres.',
      };
    }
    const hash = hashPasscodeScrypt(passcode);
    const claimed = db.claimOperatorPasscodeHashAtomic(hash);
    if (claimed) {
      const issued = issueOperatorBearerToken();
      db.appendAuditEvent('OPERATOR_PASSCODE_CLAIMED', null, 'Senha inicial do operador registrada com scrypt.');
      return { ok: true, status: 200, token: issued.token, expiresAtMs: issued.expiresAtMs, claimed: true };
    }
    // Se houve corrida simultânea, valida contra o hash que ganhou o INSERT OR IGNORE
    const racedHash = db.getStoredPasscodeHash();
    if (racedHash && verifyPasscodeScrypt(passcode, racedHash)) {
      const issued = issueOperatorBearerToken();
      return { ok: true, status: 200, token: issued.token, expiresAtMs: issued.expiresAtMs, claimed: false };
    }
    return { ok: false, status: 401, error: 'Senha de operador já reivindicada e não confere.' };
  }

  if (!verifyPasscodeScrypt(passcode, existingHash)) {
    db.appendAuditEvent('OPERATOR_AUTH_FAILED', null, 'Tentativa de login com senha incorreta (scrypt).');
    return { ok: false, status: 401, error: 'Senha de operador inválida.' };
  }

  const issued = issueOperatorBearerToken();
  db.appendAuditEvent('OPERATOR_AUTH_SUCCESS', null, 'Sessão de operador autenticada.');
  return { ok: true, status: 200, token: issued.token, expiresAtMs: issued.expiresAtMs, claimed: false };
}

export function requireOperatorSession(
  request: NextRequest
): { ok: true; payload: OperatorTokenPayload } | { ok: false; response: NextResponse } {
  const authHeader = request.headers.get('authorization');
  const verified = verifyOperatorBearerToken(authHeader);
  if (!verified.valid || !verified.payload) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: verified.reason || 'Sessão de operador não autenticada.' },
        { status: 401 }
      ),
    };
  }
  return { ok: true, payload: verified.payload };
}
