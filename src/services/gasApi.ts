// /src/services/gasApi.ts
// Camada de comunicação resiliente com Google Apps Script (Web App) + Modo Local/Demonstração

import { sanitizeData } from './utils/sanitize-data';

export type UserRole = 'ADMIN' | 'PADRAO';

export interface ClaritasUser {
  id: string;
  uid: string;
  nome: string;
  displayName: string;
  login: string;
  email: string;
  photoURL?: string;
  nivel: UserRole;
  grupoOuSetor?: string;
  cargoOuFuncao?: string;
  ativo: 'SIM' | 'NAO';
  emailVerified: boolean;
  precisaTrocarSenha?: boolean;
  falhasLogin?: number;
  bloqueadoAte?: string;
  preferencias?: {
    email?: string;
    photoURL?: string;
    inactivityMinutes?: number;
    resetRequested?: boolean;
    resetRequestedAt?: string;
    solicitadoEm?: string;
    [key: string]: unknown;
  };
}

export interface GasSession {
  token: string;
  user: ClaritasUser;
  loggedInAt: string;
}

export interface AuditLogRow {
  dataHora: string;
  usuario: string;
  acao: string;
  referencia: string;
  detalhes: string;
}

export interface VersionSnapshot {
  id: string;
  entidade: string;
  registroId: string;
  usuario: string;
  dataHora: string;
  resumo: string;
  snapshot: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  size: number;
  folder: string;
  createdAt: string;
  compressed?: boolean;
}

export interface EditLockState {
  acquired: boolean;
  lockedBy: string;
  lockedById: string;
  expiresAt?: string;
}

export type SyncStatusMode = 'local' | 'idle' | 'syncing' | 'synced' | 'error';
export type CloudSyncState =
  | 'saved_local'
  | 'sync_pending'
  | 'syncing'
  | 'synced'
  | 'sync_failed';

export interface SyncStatusState {
  mode: SyncStatusMode;
  cloudState: CloudSyncState;
  lastError: string | null;
  lastSyncedAt: string | null;
  pendingCount: number;
}

export type SyncQueueAction = 'SALVAR_REGISTRO' | 'EXCLUIR_REGISTRO' | 'SINCRONIZAR_LOTE';

export interface PersistentSyncOperation {
  id: string; // clientRequestId (idempotente no backend GAS)
  userId: string;
  entity: SheetEntity;
  recordId?: string;
  action: SyncQueueAction;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  lastError: string | null;
  status: 'sync_pending' | 'syncing' | 'sync_failed';
}

export type SheetEntity =
  | 'Transacoes'
  | 'Metas'
  | 'Orcamento'
  | 'Performance_Robos'
  | 'Logs_Decisoes'
  | 'Historico_Evolucao'
  | 'Perfis_Ativos'
  | 'Logs_Preditivos'
  | 'Decisoes_Conselho'
  | 'Modelos_Preditivos'
  | 'Backtests'
  | 'Benchmarks_Ollama'
  | 'Ticks_Digitos'
  | 'Trades_HF'
  | 'Memoria_Quant'
  | 'Calibracao_Crypto'
  | 'Estatisticas_Edge'
  | 'Estudo_Eventos'
  | 'Trades_Live_Crypto'
  | 'Trades_Shadow_Crypto';

const GAS_URL_KEY = 'claritas_gas_url_v1';
const DEFAULT_GAS_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbxGFe3-3MBsTdBrd0yXRrBRUb_pWvmnCrzMxDRba29b0BgeLpzZPXvlDZCit9f5ZOtWpw/exec';
const SESSION_KEY = 'claritas_session_v1';
const DEMO_USERS_KEY = 'claritas_demo_users_v1';
const DEMO_LOGS_KEY = 'claritas_demo_logs_v1';
const DEMO_VERSIONS_KEY = 'claritas_demo_versions_v1';
const DEMO_DRIVE_KEY = 'claritas_demo_drive_v1';
const DEMO_DRIVE_CFG_KEY = 'claritas_demo_drive_cfg_v1';

const SYNC_QUEUE_KEY = 'claritas_sync_queue_v1';
const POST_TIMEOUT_MS = 15000;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

const LOCAL_ONLY_SENTINEL = '__LOCAL__';

export function getGasUrl(): string {
  if (isBrowser()) {
    const saved = window.localStorage.getItem(GAS_URL_KEY)?.trim();
    if (saved === LOCAL_ONLY_SENTINEL) return '';
    if (saved) return saved;
  }
  return (process.env.NEXT_PUBLIC_GAS_WEBAPP_URL || DEFAULT_GAS_WEBAPP_URL).trim();
}

export function setGasUrl(url: string): void {
  if (!isBrowser()) return;
  const cleaned = url.trim();
  if (!cleaned) {
    window.localStorage.setItem(GAS_URL_KEY, LOCAL_ONLY_SENTINEL);
    updateSyncStatus({ mode: 'local', cloudState: 'saved_local', lastError: null });
  } else {
    window.localStorage.setItem(GAS_URL_KEY, cleaned);
    updateSyncStatus({
      mode: persistentSyncQueue.length > 0 ? 'error' : 'idle',
      cloudState: deriveCloudStateFromQueue(),
      lastError: null,
    });
  }
}

export function isGasConfigured(): boolean {
  const url = getGasUrl();
  return url.startsWith('https://script.google.com/') || url.startsWith('https://script.googleusercontent.com/');
}

export function getStoredSession(): GasSession | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GasSession;
    if (!parsed?.token || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: GasSession | null): void {
  if (!isBrowser()) return;
  if (!session) {
    window.localStorage.removeItem(SESSION_KEY);
    return;
  }
  // Nunca salva senha ou hash no localStorage
  const safeUser: ClaritasUser = {
    id: session.user.id,
    uid: session.user.uid || session.user.id,
    nome: session.user.nome || session.user.displayName || 'Usuário',
    displayName: session.user.displayName || session.user.nome || 'Usuário',
    login: session.user.login,
    email: session.user.email,
    photoURL: session.user.photoURL || session.user.preferencias?.photoURL,
    nivel: session.user.nivel === 'ADMIN' ? 'ADMIN' : 'PADRAO',
    grupoOuSetor: session.user.grupoOuSetor || '',
    cargoOuFuncao: session.user.cargoOuFuncao || '',
    ativo: session.user.ativo || 'SIM',
    emailVerified: true,
    precisaTrocarSenha: Boolean(session.user.precisaTrocarSenha),
    preferencias: session.user.preferencias || {},
  };
  window.localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      token: session.token,
      user: safeUser,
      loggedInAt: session.loggedInAt || new Date().toISOString(),
    })
  );
}

