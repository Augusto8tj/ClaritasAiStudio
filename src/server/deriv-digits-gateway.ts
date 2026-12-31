import WebSocket from 'ws';
import { getDerivWebSocketUrl } from '@/app/actions';
import {
  extractOfficialLastDigit,
  type DigitContractCode,
  type LiveDigitPayoutMap,
} from '@/engines/deriv-digits-casino-engine';
import {
  getDerivDigitsLedgerDb,
  type AuditEventRecord,
  type DerivDigitsLedgerDb,
  type StoredOrderIntentRecord,
} from './deriv-digits-db';
import {
  ALLOWED_DIGITS_CONTRACTS,
  ALLOWED_DIGITS_SYMBOLS,
  evaluateServerOrderPolicy,
  killSwitchSchema,
  orderIntentSchema,
  updatePolicySchema,
  validateDerivTokenScopes,
  type DailyRiskSummary,
  type ServerPolicyState,
  type ValidatedOrderIntent,
} from './deriv-digits-policy';

export interface ServerExecutedTradeResult {
  status: 'won' | 'lost' | 'rejected' | 'unknown';
  contractId: number | null;
  profitUsd: number | null;
  exitDigit: number | null;
  balanceAfter?: number | null;
  reason?: string;
}

export interface DerivOrderExecutor {
  executeTrade(intent: ValidatedOrderIntent): Promise<ServerExecutedTradeResult>;
  getConnectionHealth?(accountType: 'demo' | 'real'): {
    connected: boolean;
    accountLoginId: string | null;
    scopes: string[];
    scopesValid: boolean;
    scopesReason: string;
    balance: number | null;
    currency: string | null;
  };
}

export interface ServerGatewayStatusSnapshot {
  accountType: 'demo' | 'real';
  policy: ServerPolicyState;
  dailyRisk: DailyRiskSummary;
  allowedSymbols: readonly string[];
  allowedContracts: readonly DigitContractCode[];
  demoTokenConfigured: boolean;
  realTokenConfigured: boolean;
  realAccountReady: boolean;
  wsHealth: {
    connected: boolean;
    accountLoginId: string | null;
    scopes: string[];
    scopesValid: boolean;
    scopesReason: string;
    balance: number | null;
    currency: string | null;
  };
  recentIntents: StoredOrderIntentRecord[];
  recentAuditEvents: AuditEventRecord[];
}

export interface SubmitIntentResponse {
  ok: boolean;
  httpStatus: number;
  idempotentReplay: boolean;
  record: StoredOrderIntentRecord | null;
  balanceAfter?: number | null;
  error?: string;
  policyCode?: string;
}