export function createClientRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// ============================================================================
// STATUS GLOBAL DE SINCRONIZAÇÃO & FILA PERSISTENTE (SOBREVIVE AO RELOAD)
// ============================================================================

type SyncListener = (state: SyncStatusState) => void;
const syncListeners = new Set<SyncListener>();
let persistentSyncQueue: PersistentSyncOperation[] = [];
let inflightRetry: Promise<{
  synced: number;
  remaining: number;
  lastError: string | null;
  syncedEntities: SheetEntity[];
}> | null = null;
let onlineRetryBound = false;

function deriveCloudStateFromQueue(): CloudSyncState {
  if (!isGasConfigured()) return 'saved_local';
  if (persistentSyncQueue.length === 0) return 'synced';
  if (persistentSyncQueue.some((op) => op.status === 'syncing')) return 'syncing';
  if (persistentSyncQueue.some((op) => op.status === 'sync_failed')) return 'sync_failed';
  return 'sync_pending';
}

function deriveModeFromCloudState(cloudState: CloudSyncState): SyncStatusMode {
  switch (cloudState) {
    case 'saved_local':
      return isGasConfigured() ? 'idle' : 'local';
    case 'syncing':
      return 'syncing';
    case 'synced':
      return 'synced';
    case 'sync_failed':
      return 'error';
    case 'sync_pending':
      return 'syncing';
    default:
      return isGasConfigured() ? 'idle' : 'local';
  }
}

function readQueueFromStorage(): PersistentSyncOperation[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(SYNC_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PersistentSyncOperation =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.userId === 'string' &&
        typeof item.entity === 'string' &&
        typeof item.action === 'string' &&
        item.payload &&
        typeof item.payload === 'object'
    );
  } catch {
    return [];
  }
}

function persistQueueToStorage(): void {
  if (!isBrowser()) return;
  try {
    if (persistentSyncQueue.length === 0) {
      window.localStorage.removeItem(SYNC_QUEUE_KEY);
    } else {
      window.localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(persistentSyncQueue));
    }
  } catch {
    // Quota excedida: mantém fila em memória sem quebrar operação local
  }
}

let currentSyncState: SyncStatusState = {
  mode: isGasConfigured() ? 'idle' : 'local',
  cloudState: isGasConfigured() ? 'synced' : 'saved_local',
  lastError: null,
  lastSyncedAt: null,
  pendingCount: 0,
};

function emitSyncStatus() {
  const snapshot: SyncStatusState = {
    ...currentSyncState,
    pendingCount: persistentSyncQueue.length,
  };
  syncListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // ignore listener errors
    }
  });
}

export function hydratePersistentSyncQueue(): PersistentSyncOperation[] {
  persistentSyncQueue = readQueueFromStorage().map((op) => ({
    ...op,
    // Se a aba fechou no meio de um envio, volta para sync_pending para reenvio seguro
    status: op.status === 'syncing' ? 'sync_pending' : op.status,
  }));

  const cloudState =
    persistentSyncQueue.length > 0
      ? deriveCloudStateFromQueue()
      : isGasConfigured()
      ? 'synced'
      : 'saved_local';
  const lastOpError =
    persistentSyncQueue.find((op) => op.lastError)?.lastError ?? null;

  currentSyncState = {
    ...currentSyncState,
    mode:
      persistentSyncQueue.length > 0
        ? deriveModeFromCloudState(cloudState)
        : isGasConfigured()
        ? 'idle'
        : 'local',
    cloudState,
    lastError: lastOpError,
    pendingCount: persistentSyncQueue.length,
  };
  emitSyncStatus();
  return [...persistentSyncQueue];
}

// Hidrata fila persistida ao carregar no navegador e agenda retry quando a rede voltar
if (isBrowser()) {
  hydratePersistentSyncQueue();
  if (!onlineRetryBound) {
    onlineRetryBound = true;
    window.addEventListener('online', () => {
      if (persistentSyncQueue.length > 0 && isGasConfigured()) {
        const session = getStoredSession();
        void retryPendingSync(session?.user?.id);
      }
    });
  }
}

export function updateSyncStatus(partial: Partial<SyncStatusState>): void {
  const nextCloudState =
    partial.cloudState ||
    (partial.mode === 'local'
      ? 'saved_local'
      : partial.mode === 'syncing'
      ? 'syncing'
      : partial.mode === 'synced'
      ? 'synced'
      : partial.mode === 'error'
      ? 'sync_failed'
      : currentSyncState.cloudState);

  currentSyncState = {
    ...currentSyncState,
    ...partial,
    cloudState: nextCloudState,
    pendingCount: persistentSyncQueue.length,
  };
  emitSyncStatus();
}

export function getSyncStatus(): SyncStatusState {
  return { ...currentSyncState, pendingCount: persistentSyncQueue.length };
}

export function subscribeSyncStatus(listener: SyncListener): () => void {
  syncListeners.add(listener);
  listener(getSyncStatus());
  return () => {
    syncListeners.delete(listener);
  };
}

export function getPendingSyncQueue(userId?: string): PersistentSyncOperation[] {
  if (!userId) return persistentSyncQueue.map((op) => ({ ...op }));
  return persistentSyncQueue
    .filter((op) => op.userId === userId)
    .map((op) => ({ ...op }));
}

export function getPendingDeletedIds(userId: string, entity: SheetEntity): Set<string> {
  const ids = new Set<string>();
  for (const op of persistentSyncQueue) {
    if (op.userId !== userId || op.entity !== entity) continue;
    if (op.action === 'EXCLUIR_REGISTRO' && op.recordId) {
      ids.add(String(op.recordId));
    } else if (op.action === 'SINCRONIZAR_LOTE') {
      const batch = op.payload?.deletedIds;
      if (Array.isArray(batch)) {
        batch.forEach((id) => ids.add(String(id)));
      }
    }
  }
  return ids;
}

/**
 * Enfileira uma operação de forma persistente com deduplicação por (userId, entity, recordId),
 * garantindo que múltiplas edições ou exclusões nunca gerem duplicatas na nuvem.
 */
export function enqueuePersistentSyncOp(input: {
  id?: string;
  userId: string;
  entity: SheetEntity;
  recordId?: string;
  action: SyncQueueAction;
  payload: Record<string, unknown>;
}): PersistentSyncOperation {
  const now = new Date().toISOString();
  const opId =
    input.id ||
    (typeof input.payload.clientRequestId === 'string' && input.payload.clientRequestId) ||
    createClientRequestId();

  const normalizedPayload: Record<string, unknown> = sanitizeData({
    ...input.payload,
    clientRequestId: opId,
  });

  if (input.recordId) {
    const existingIdx = persistentSyncQueue.findIndex(
      (item) =>
        item.userId === input.userId &&
        item.entity === input.entity &&
        item.recordId === input.recordId
    );
    if (existingIdx >= 0) {
      const existing = persistentSyncQueue[existingIdx];
      // Se novo comando é exclusão, substitui qualquer upsert pendente do mesmo registro.
      // Se novo comando é upsert, coalescer com payload mais recente preservando idempotência.
      const merged: PersistentSyncOperation = {
        ...existing,
        id: opId,
        action: input.action,
        payload: normalizedPayload,
        updatedAt: now,
        status: 'sync_pending',
        lastError: null,
      };
      persistentSyncQueue[existingIdx] = merged;
      persistQueueToStorage();
      updateSyncStatus({
        mode: 'syncing',
        cloudState: 'sync_pending',
      });
      return merged;
    }
  } else {
    const existingById = persistentSyncQueue.findIndex((item) => item.id === opId);
    if (existingById >= 0) {
      persistentSyncQueue[existingById] = {
        ...persistentSyncQueue[existingById],
        payload: normalizedPayload,
        updatedAt: now,
        status: 'sync_pending',
      };
      persistQueueToStorage();
      emitSyncStatus();
      return persistentSyncQueue[existingById];
    }
  }

  const created: PersistentSyncOperation = {
    id: opId,
    userId: input.userId,
    entity: input.entity,
    ...(input.recordId ? { recordId: input.recordId } : {}),
    action: input.action,
    payload: normalizedPayload,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    lastError: null,
    status: 'sync_pending',
  };

  persistentSyncQueue.push(created);
  persistQueueToStorage();
  updateSyncStatus({
    mode: 'syncing',
    cloudState: 'sync_pending',
  });
  return created;
}

export function markPersistentSyncOpSyncing(opId: string): void {
  const op = persistentSyncQueue.find((item) => item.id === opId);
  if (op) {
    op.status = 'syncing';
    op.updatedAt = new Date().toISOString();
    persistQueueToStorage();
  }
  updateSyncStatus({ mode: 'syncing', cloudState: 'syncing' });
}

export function removePersistentSyncOp(opId: string): void {
  const before = persistentSyncQueue.length;
  persistentSyncQueue = persistentSyncQueue.filter((item) => item.id !== opId);
  if (persistentSyncQueue.length !== before) {
    persistQueueToStorage();
  }
  const nextCloud = deriveCloudStateFromQueue();
  updateSyncStatus({
    mode: deriveModeFromCloudState(nextCloud),
    cloudState: nextCloud,
    lastError:
      nextCloud === 'synced'
        ? null
        : persistentSyncQueue.find((item) => item.lastError)?.lastError ?? null,
    lastSyncedAt: new Date().toISOString(),
  });
}

export function markPersistentSyncOpFailed(opId: string, errorMessage: string): void {
  const op = persistentSyncQueue.find((item) => item.id === opId);
  if (op) {
    op.status = 'sync_failed';
    op.attempts += 1;
    op.lastError = errorMessage;
    op.updatedAt = new Date().toISOString();
    persistQueueToStorage();
  }
  updateSyncStatus({
    mode: 'error',
    cloudState: 'sync_failed',
    lastError: errorMessage,
  });
}

export function clearSyncQueue(userId?: string): void {
  if (userId) {
    persistentSyncQueue = persistentSyncQueue.filter((op) => op.userId !== userId);
  } else {
    persistentSyncQueue = [];
  }
  persistQueueToStorage();
  const nextCloud =
    persistentSyncQueue.length > 0
      ? deriveCloudStateFromQueue()
      : isGasConfigured()
      ? 'synced'
      : 'saved_local';
  updateSyncStatus({
    mode:
      persistentSyncQueue.length > 0
        ? deriveModeFromCloudState(nextCloud)
        : isGasConfigured()
        ? 'idle'
        : 'local',
    cloudState: nextCloud,
    lastError: null,
    pendingCount: persistentSyncQueue.length,
  });
}

// ============================================================================
// CLIENTE HTTP ANTI-CORS (text/plain;charset=utf-8 + 15s timeout + 1 retry)
// ============================================================================