function stripOuterQuotes(value?: string): string {
  const s = (value || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function getServerEnvToken(accountType: 'demo' | 'real'): string {
  if (accountType === 'real') {
    return stripOuterQuotes(process.env.DERIV_REAL_TOKEN || process.env.DERIV_API_KEY);
  }
  return stripOuterQuotes(process.env.DERIV_DEMO_TOKEN || process.env.DERIV_API_KEY);
}

export function isServerTokenConfigured(accountType: 'demo' | 'real'): boolean {
  return getServerEnvToken(accountType).length > 0;
}

interface PendingRpc {
  resolve: (msg: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Cliente WebSocket persistente no servidor para uma conta Deriv (demo ou real).
 * Mantém o token estritamente em memória de servidor e valida escopos mínimos.
 */
class ServerDerivWsConnection {
  private readonly accountType: 'demo' | 'real';
  private ws: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private nextReqId = 1;
  private pendingRpcs = new Map<number, PendingRpc>();
  private contractWaiters = new Map<
    number,
    {
      resolve: (poc: any) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  private connected = false;
  private accountLoginId: string | null = null;
  private scopes: string[] = [];
  private scopesValid = true;
  private scopesReason = 'Aguardando autorização Deriv no servidor.';
  private balance: number | null = null;
  private currency: string | null = 'USD';

  constructor(accountType: 'demo' | 'real') {
    this.accountType = accountType;
  }

  getHealth() {
    return {
      connected: this.connected && this.ws?.readyState === WebSocket.OPEN,
      accountLoginId: this.accountLoginId,
      scopes: [...this.scopes],
      scopesValid: this.scopesValid,
      scopesReason: this.scopesReason,
      balance: this.balance,
      currency: this.currency,
    };
  }

  private rejectAllPending(reason: string) {
    for (const [, p] of this.pendingRpcs.entries()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pendingRpcs.clear();
  }

  async ensureConnected(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.connected) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.openAndAuthorize().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async openAndAuthorize(): Promise<void> {
    const token = getServerEnvToken(this.accountType);
    if (!token) {
      throw new Error(
        this.accountType === 'real'
          ? 'Token de Conta Real (DERIV_REAL_TOKEN) não configurado no servidor.'
          : 'Token de Conta Demo (DERIV_DEMO_TOKEN ou DERIV_API_KEY) não configurado no servidor.'
      );
    }

    const wsInfo = await getDerivWebSocketUrl('', '', this.accountType);
    if (!wsInfo.success || !wsInfo.url) {
      throw new Error(wsInfo.error || 'Falha ao obter endpoint WebSocket da Deriv no servidor.');
    }

    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // ignora erro de fechamento
      }
      this.ws = null;
    }

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsInfo.url!);
      this.ws = ws;

      const openTimeout = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignora
        }
        reject(new Error('Timeout ao abrir WebSocket Deriv no servidor.'));
      }, 12_000);

      ws.on('open', () => {
        clearTimeout(openTimeout);
        resolve();
      });

      ws.on('error', (err) => {
        clearTimeout(openTimeout);
        this.connected = false;
        reject(err instanceof Error ? err : new Error('Erro de conexão WebSocket Deriv no servidor.'));
      });

      ws.on('close', () => {
        this.connected = false;
        this.rejectAllPending('Conexão WebSocket do servidor com a Deriv foi encerrada.');
      });

      ws.on('message', (rawData) => {
        this.handleMessage(String(rawData));
      });
    });

    if (wsInfo.authMode === 'classic') {
      const authRes = await this.sendRawRpc({ authorize: token }, 12_000);
      if (authRes?.error) {
        throw new Error(authRes.error.message || 'Falha na autorização clássica Deriv no servidor.');
      }
      const auth = authRes?.authorize;
      const reportedScopes: string[] = Array.isArray(auth?.scopes) ? auth.scopes : [];
      const scopeCheck = validateDerivTokenScopes(reportedScopes, this.accountType);
      this.scopes = reportedScopes;
      this.scopesValid = scopeCheck.valid;
      this.scopesReason = scopeCheck.reason;
      this.accountLoginId = auth?.loginid ? String(auth.loginid) : null;
      this.balance = typeof auth?.balance === 'number' ? auth.balance : null;
      this.currency = auth?.currency ? String(auth.currency) : 'USD';

      if (!scopeCheck.valid) {
        try {
          const activeSocket = this.ws as WebSocket | null;
          activeSocket?.close();
        } catch {
          // ignora
        }
        this.connected = false;
        throw new Error(scopeCheck.reason);
      }
    } else {
      // Modo OTP PAT: consulta saldo inicial no túnel já autenticado
      const balRes = await this.sendRawRpc({ balance: 1 }, 10_000).catch(() => null);
      if (balRes?.balance) {
        this.balance = typeof balRes.balance.balance === 'number' ? balRes.balance.balance : null;
        this.currency = balRes.balance.currency ? String(balRes.balance.currency) : 'USD';
        this.accountLoginId = balRes.balance.loginid
          ? String(balRes.balance.loginid)
          : wsInfo.resolvedAccountId || null;
      } else {
        this.accountLoginId = wsInfo.resolvedAccountId || null;
      }
      this.scopes = ['read', 'trade'];
      this.scopesValid = true;
      this.scopesReason = 'Sessão OTP autenticada estritamente no servidor.';
    }

    this.connected = true;
  }

  private handleMessage(raw: string) {
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (data?.msg_type === 'balance' && data?.balance) {
      if (typeof data.balance.balance === 'number') {
        this.balance = data.balance.balance;
      }
    }

    if (data?.msg_type === 'proposal_open_contract' && data?.proposal_open_contract) {
      const poc = data.proposal_open_contract;
      const cid = Number(poc.contract_id);
      if (Number.isFinite(cid) && this.contractWaiters.has(cid)) {
        const isSettled =
          poc.is_sold === 1 ||
          poc.is_sold === true ||
          poc.status === 'won' ||
          poc.status === 'lost';
        if (isSettled) {
          const waiter = this.contractWaiters.get(cid)!;
          this.contractWaiters.delete(cid);
          clearTimeout(waiter.timer);
          waiter.resolve(poc);
        }
      }
    }

    const reqId = Number(data?.req_id);
    if (Number.isFinite(reqId) && this.pendingRpcs.has(reqId)) {
      const pending = this.pendingRpcs.get(reqId)!;
      this.pendingRpcs.delete(reqId);
      clearTimeout(pending.timer);
      pending.resolve(data);
    }
  }

  private sendRawRpc(payload: Record<string, any>, timeoutMs = 12_000): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket Deriv no servidor não está conectado.'));
        return;
      }
      const reqId = this.nextReqId++;
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(reqId);
        reject(new Error('Timeout na resposta da Deriv (servidor).'));
      }, timeoutMs);

      this.pendingRpcs.set(reqId, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ ...payload, req_id: reqId }));
      } catch (err: any) {
        clearTimeout(timer);
        this.pendingRpcs.delete(reqId);
        reject(err instanceof Error ? err : new Error('Falha ao enviar mensagem ao WebSocket Deriv.'));
      }
    });
  }

  async rpc(payload: Record<string, any>, timeoutMs = 12_000): Promise<any> {
    await this.ensureConnected();
    return this.sendRawRpc(payload, timeoutMs);
  }

  async executeTrade(intent: ValidatedOrderIntent): Promise<ServerExecutedTradeResult> {
    await this.ensureConnected();

    if (!this.scopesValid) {
      return {
        status: 'rejected',
        contractId: null,
        profitUsd: null,
        exitDigit: null,
        reason: this.scopesReason,
      };
    }

    const stakeRounded = Math.round(intent.stakeUsd * 100) / 100;
    const parameters: Record<string, any> = {
      amount: stakeRounded,
      basis: 'stake',
      contract_type: intent.contractType,
      currency: this.currency || 'USD',
      duration: intent.durationTicks,
      duration_unit: 't',
      symbol: intent.symbol,
    };

    if (
      typeof intent.barrier === 'number' &&
      ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(intent.contractType)
    ) {
      parameters.barrier = String(intent.barrier);
    }

    const buyRes = await this.rpc(
      {
        buy: 1,
        price: stakeRounded,
        parameters,
      },
      12_000
    );

    if (buyRes?.error || !buyRes?.buy?.contract_id) {
      return {
        status: 'rejected',
        contractId: null,
        profitUsd: null,
        exitDigit: null,
        reason: buyRes?.error?.message || 'Ordem rejeitada pela corretora Deriv.',
      };
    }

    const contractId = Number(buyRes.buy.contract_id);
    if (typeof buyRes.buy.balance_after === 'number') {
      this.balance = buyRes.buy.balance_after;
    }

    // Assina liquidação do contrato por contract_id no servidor
    const settlementPromise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.contractWaiters.delete(contractId);
        reject(new Error('Timeout aguardando liquidação do contrato no servidor.'));
      }, 28_000);
      this.contractWaiters.set(contractId, { resolve, reject, timer });
    });

    await this.rpc({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 }, 8_000)
      .then((firstPoc) => {
        const poc = firstPoc?.proposal_open_contract;
        if (
          poc &&
          (poc.is_sold === 1 || poc.is_sold === true || poc.status === 'won' || poc.status === 'lost') &&
          this.contractWaiters.has(contractId)
        ) {
          const waiter = this.contractWaiters.get(contractId)!;
          this.contractWaiters.delete(contractId);
          clearTimeout(waiter.timer);
          waiter.resolve(poc);
        }
      })
      .catch(() => {
        // Fallback: waiter continua ouvindo ou expira em reconciliation
      });

    try {
      const poc = await settlementPromise;
      const profitUsd = Number(Number(poc?.profit ?? 0).toFixed(2));
      const won = poc?.status === 'won' || profitUsd > 0;
      const exitDigit =
        poc?.exit_tick_display_value !== undefined
          ? extractOfficialLastDigit(poc.exit_tick_display_value).lastDigit
          : poc?.exit_tick !== undefined
          ? extractOfficialLastDigit(poc.exit_tick).lastDigit
          : null;

      // Atualiza saldo após liquidação
      const balRes = await this.rpc({ balance: 1 }, 5_000).catch(() => null);
      if (typeof balRes?.balance?.balance === 'number') {
        this.balance = balRes.balance.balance;
      }

      return {
        status: won ? 'won' : 'lost',
        contractId,
        profitUsd,
        exitDigit,
        balanceAfter: this.balance,
      };
    } catch (err: any) {
      // Última tentativa de reconciliação direta por contract_id
      const recon = await this.rpc({ proposal_open_contract: 1, contract_id: contractId }, 6_000).catch(
        () => null
      );
      const poc = recon?.proposal_open_contract;
      if (poc && (poc.is_sold === 1 || poc.is_sold === true || poc.status === 'won' || poc.status === 'lost')) {
        const profitUsd = Number(Number(poc.profit ?? 0).toFixed(2));
        const won = poc.status === 'won' || profitUsd > 0;
        const exitDigit =
          poc?.exit_tick_display_value !== undefined
            ? extractOfficialLastDigit(poc.exit_tick_display_value).lastDigit
            : null;
        return {
          status: won ? 'won' : 'lost',
          contractId,
          profitUsd,
          exitDigit,
          balanceAfter: this.balance,
        };
      }
      return {
        status: 'unknown',
        contractId,
        profitUsd: null,
        exitDigit: null,
        balanceAfter: this.balance,
        reason: err?.message || 'Contrato comprado mas liquidação não confirmada dentro do prazo.',
      };
    }
  }
}