export interface GasResponse<T = Record<string, unknown>> {
  success: boolean;
  error?: string;
  message?: string;
  [key: string]: unknown;
  data?: T;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = POST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getGas<T = Record<string, unknown>>(
  params: Record<string, string | number | undefined>,
  overrideUrl?: string
): Promise<GasResponse<T>> {
  const baseUrl = (overrideUrl || getGasUrl()).trim();
  if (!baseUrl) {
    return { success: false, error: 'URL do Web App do Google Apps Script não configurada.' };
  }

  const session = getStoredSession();
  const query = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      query.set(k, String(v));
    }
  });
  if (!query.has('token') && session?.token) {
    query.set('token', session.token);
  }

  const fullUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}${query.toString()}`;

  let lastError = 'Erro de comunicação com o Google Apps Script.';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(fullUrl, { method: 'GET', redirect: 'follow' });
      if (!res.ok) {
        lastError = `HTTP ${res.status} ao ler a Planilha Google.`;
        if (attempt === 0) continue;
        return { success: false, error: lastError };
      }
      const json = (await res.json()) as GasResponse<T>;
      if (!json || typeof json.success !== 'boolean') {
        return { success: false, error: 'Resposta inválida do Web App do Apps Script.' };
      }
      return json;
    } catch (err: unknown) {
      lastError =
        err instanceof Error && err.name === 'AbortError'
          ? 'Tempo esgotado (15s) ao aguardar resposta do Apps Script.'
          : err instanceof Error
          ? err.message
          : 'Falha de rede ao consultar Apps Script.';
      if (attempt === 0) continue;
    }
  }
  return { success: false, error: lastError };
}

export async function postGasWithRetry<T = Record<string, unknown>>(
  payload: Record<string, unknown>,
  options?: {
    overrideUrl?: string;
    trackSync?: boolean;
    queueOnError?: boolean;
    includeToken?: boolean;
  }
): Promise<GasResponse<T>> {
  const baseUrl = (options?.overrideUrl || getGasUrl()).trim();
  if (!baseUrl) {
    return { success: false, error: 'URL do Web App do Google Apps Script não configurada.' };
  }

  const session = getStoredSession();
  const clientRequestId =
    typeof payload.clientRequestId === 'string' && payload.clientRequestId
      ? payload.clientRequestId
      : createClientRequestId();

  const bodyObj: Record<string, unknown> = sanitizeData({
    ...payload,
    clientRequestId,
    ...(options?.includeToken !== false && session?.token && !payload.token
      ? { token: session.token }
      : {}),
  });

  const trackSync = Boolean(options?.trackSync);
  if (trackSync) {
    updateSyncStatus({ mode: 'syncing' });
  }

  let lastError = 'Falha ao gravar na Planilha Google.';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // Regra obrigatória anti-CORS do Google Apps Script:
      // exatamente text/plain;charset=utf-8 e JSON stringificado no body (sem preflight OPTIONS)
      const res = await fetchWithTimeout(baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify(bodyObj),
        redirect: 'follow',
      });

      if (!res.ok) {
        lastError = `Erro HTTP ${res.status} no Apps Script.`;
        if (attempt === 0) continue;
        break;
      }

      const json = (await res.json()) as GasResponse<T>;
      if (!json || typeof json.success !== 'boolean') {
        lastError = 'Resposta inesperada do Apps Script.';
        break;
      }

      if (!json.success) {
        lastError = json.error || 'O Apps Script rejeitou a operação.';
        // Erros de negócio / permissão não precisam de retry cego no loop imediato
        if (trackSync) {
          updateSyncStatus({ mode: 'error', cloudState: 'sync_failed', lastError });
        }
        return json;
      }

      if (trackSync) {
        const nextCloud = persistentSyncQueue.length > 0 ? deriveCloudStateFromQueue() : 'synced';
        updateSyncStatus({
          mode: persistentSyncQueue.length > 0 ? deriveModeFromCloudState(nextCloud) : 'synced',
          cloudState: nextCloud,
          lastError: persistentSyncQueue.length > 0 ? currentSyncState.lastError : null,
          lastSyncedAt: new Date().toISOString(),
        });
      }
      return json;
    } catch (err: unknown) {
      lastError =
        err instanceof Error && err.name === 'AbortError'
          ? 'Timeout (15s) ao sincronizar com Google Apps Script.'
          : err instanceof Error
          ? err.message
          : 'Erro de rede ao sincronizar com a Planilha Google.';
      if (attempt === 0) continue;
    }
  }

  if (options?.queueOnError) {
    const inferredUserId =
      (typeof (bodyObj.record as Record<string, unknown> | undefined)?.userId === 'string'
        ? String((bodyObj.record as Record<string, unknown>).userId)
        : session?.user?.id || 'unknown');
    const inferredEntity = (typeof bodyObj.entity === 'string'
      ? bodyObj.entity
      : 'Transacoes') as SheetEntity;
    const inferredRecordId =
      typeof (bodyObj.record as Record<string, unknown> | undefined)?.id === 'string'
        ? String((bodyObj.record as Record<string, unknown>).id)
        : typeof bodyObj.id === 'string'
        ? bodyObj.id
        : undefined;
    const inferredAction = (typeof bodyObj.action === 'string'
      ? bodyObj.action
      : 'SALVAR_REGISTRO') as SyncQueueAction;

    const queued = enqueuePersistentSyncOp({
      id: clientRequestId,
      userId: inferredUserId,
      entity: inferredEntity,
      recordId: inferredRecordId,
      action: inferredAction,
      payload: bodyObj,
    });
    markPersistentSyncOpFailed(queued.id, lastError);
  } else if (trackSync) {
    updateSyncStatus({ mode: 'error', cloudState: 'sync_failed', lastError });
  }

  return { success: false, error: lastError };
}

export async function retryPendingSync(userId?: string): Promise<{
  synced: number;
  remaining: number;
  lastError: string | null;
  syncedEntities: SheetEntity[];
}> {
  if (!isGasConfigured()) {
    return {
      synced: 0,
      remaining: getPendingSyncQueue(userId).length,
      lastError: 'Planilha Google não configurada.',
      syncedEntities: [],
    };
  }

  if (inflightRetry) {
    const prev = await inflightRetry;
    if (getPendingSyncQueue(userId).length === 0) {
      return prev;
    }
  }

  const run = (async () => {
    const candidates = userId
      ? persistentSyncQueue.filter((op) => op.userId === userId)
      : [...persistentSyncQueue];

    if (candidates.length === 0) {
      const nextCloud = deriveCloudStateFromQueue();
      updateSyncStatus({
        mode: deriveModeFromCloudState(nextCloud),
        cloudState: nextCloud,
        lastError: null,
        lastSyncedAt: new Date().toISOString(),
      });
      return { synced: 0, remaining: 0, lastError: null, syncedEntities: [] as SheetEntity[] };
    }

    updateSyncStatus({ mode: 'syncing', cloudState: 'syncing' });
    let synced = 0;
    let lastError: string | null = null;
    const syncedEntitiesSet = new Set<SheetEntity>();

    for (const op of candidates) {
      // Verifica se ainda está na fila (pode ter sido substituída por edição mais nova)
      const currentOp = persistentSyncQueue.find((item) => item.id === op.id);
      if (!currentOp) continue;

      markPersistentSyncOpSyncing(currentOp.id);
      const res = await postGasWithRetry(currentOp.payload, {
        trackSync: false,
        queueOnError: false,
      });

      if (res.success) {
        synced++;
        syncedEntitiesSet.add(currentOp.entity);
        removePersistentSyncOp(currentOp.id);
      } else {
        lastError = res.error || 'Falha ao reenviar operação.';
        markPersistentSyncOpFailed(currentOp.id, lastError);
      }
    }

    const remainingForScope = getPendingSyncQueue(userId).length;
    const nextCloud = deriveCloudStateFromQueue();
    updateSyncStatus({
      mode: deriveModeFromCloudState(nextCloud),
      cloudState: nextCloud,
      lastError: remainingForScope === 0 ? null : lastError,
      lastSyncedAt: synced > 0 ? new Date().toISOString() : currentSyncState.lastSyncedAt,
    });

    return {
      synced,
      remaining: remainingForScope,
      lastError,
      syncedEntities: Array.from(syncedEntitiesSet),
    };
  })().finally(() => {
    inflightRetry = null;
  });

  inflightRetry = run;
  return run;
}

// ============================================================================
// MODO LOCAL / DEMONSTRAÇÃO (QUANDO A URL DO WEB APP AINDA NÃO FOI CONFIGURADA)
// ============================================================================

interface DemoStoredUser extends ClaritasUser {
  demoSecret: string; // Apenas em modo demonstração local; nunca usado quando GAS está ativo
  isProvisional?: boolean;
}

function formatNowBr(): string {
  return new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function getDemoUsers(): DemoStoredUser[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(DEMO_USERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoStoredUser[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  const seed: DemoStoredUser[] = [
    {
      id: 'usr_admin_001',
      uid: 'usr_admin_001',
      nome: 'Administrador Claritas',
      displayName: 'Administrador Claritas',
      login: 'admin',
      email: 'admin@claritas.local',
      nivel: 'ADMIN',
      grupoOuSetor: 'Administração',
      cargoOuFuncao: 'Administrador do Sistema',
      ativo: 'SIM',
      emailVerified: true,
      demoSecret: '123456',
      isProvisional: true,
      falhasLogin: 0,
      preferencias: { email: 'admin@claritas.local', inactivityMinutes: 15, resetRequested: false },
    },
  ];
  window.localStorage.setItem(DEMO_USERS_KEY, JSON.stringify(seed));
  return seed;
}

function saveDemoUsers(users: DemoStoredUser[]): void {
  if (!isBrowser()) return;
  window.localStorage.setItem(DEMO_USERS_KEY, JSON.stringify(users));
}

function appendDemoLog(usuario: string, acao: string, referencia: string, detalhes: string): void {
  if (!isBrowser()) return;
  const logs = getDemoLogs();
  logs.unshift({
    dataHora: formatNowBr(),
    usuario,
    acao,
    referencia,
    detalhes,
  });
  window.localStorage.setItem(DEMO_LOGS_KEY, JSON.stringify(logs.slice(0, 300)));
}

function getDemoLogs(): AuditLogRow[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(DEMO_LOGS_KEY);
    return raw ? (JSON.parse(raw) as AuditLogRow[]) : [];
  } catch {
    return [];
  }
}

function stripDemoUser(u: DemoStoredUser): ClaritasUser {
  const { demoSecret: _s, isProvisional: _p, ...safe } = u;
  return { ...safe, uid: safe.id, displayName: safe.nome, emailVerified: true };
}

// ============================================================================
// OPERAÇÕES DE AUTENTICAÇÃO, USUÁRIOS, AUDITORIA, VERSÕES E GOOGLE DRIVE
// ============================================================================

export async function pingGas(customUrl?: string): Promise<GasResponse> {
  const url = (customUrl || getGasUrl()).trim();
  if (!url) {
    return { success: false, error: 'Informe a URL do Web App do Google Apps Script.' };
  }
  return getGas({ action: 'PING' }, url);
}

export async function loginGas(
  login: string,
  senha: string
): Promise<{ success: boolean; token?: string; user?: ClaritasUser; precisaTrocarSenha?: boolean; error?: string }> {
  if (isGasConfigured()) {
    const res = await postGasWithRetry(
      { action: 'LOGIN', login: login.trim(), senha },
      { includeToken: false }
    );
    if (!res.success || !res.token || !res.user) {
      return { success: false, error: res.error || 'Falha ao autenticar.' };
    }
    const user = res.user as ClaritasUser;
    user.uid = user.id;
    user.displayName = user.nome;
    user.emailVerified = true;
    const token = String(res.token);
    saveStoredSession({ token, user, loggedInAt: new Date().toISOString() });
    updateSyncStatus({ mode: 'synced', lastError: null, lastSyncedAt: new Date().toISOString() });
    return {
      success: true,
      token,
      user,
      precisaTrocarSenha: Boolean(res.precisaTrocarSenha || user.precisaTrocarSenha),
    };
  }

  // Modo Local / Demonstração
  const users = getDemoUsers();
  const alvo = login.trim().toLowerCase();
  const idx = users.findIndex(
    (u) => u.login.toLowerCase() === alvo || u.email.toLowerCase() === alvo
  );
  if (idx === -1) {
    appendDemoLog(login, 'LOGIN_FALHA', 'MODO_LOCAL', 'Usuário não encontrado.');
    return { success: false, error: 'Usuário ou senha inválidos. (Demo: admin / 123456)' };
  }
  const found = users[idx];
  if (found.ativo !== 'SIM') {
    return { success: false, error: 'Conta aguardando aprovação ou desativada pelo Administrador.' };
  }
  if (found.bloqueadoAte && Date.parse(found.bloqueadoAte) > Date.now()) {
    const mins = Math.ceil((Date.parse(found.bloqueadoAte) - Date.now()) / 60000);
    return { success: false, error: `Conta bloqueada por tentativas incorretas. Tente em ${mins} min.` };
  }
  if (found.demoSecret !== senha) {
    const falhas = (found.falhasLogin || 0) + 1;
    found.falhasLogin = falhas;
    if (falhas >= 5) {
      found.bloqueadoAte = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    }
    saveDemoUsers(users);
    appendDemoLog(found.login, 'LOGIN_FALHA', found.id, `Senha incorreta (${falhas}/5).`);
    return {
      success: false,
      error:
        falhas >= 5
          ? 'Conta bloqueada por 15 minutos após 5 tentativas incorretas.'
          : 'Usuário ou senha inválidos.',
    };
  }

  found.falhasLogin = 0;
  found.bloqueadoAte = '';
  const precisaTrocarSenha = Boolean(found.isProvisional);
  found.isProvisional = false;
  saveDemoUsers(users);

  const safeUser = stripDemoUser(found);
  safeUser.precisaTrocarSenha = precisaTrocarSenha;
  const token = `demo_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  saveStoredSession({ token, user: safeUser, loggedInAt: new Date().toISOString() });
  appendDemoLog(safeUser.login, 'LOGIN_SUCESSO', safeUser.id, 'Sessão local iniciada.');
  updateSyncStatus({ mode: 'local', lastError: null });

  return { success: true, token, user: safeUser, precisaTrocarSenha };
}

export async function logoutGas(): Promise<void> {
  const session = getStoredSession();
  if (isGasConfigured() && session?.token) {
    await postGasWithRetry({ action: 'LOGOUT', token: session.token }, { includeToken: false }).catch(
      () => undefined
    );
  } else if (session?.user) {
    appendDemoLog(session.user.login, 'LOGOUT', session.user.id, 'Sessão local encerrada.');
  }
  saveStoredSession(null);
  clearSyncQueue();
}

export async function verifySessionGas(): Promise<{ valid: boolean; user?: ClaritasUser }> {
  const session = getStoredSession();
  if (!session) return { valid: false };

  if (!isGasConfigured()) {
    return { valid: true, user: session.user };
  }

  const res = await getGas({ action: 'VERIFICAR_SESSAO', token: session.token });
  if (res.success && res.user) {
    const user = res.user as ClaritasUser;
    user.uid = user.id;
    user.displayName = user.nome;
    user.emailVerified = true;
    saveStoredSession({ ...session, user });
    return { valid: true, user };
  }
  // Em falha transitória de rede, mantém sessão local até confirmação; se sessão expirou no servidor, encerra
  if (res.error && res.error.toLowerCase().includes('sessão')) {
    saveStoredSession(null);
    return { valid: false };
  }
  return { valid: true, user: session.user };
}