class LiveDerivWsExecutor implements DerivOrderExecutor {
  private readonly connections: Record<'demo' | 'real', ServerDerivWsConnection> = {
    demo: new ServerDerivWsConnection('demo'),
    real: new ServerDerivWsConnection('real'),
  };

  getConnection(accountType: 'demo' | 'real'): ServerDerivWsConnection {
    return this.connections[accountType];
  }

  getConnectionHealth(accountType: 'demo' | 'real') {
    return this.connections[accountType].getHealth();
  }

  async executeTrade(intent: ValidatedOrderIntent): Promise<ServerExecutedTradeResult> {
    return this.connections[intent.accountType].executeTrade(intent);
  }
}

export class DerivDigitsServerGateway {
  private readonly db: DerivDigitsLedgerDb;
  private readonly executor: DerivOrderExecutor;
  private readonly tokenCheck: (accountType: 'demo' | 'real') => boolean;

  constructor(options?: {
    db?: DerivDigitsLedgerDb;
    executor?: DerivOrderExecutor;
    tokenCheck?: (accountType: 'demo' | 'real') => boolean;
  }) {
    this.db = options?.db ?? getDerivDigitsLedgerDb();
    this.executor = options?.executor ?? new LiveDerivWsExecutor();
    this.tokenCheck = options?.tokenCheck ?? isServerTokenConfigured;
  }