export async function registerSelfGas(payload: {
  nome: string;
  login: string;
  senha: string;
  grupoOuSetor?: string;
  cargoOuFuncao?: string;
}): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'AUTOCADASTRO', ...payload }, { includeToken: false });
  }
  const users = getDemoUsers();
  const loginNorm = payload.login.trim().toLowerCase();
  if (users.some((u) => u.login.toLowerCase() === loginNorm)) {
    return { success: false, error: 'Já existe uma conta cadastrada com este login/e-mail.' };
  }
  const newUser: DemoStoredUser = {
    id: `usr_${Date.now()}`,
    uid: `usr_${Date.now()}`,
    nome: payload.nome.trim(),
    displayName: payload.nome.trim(),
    login: loginNorm,
    email: loginNorm.includes('@') ? loginNorm : `${loginNorm}@claritas.local`,
    nivel: 'PADRAO',
    grupoOuSetor: payload.grupoOuSetor || 'Geral',
    cargoOuFuncao: payload.cargoOuFuncao || 'Analista',
    ativo: 'NAO',
    emailVerified: true,
    demoSecret: payload.senha,
    falhasLogin: 0,
    preferencias: { solicitadoEm: formatNowBr(), resetRequested: false },
  };
  users.push(newUser);
  saveDemoUsers(users);
  appendDemoLog(loginNorm, 'AUTOCADASTRO', newUser.id, 'Cadastro pendente de aprovação (Ativo = NAO).');
  return {
    success: true,
    message: 'Solicitação enviada! Aguarde a aprovação do Administrador para acessar.',
  };
}

export async function requestPasswordResetGas(login: string): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'SOLICITAR_RESET_SENHA', login: login.trim() }, { includeToken: false });
  }
  const users = getDemoUsers();
  const alvo = login.trim().toLowerCase();
  const found = users.find((u) => u.login.toLowerCase() === alvo || u.email.toLowerCase() === alvo);
  if (found) {
    found.preferencias = {
      ...(found.preferencias || {}),
      resetRequested: true,
      resetRequestedAt: formatNowBr(),
    };
    saveDemoUsers(users);
    appendDemoLog(found.login, 'SOLICITAR_RESET_SENHA', found.id, 'Pedido de redefinição na fila do Admin.');
  }
  return {
    success: true,
    message: 'Se a conta existir, o pedido foi encaminhado à fila do Administrador.',
  };
}

export async function changePasswordGas(senhaAtual: string, novaSenha: string): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'ALTERAR_SENHA', senhaAtual, novaSenha }, { trackSync: true });
  }
  const session = getStoredSession();
  if (!session) return { success: false, error: 'Sessão expirada.' };
  const users = getDemoUsers();
  const found = users.find((u) => u.id === session.user.id);
  if (!found || found.demoSecret !== senhaAtual) {
    return { success: false, error: 'Senha atual incorreta.' };
  }
  found.demoSecret = novaSenha;
  found.isProvisional = false;
  saveDemoUsers(users);
  appendDemoLog(found.login, 'ALTERAR_SENHA', found.id, 'Senha atualizada pelo usuário.');
  return { success: true, message: 'Senha atualizada com sucesso.' };
}

export async function updateProfileGas(
  nome: string,
  preferencias?: Record<string, unknown>
): Promise<{ success: boolean; user?: ClaritasUser; error?: string }> {
  if (isGasConfigured()) {
    const res = await postGasWithRetry({ action: 'ATUALIZAR_PERFIL', nome, preferencias }, { trackSync: true });
    if (res.success && res.user) {
      const user = res.user as ClaritasUser;
      user.uid = user.id;
      user.displayName = user.nome;
      user.emailVerified = true;
      const session = getStoredSession();
      if (session) saveStoredSession({ ...session, user });
      return { success: true, user };
    }
    return { success: false, error: res.error || 'Erro ao atualizar perfil.' };
  }
  const session = getStoredSession();
  if (!session) return { success: false, error: 'Sessão expirada.' };
  const users = getDemoUsers();
  const found = users.find((u) => u.id === session.user.id);
  if (!found) return { success: false, error: 'Usuário não encontrado.' };
  found.nome = nome.trim() || found.nome;
  found.displayName = found.nome;
  if (preferencias) {
    found.preferencias = { ...(found.preferencias || {}), ...preferencias };
    if (typeof preferencias.photoURL === 'string') {
      found.photoURL = preferencias.photoURL;
    }
  }
  saveDemoUsers(users);
  const safe = stripDemoUser(found);
  saveStoredSession({ ...session, user: safe });
  appendDemoLog(safe.login, 'ATUALIZAR_PERFIL', safe.id, 'Perfil atualizado.');
  return { success: true, user: safe };
}

// ============================================================================
// ADMIN: USUÁRIOS E LOGS
// ============================================================================

export async function listUsersAdminGas(): Promise<{ success: boolean; users: ClaritasUser[]; error?: string }> {
  if (isGasConfigured()) {
    const res = await getGas({ action: 'LISTAR_USUARIOS' });
    return {
      success: res.success,
      users: Array.isArray(res.users) ? (res.users as ClaritasUser[]) : [],
      error: res.error,
    };
  }
  return { success: true, users: getDemoUsers().map(stripDemoUser) };
}

export async function saveUserAdminGas(usuario: {
  id?: string;
  nome: string;
  login: string;
  email?: string;
  nivel: UserRole;
  grupoOuSetor?: string;
  cargoOuFuncao?: string;
  ativo: 'SIM' | 'NAO';
  senhaProvisoria?: string;
}): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'SALVAR_USUARIO', usuario }, { trackSync: true });
  }
  const users = getDemoUsers();
  const session = getStoredSession();
  const loginNorm = usuario.login.trim().toLowerCase();
  if (usuario.id) {
    const found = users.find((u) => u.id === usuario.id);
    if (!found) return { success: false, error: 'Usuário não encontrado.' };
    found.nome = usuario.nome.trim();
    found.displayName = found.nome;
    found.login = loginNorm;
    found.email = usuario.email || found.email;
    found.nivel = usuario.nivel;
    found.grupoOuSetor = usuario.grupoOuSetor || '';
    found.cargoOuFuncao = usuario.cargoOuFuncao || '';
    found.ativo = usuario.ativo;
    if (usuario.senhaProvisoria && usuario.senhaProvisoria.length >= 6) {
      found.demoSecret = usuario.senhaProvisoria;
      found.isProvisional = true;
      found.falhasLogin = 0;
      found.bloqueadoAte = '';
      if (found.preferencias) found.preferencias.resetRequested = false;
    }
    saveDemoUsers(users);
    appendDemoLog(session?.user.login || 'admin', 'EDITAR_USUARIO', found.id, `Editado ${found.login}`);
    return { success: true, id: found.id };
  }
  if (users.some((u) => u.login.toLowerCase() === loginNorm)) {
    return { success: false, error: 'Login já cadastrado.' };
  }
  const id = `usr_${Date.now()}`;
  users.push({
    id,
    uid: id,
    nome: usuario.nome.trim(),
    displayName: usuario.nome.trim(),
    login: loginNorm,
    email: usuario.email || (loginNorm.includes('@') ? loginNorm : `${loginNorm}@claritas.local`),
    nivel: usuario.nivel,
    grupoOuSetor: usuario.grupoOuSetor || '',
    cargoOuFuncao: usuario.cargoOuFuncao || '',
    ativo: usuario.ativo,
    emailVerified: true,
    demoSecret: usuario.senhaProvisoria || '123456',
    isProvisional: true,
    falhasLogin: 0,
    preferencias: { resetRequested: false },
  });
  saveDemoUsers(users);
  appendDemoLog(session?.user.login || 'admin', 'CRIAR_USUARIO', id, `Criado ${loginNorm}`);
  return { success: true, id };
}

export async function approveUserAdminGas(userId: string, nivel: UserRole = 'PADRAO'): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'APROVAR_USUARIO', userId, nivel }, { trackSync: true });
  }
  const users = getDemoUsers();
  const found = users.find((u) => u.id === userId);
  if (!found) return { success: false, error: 'Usuário não encontrado.' };
  found.ativo = 'SIM';
  found.nivel = nivel;
  saveDemoUsers(users);
  appendDemoLog(getStoredSession()?.user.login || 'admin', 'APROVAR_USUARIO', userId, `Aprovado ${found.login}`);
  return { success: true };
}

export async function rejectUserAdminGas(userId: string): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'REJEITAR_USUARIO', userId }, { trackSync: true });
  }
  const users = getDemoUsers();
  const next = users.filter((u) => u.id !== userId);
  saveDemoUsers(next);
  appendDemoLog(getStoredSession()?.user.login || 'admin', 'REJEITAR_USUARIO', userId, 'Cadastro rejeitado.');
  return { success: true };
}

export async function resetUserPasswordAdminGas(userId: string, senhaProvisoria: string): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'RESETAR_SENHA_ADMIN', userId, senhaProvisoria }, { trackSync: true });
  }
  const users = getDemoUsers();
  const found = users.find((u) => u.id === userId);
  if (!found) return { success: false, error: 'Usuário não encontrado.' };
  found.demoSecret = senhaProvisoria;
  found.isProvisional = true;
  found.falhasLogin = 0;
  found.bloqueadoAte = '';
  found.preferencias = { ...(found.preferencias || {}), resetRequested: false };
  saveDemoUsers(users);
  appendDemoLog(getStoredSession()?.user.login || 'admin', 'RESET_SENHA_ADMIN', userId, `Senha provisória definida para ${found.login}`);
  return { success: true };
}

export async function listAuditLogsAdminGas(limit = 200): Promise<{ success: boolean; logs: AuditLogRow[]; error?: string }> {
  if (isGasConfigured()) {
    const res = await getGas({ action: 'LISTAR_LOGS', limit });
    return {
      success: res.success,
      logs: Array.isArray(res.logs) ? (res.logs as AuditLogRow[]) : [],
      error: res.error,
    };
  }
  return { success: true, logs: getDemoLogs().slice(0, limit) };
}

// ============================================================================
// VERSÕES & TRAVA DE EDIÇÃO SIMULTÂNEA
// ============================================================================

export async function saveVersionGas(
  entidade: string,
  registroId: string,
  resumo: string,
  snapshot: unknown
): Promise<GasResponse> {
  const snapStr = typeof snapshot === 'string' ? snapshot : JSON.stringify(sanitizeData(snapshot), null, 2);
  if (isGasConfigured()) {
    return postGasWithRetry(
      { action: 'SALVAR_VERSAO', entidade, registroId, resumo, snapshot: snapStr },
      { trackSync: true }
    );
  }
  if (!isBrowser()) return { success: true };
  const session = getStoredSession();
  const all = getDemoVersions();
  const item: VersionSnapshot = {
    id: `ver_${Date.now()}`,
    entidade,
    registroId,
    usuario: session ? `${session.user.nome} (${session.user.login})` : 'local',
    dataHora: formatNowBr(),
    resumo,
    snapshot: snapStr,
  };
  all.unshift(item);
  window.localStorage.setItem(DEMO_VERSIONS_KEY, JSON.stringify(all.slice(0, 100)));
  return { success: true, id: item.id, dataHora: item.dataHora };
}

function getDemoVersions(): VersionSnapshot[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(DEMO_VERSIONS_KEY);
    return raw ? (JSON.parse(raw) as VersionSnapshot[]) : [];
  } catch {
    return [];
  }
}