  getStatus(accountType: 'demo' | 'real' = 'demo'): ServerGatewayStatusSnapshot {
    const policy = this.db.getServerPolicy();
    const dailyRisk = this.db.getTodayDailyRiskSummary(accountType);
    const demoTokenConfigured = this.tokenCheck('demo');
    const realTokenConfigured = this.tokenCheck('real');
    const wsHealth = this.executor.getConnectionHealth
      ? this.executor.getConnectionHealth(accountType)
      : {
          connected: false,
          accountLoginId: null,
          scopes: [],
          scopesValid: true,
          scopesReason: 'Gateway pronto.',
          balance: null,
          currency: 'USD',
        };

    const realAccountReady =
      realTokenConfigured && !policy.killSwitchActive && wsHealth.scopesValid;

    return {
      accountType,
      policy,
      dailyRisk,
      allowedSymbols: ALLOWED_DIGITS_SYMBOLS,
      allowedContracts: ALLOWED_DIGITS_CONTRACTS,
      demoTokenConfigured,
      realTokenConfigured,
      realAccountReady,
      wsHealth,
      recentIntents: this.db.listRecentIntents(accountType, 25),
      recentAuditEvents: this.db.listAuditEvents(20),
    };
  }

  setKillSwitch(rawBody: unknown): { ok: boolean; status: number; policy?: ServerPolicyState; error?: string } {
    const parsed = killSwitchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        status: 400,
        error: parsed.error.issues[0]?.message || 'Parâmetros de kill switch inválidos.',
      };
    }
    const policy = this.db.setKillSwitchState(parsed.data.active, parsed.data.reason);
    return { ok: true, status: 200, policy };
  }

  updatePolicy(rawBody: unknown): { ok: boolean; status: number; policy?: ServerPolicyState; error?: string } {
    const parsed = updatePolicySchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        status: 400,
        error: parsed.error.issues[0]?.message || 'Parâmetros de política do servidor inválidos.',
      };
    }
    const policy = this.db.updateServerPolicy(parsed.data);
    return { ok: true, status: 200, policy };
  }

  async submitOrderIntent(rawBody: unknown): Promise<SubmitIntentResponse> {
    const parsed = orderIntentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        httpStatus: 400,
        idempotentReplay: false,
        record: null,
        error: parsed.error.issues[0]?.message || 'Payload de intenção de ordem inválido.',
      };
    }

    const intent = parsed.data;

    // 1) Idempotência estrita no banco: se a chave já existe, retorna o registro gravado sem reexecutar
    const existing = this.db.getIntentByIdempotencyKey(intent.idempotencyKey);
    if (existing) {
      return {
        ok: existing.status === 'won' || existing.status === 'lost' || existing.status === 'pending',
        httpStatus: 200,
        idempotentReplay: true,
        record: existing,
        error: existing.rejectionReason || undefined,
      };
    }

    // 2) Política autoritativa do servidor (kill switch, ativos, contratos, stake máx, perda diária, conta real)
    const policy = this.db.getServerPolicy();
    const dailyRisk = this.db.getTodayDailyRiskSummary(intent.accountType);
    const evaluation = evaluateServerOrderPolicy({
      intent,
      policy,
      dailyRisk,
      realTokenConfigured: this.tokenCheck('real'),
    });

    if (!evaluation.allowed) {
      const { record } = this.db.insertIntentIfAbsent(intent, 'rejected', evaluation.reason);
      this.db.appendAuditEvent(
        `ORDER_BLOCKED_${evaluation.code}`,
        intent.accountType,
        `${intent.symbol} ${intent.contractType}${intent.barrier ?? ''} $${intent.stakeUsd.toFixed(2)}: ${evaluation.reason}`
      );
      return {
        ok: false,
        httpStatus: evaluation.code === 'KILL_SWITCH_ACTIVE' ? 423 : 403,
        idempotentReplay: false,
        record,
        error: evaluation.reason,
        policyCode: evaluation.code,
      };
    }

    // 3) Reserva atômica no banco antes de enviar ordem à Deriv (impede corrida duplicada com a mesma chave)
    const reservation = this.db.insertIntentIfAbsent(intent, 'pending', null);
    if (!reservation.inserted) {
      return {
        ok: reservation.record.status !== 'rejected',
        httpStatus: 200,
        idempotentReplay: true,
        record: reservation.record,
      };
    }

    // 4) Execução exclusivamente via WebSocket do servidor
    try {
      const execResult = await this.executor.executeTrade(intent);
      const finalized = this.db.finalizeIntent({
        idempotencyKey: intent.idempotencyKey,
        status: execResult.status,
        contractId: execResult.contractId,
        profitUsd: execResult.profitUsd,
        exitDigit: execResult.exitDigit,
        rejectionReason: execResult.reason ?? null,
      });

      this.db.appendAuditEvent(
        `ORDER_${execResult.status.toUpperCase()}`,
        intent.accountType,
        `${intent.symbol} ${intent.contractType}${intent.barrier ?? ''} $${intent.stakeUsd.toFixed(2)} -> ${execResult.status}${
          execResult.profitUsd !== null ? ` ($${execResult.profitUsd.toFixed(2)})` : ''
        }`
      );

      return {
        ok: execResult.status === 'won' || execResult.status === 'lost',
        httpStatus: execResult.status === 'rejected' ? 422 : 200,
        idempotentReplay: false,
        record: finalized,
        balanceAfter: execResult.balanceAfter ?? null,
        error: execResult.reason,
      };
    } catch (err: any) {
      const errMsg = err?.message || 'Erro inesperado na execução do servidor.';
      const finalized = this.db.finalizeIntent({
        idempotencyKey: intent.idempotencyKey,
        status: 'rejected',
        rejectionReason: errMsg,
      });
      this.db.appendAuditEvent('ORDER_ERROR', intent.accountType, errMsg);
      return {
        ok: false,
        httpStatus: 502,
        idempotentReplay: false,
        record: finalized,
        error: errMsg,
      };
    }
  }

  async fetchServerHistory(params: {
    symbol: string;
    targetCount: number;
    accountType: 'demo' | 'real';
  }): Promise<{
    digits: number[];
    epochs: number[];
    totalFetched: number;
    startEpoch: number;
    endEpoch: number;
  }> {
    if (!(this.executor instanceof LiveDerivWsExecutor)) {
      throw new Error('Executor atual não suporta download de histórico.');
    }
    const conn = this.executor.getConnection(params.accountType);
    const safeTarget = Math.max(500, Math.min(25_000, Math.round(params.targetCount)));
    const allPrices: number[] = [];
    const allEpochs: number[] = [];
    let endCursor: string | number = 'latest';
    const maxPages = Math.ceil(safeTarget / 4500) + 2;

    for (let page = 0; page < maxPages && allPrices.length < safeTarget; page++) {
      const count = Math.min(5000, safeTarget - allPrices.length + 1);
      const res = await conn.rpc(
        {
          ticks_history: params.symbol,
          end: endCursor,
          count,
          style: 'ticks',
        },
        15_000
      );
      if (res?.error) {
        throw new Error(res.error.message || 'Erro ao baixar histórico de ticks no servidor.');
      }
      const prices: any[] = res?.history?.prices || [];
      const times: number[] = res?.history?.times || [];
      if (prices.length === 0 || times.length === 0) break;

      const chunkDigits = prices.map((p) => extractOfficialLastDigit(p).lastDigit);
      if (page === 0) {
        allPrices.push(...chunkDigits);
        allEpochs.push(...times);
      } else {
        allPrices.unshift(...chunkDigits);
        allEpochs.unshift(...times);
      }
      const oldestEpoch = times[0];
      if (!oldestEpoch || oldestEpoch === endCursor) break;
      endCursor = oldestEpoch - 1;
    }

    const startIdx = Math.max(0, allPrices.length - safeTarget);
    const digits = allPrices.slice(startIdx);
    const epochs = allEpochs.slice(startIdx);

    return {
      digits,
      epochs,
      totalFetched: digits.length,
      startEpoch: epochs[0] ?? 0,
      endEpoch: epochs[epochs.length - 1] ?? 0,
    };
  }

  async fetchServerPayouts(params: {
    symbol: string;
    durationTicks: number;
    baseStakeUsd: number;
    accountType: 'demo' | 'real';
  }): Promise<LiveDigitPayoutMap> {
    if (!(this.executor instanceof LiveDerivWsExecutor)) {
      throw new Error('Executor atual não suporta consulta de payouts.');
    }
    const conn = this.executor.getConnection(params.accountType);
    const stake = Math.max(0.35, Math.round(params.baseStakeUsd * 100) / 100);
    const duration = Math.max(1, Math.min(10, Math.round(params.durationTicks)));

    const fetchRatio = async (contractType: DigitContractCode, barrier?: number): Promise<number | null> => {
      const req: Record<string, any> = {
        proposal: 1,
        amount: stake,
        basis: 'stake',
        contract_type: contractType,
        currency: 'USD',
        duration,
        duration_unit: 't',
        symbol: params.symbol,
      };
      if (typeof barrier === 'number') {
        req.barrier = String(barrier);
      }
      const res = await conn.rpc(req, 8_000).catch(() => null);
      const payout = Number(res?.proposal?.payout);
      const ask = Number(res?.proposal?.ask_price || stake);
      if (Number.isFinite(payout) && Number.isFinite(ask) && ask > 0 && payout > ask) {
        return Number(((payout - ask) / ask).toFixed(4));
      }
      return null;
    };

    const [r70, r80, r60, r50, rEven, rMatch, rDiff] = await Promise.all([
      fetchRatio('DIGITUNDER', 7),
      fetchRatio('DIGITUNDER', 8),
      fetchRatio('DIGITUNDER', 6),
      fetchRatio('DIGITUNDER', 5),
      fetchRatio('DIGITEVEN'),
      fetchRatio('DIGITMATCH', 0),
      fetchRatio('DIGITDIFF', 0),
    ]);

    const payout70 = r70 ?? 0.39;
    const payout80 = r80 ?? 0.21;
    const payout60 = r60 ?? 0.62;
    const payout50 = r50 ?? 0.95;
    const payoutEvenOdd = rEven ?? payout50;
    const payoutMatch = rMatch ?? 7.9;
    const payoutDiff = rDiff ?? 0.09;

    return {
      payout70,
      payout80,
      payout60,
      payout50,
      payoutEvenOdd,
      payoutMatch,
      payoutDiff,
      quotedStakeUsd: stake,
      benchmarkPayout70: payout70,
      benchmarkPayout80: payout80,
      benchmarkPayout60: payout60,
      benchmarkPayout50: payout50,
      benchmarkPayoutEvenOdd: payoutEvenOdd,
      benchmarkPayoutMatch: payoutMatch,
      benchmarkPayoutDiff: payoutDiff,
      source: 'DERIV_LIVE_PROPOSAL',
      updatedAtMs: Date.now(),
    };
  }
}

const globalForGateway = globalThis as unknown as {
  __derivDigitsServerGateway?: DerivDigitsServerGateway;
};

export function getDerivDigitsServerGateway(): DerivDigitsServerGateway {
  if (!globalForGateway.__derivDigitsServerGateway) {
    globalForGateway.__derivDigitsServerGateway = new DerivDigitsServerGateway();
  }
  return globalForGateway.__derivDigitsServerGateway;
}