export async function listVersionsGas(
  entity?: string,
  recordId?: string
): Promise<{ success: boolean; versions: VersionSnapshot[]; error?: string }> {
  if (isGasConfigured()) {
    const res = await getGas({ action: 'LISTAR_VERSOES', entity, recordId });
    return {
      success: res.success,
      versions: Array.isArray(res.versions) ? (res.versions as VersionSnapshot[]) : [],
      error: res.error,
    };
  }
  const filtered = getDemoVersions().filter(
    (v) => (!entity || v.entidade === entity) && (!recordId || v.registroId === recordId)
  );
  return { success: true, versions: filtered };
}

export async function restoreVersionGas(versionId: string): Promise<{ success: boolean; snapshot?: string; error?: string }> {
  if (isGasConfigured()) {
    const res = await postGasWithRetry({ action: 'RESTAURAR_VERSAO', versionId }, { trackSync: true });
    return { success: res.success, snapshot: typeof res.snapshot === 'string' ? res.snapshot : undefined, error: res.error };
  }
  const found = getDemoVersions().find((v) => v.id === versionId);
  if (!found) return { success: false, error: 'Versão não encontrada.' };
  return { success: true, snapshot: found.snapshot };
}

export async function acquireEditLockGas(entidade: string, registroId: string): Promise<EditLockState> {
  const session = getStoredSession();
  if (!isGasConfigured() || !session) {
    return {
      acquired: true,
      lockedBy: session?.user.nome || 'Você',
      lockedById: session?.user.id || 'local',
    };
  }
  const res = await postGasWithRetry({ action: 'LOCK_EDICAO', entidade, registroId });
  if (!res.success) {
    return { acquired: true, lockedBy: session.user.nome, lockedById: session.user.id };
  }
  return {
    acquired: Boolean(res.acquired),
    lockedBy: String(res.lockedBy || session.user.nome),
    lockedById: String(res.lockedById || session.user.id),
    expiresAt: typeof res.expiresAt === 'string' ? res.expiresAt : undefined,
  };
}

export async function releaseEditLockGas(entidade: string, registroId: string): Promise<void> {
  if (!isGasConfigured()) return;
  await postGasWithRetry({ action: 'LIBERAR_LOCK_EDICAO', entidade, registroId }).catch(() => undefined);
}

// ============================================================================
// GOOGLE DRIVE (UPLOAD/ARQUIVAMENTO DE ARQUIVOS E PDFs)
// ============================================================================

export function isValidGoogleDriveUrl(url: string): boolean {
  return typeof url === 'string' && url.startsWith('https://drive.google.com/');
}

export async function getDriveConfigGas(): Promise<{
  success: boolean;
  configured: boolean;
  folderId: string;
  folderName: string;
  error?: string;
}> {
  if (isGasConfigured()) {
    const res = await getGas({ action: 'OBTER_CONFIG_DRIVE' });
    return {
      success: res.success,
      configured: Boolean(res.configured),
      folderId: String(res.folderId || ''),
      folderName: String(res.folderName || ''),
      error: res.error,
    };
  }
  const saved = isBrowser() ? window.localStorage.getItem(DEMO_DRIVE_CFG_KEY) || '' : '';
  return {
    success: true,
    configured: Boolean(saved),
    folderId: saved,
    folderName: saved ? 'Pasta Local (Demonstração)' : '',
  };
}

export async function saveDriveConfigGas(folderId: string): Promise<GasResponse> {
  if (isGasConfigured()) {
    return postGasWithRetry({ action: 'SALVAR_CONFIG_DRIVE', folderId: folderId.trim() }, { trackSync: true });
  }
  if (isBrowser()) {
    window.localStorage.setItem(DEMO_DRIVE_CFG_KEY, folderId.trim());
  }
  return { success: true, folderId: folderId.trim(), folderName: 'Pasta Local (Demonstração)' };
}

export async function archiveFileDriveGas(payload: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  entityFolder: string;
  compressZip?: boolean;
}): Promise<{ success: boolean; file?: DriveFileItem; error?: string }> {
  if (isGasConfigured()) {
    const res = await postGasWithRetry({ action: 'ARQUIVAR_ARQUIVO_DRIVE', ...payload }, { trackSync: true });
    if (!res.success || !res.file) {
      return { success: false, error: res.error || 'Falha ao arquivar arquivo no Google Drive.' };
    }
    const file = res.file as DriveFileItem;
    if (!isValidGoogleDriveUrl(file.url)) {
      return { success: false, error: 'URL retornada pelo Google Drive não passou na validação de segurança.' };
    }
    return { success: true, file };
  }

  // Modo Local/Demo: registra metadados localmente (sem enviar binário para nuvem)
  if (!isBrowser()) return { success: false, error: 'Ambiente sem navegador.' };
  const list = getDemoDriveFiles();
  const item: DriveFileItem = {
    id: `demo_drv_${Date.now()}`,
    name: payload.compressZip ? `${payload.fileName}.zip` : payload.fileName,
    url: `https://drive.google.com/drive/my-drive`,
    mimeType: payload.compressZip ? 'application/zip' : payload.mimeType,
    size: Math.round((payload.base64Data.length * 3) / 4),
    folder: payload.entityFolder,
    createdAt: formatNowBr(),
    compressed: payload.compressZip,
  };
  list.unshift(item);
  window.localStorage.setItem(DEMO_DRIVE_KEY, JSON.stringify(list.slice(0, 100)));
  appendDemoLog(getStoredSession()?.user.login || 'admin', 'ARQUIVAR_ARQUIVO_DRIVE', item.id, `${item.name} (Modo Local)`);
  return { success: true, file: item };
}

function getDemoDriveFiles(): DriveFileItem[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(DEMO_DRIVE_KEY);
    return raw ? (JSON.parse(raw) as DriveFileItem[]) : [];
  } catch {
    return [];
  }
}

export async function listDriveFilesGas(folder = 'Documentos'): Promise<{
  success: boolean;
  configured: boolean;
  files: DriveFileItem[];
  error?: string;
}> {
  if (isGasConfigured()) {
    const res = await getGas({ action: 'LISTAR_ARQUIVOS_DRIVE', folder });
    const rawFiles = Array.isArray(res.files) ? (res.files as DriveFileItem[]) : [];
    const safeFiles = rawFiles.filter((f) => isValidGoogleDriveUrl(f.url));
    return {
      success: res.success,
      configured: Boolean(res.configured),
      files: safeFiles,
      error: res.error,
    };
  }
  const files = getDemoDriveFiles().filter((f) => !folder || f.folder === folder);
  return { success: true, configured: true, files };
}
