// /src/services/gasStore.ts
// Armazenamento reativo de entidades Claritas com cache localStorage + fila persistente + sync GAS + sync entre abas

import { useEffect, useState } from 'react';
import {
  clearSyncQueue,
  enqueuePersistentSyncOp,
  getGas,
  getPendingDeletedIds,
  getPendingSyncQueue,
  isGasConfigured,
  markPersistentSyncOpFailed,
  markPersistentSyncOpSyncing,
  postGasWithRetry,
  removePersistentSyncOp,
  retryPendingSync,
  updateSyncStatus,
  type CloudSyncState,
  type SheetEntity,
} from './gasApi';
import { sanitizeData } from './utils/sanitize-data';
import {
  CROSS_TAB_STORAGE_KEY,
  notifyFinancialDataUpdated,
  registerFinancialCacheInvalidator,
  type FinancialDataKind,
} from '@/lib/ajudaIaEvents';

export interface BaseEntityRecord {
  id: string;
  userId?: string;
  atualizadoEm?: string;
  [key: string]: unknown;
}

export interface PersistenceOutcome {
  localSaved: boolean;
  cloudState: CloudSyncState;
  pendingCount: number;
  error: string | null;
  opId?: string;
  entity: SheetEntity;
  recordId?: string;
}

export interface WriteRecordOptions {
  immediate?: boolean;
  backgroundCloud?: boolean;
  onCloudSettled?: (outcome: PersistenceOutcome) => void;
}

const DATA_CACHE_PREFIX = 'claritas_data_v1_';
const DEBOUNCE_MS = 750;
const FINANCIAL_ENTITIES: SheetEntity[] = ['Transacoes', 'Metas', 'Orcamento'];

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function cacheKey(userId: string, entity: SheetEntity): string {
  return `${DATA_CACHE_PREFIX}${userId}_${entity}`;
}

// Memória em tempo de execução para respostas instantâneas e suporte a testes SSR/Node
const memoryStore = new Map<string, BaseEntityRecord[]>();
const entityListeners = new Map<string, Set<() => void>>();
const syncedUsers = new Set<string>();
const inflightSync = new Map<string, Promise<void>>();

// Debounce timers por chave (userId + entity + id)
const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

let lastPersistenceOutcome: PersistenceOutcome | null = null;

export function getLastPersistenceOutcome(): PersistenceOutcome | null {
  return lastPersistenceOutcome ? { ...lastPersistenceOutcome } : null;
}

function setLastPersistenceOutcome(outcome: PersistenceOutcome): PersistenceOutcome {
  lastPersistenceOutcome = outcome;
  return outcome;
}

function notifyEntity(userId: string, entity: SheetEntity): void {
  const key = cacheKey(userId, entity);
  const listeners = entityListeners.get(key);
  if (!listeners) return;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore
    }
  });
}

function entitiesForKind(kind?: FinancialDataKind): SheetEntity[] {
  switch (kind) {
    case 'transaction':
      return ['Transacoes'];
    case 'goal':
      return ['Metas'];
    case 'budget':
      return ['Orcamento', 'Transacoes'];
    default:
      return FINANCIAL_ENTITIES;
  }
}

/**
 * Invalida o cache em memória para forçar releitura fresca do localStorage
 * (usado ao receber eventos de outras abas, ao voltar o foco para a janela ou em testes de reload).
 */
export function invalidateLocalMemoryCache(userId?: string, kind?: FinancialDataKind): void {
  if (!userId && (!kind || kind === 'all')) {
    memoryStore.clear();
    entityListeners.forEach((listeners) => {
      listeners.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore
        }
      });
    });
    return;
  }

  const targetEntities = entitiesForKind(kind);
  const keysToDelete: string[] = [];

  for (const key of memoryStore.keys()) {
    if (!key.startsWith(DATA_CACHE_PREFIX)) continue;
    const matchesUser = !userId || key.startsWith(`${DATA_CACHE_PREFIX}${userId}_`);
    const matchesEntity =
      !kind || kind === 'all' || targetEntities.some((entity) => key.endsWith(`_${entity}`));
    if (matchesUser && matchesEntity) {
      keysToDelete.push(key);
    }
  }

  keysToDelete.forEach((k) => memoryStore.delete(k));

  if (userId) {
    targetEntities.forEach((entity) => notifyEntity(userId, entity));
  }
}

// Registra invalidator no barramento de eventos cross-tab (sem import circular)
registerFinancialCacheInvalidator((userId, kind) => {
  invalidateLocalMemoryCache(userId, kind);
});

function readLocalList<T extends BaseEntityRecord>(userId: string, entity: SheetEntity): T[] {
  const key = cacheKey(userId, entity);
  if (memoryStore.has(key)) {
    return (memoryStore.get(key) as T[]) || [];
  }
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      memoryStore.set(key, []);
      return [];
    }
    const parsed = JSON.parse(raw) as T[];
    const list = Array.isArray(parsed) ? parsed : [];
    memoryStore.set(key, list);
    return list;
  } catch {
    return [];
  }
}

function writeLocalList<T extends BaseEntityRecord>(
  userId: string,
  entity: SheetEntity,
  items: T[]
): void {
  const key = cacheKey(userId, entity);
  const sanitized = sanitizeData(items);
  memoryStore.set(key, sanitized);
  if (isBrowser()) {
    try {
      window.localStorage.setItem(key, JSON.stringify(sanitized));
    } catch {
      // Quota excedida no localStorage: mantém em memória sem quebrar a tela
    }
  }
  notifyEntity(userId, entity);
}

/**
 * Mescla segura por id + atualizadoEm, ignorando registros pendentes de exclusão local
 * para impedir que um GET_ALL ressuscite itens excluídos enquanto a fila de sync não conclui.
 */
function mergeRecordsById<T extends BaseEntityRecord>(
  local: T[],
  remote: T[],
  pendingDeletedIds?: Set<string>
): T[] {
  const byId = new Map<string, T>();
  for (const item of local) {
    if (!item?.id) continue;
    const id = String(item.id);
    if (pendingDeletedIds?.has(id)) continue;
    byId.set(id, item);
  }
  for (const rItem of remote) {
    if (!rItem?.id) continue;
    const id = String(rItem.id);
    if (pendingDeletedIds?.has(id)) continue;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, rItem);
      continue;
    }
    const localTs = existing.atualizadoEm ? Date.parse(existing.atualizadoEm) : 0;
    const remoteTs = rItem.atualizadoEm ? Date.parse(rItem.atualizadoEm) : 0;
    if (remoteTs >= localTs) {
      byId.set(id, rItem);
    }
  }
  return Array.from(byId.values());
}

/**
 * Sincroniza em segundo plano todas as abas do usuário via GET_ALL sem resetar formulários abertos,
 * além de disparar o reenvio automático da fila persistente pendente do usuário.
 */
export async function syncAllUserData(userId: string, force = false): Promise<void> {
  if (!userId || !isGasConfigured()) return;
  if (!force && syncedUsers.has(userId)) return;
  if (inflightSync.has(userId)) return inflightSync.get(userId);

  // Na carga inicial ou sincronização forçada, reenvia fila persistente pendente (ex: após reabrir navegador)
  if (getPendingSyncQueue(userId).length > 0) {
    void retryPendingSync(userId);
  }

  const run = (async () => {
    const res = await getGas<Record<string, BaseEntityRecord[]>>({ action: 'GET_ALL' });
    if (res.success && res.data && typeof res.data === 'object') {
      let financialChanged = false;

      Object.entries(res.data).forEach(([entityName, remoteItems]) => {
        if (!Array.isArray(remoteItems)) return;
        const entity = entityName as SheetEntity;
        const local = readLocalList(userId, entity);
        const pendingDeleted = getPendingDeletedIds(userId, entity);
        const merged = mergeRecordsById(local, remoteItems, pendingDeleted);

        if (
          FINANCIAL_ENTITIES.includes(entity) &&
          JSON.stringify(local) !== JSON.stringify(merged)
        ) {
          financialChanged = true;
        }

        writeLocalList(userId, entity, merged);
      });

      syncedUsers.add(userId);

      if (financialChanged) {
        notifyFinancialDataUpdated(
          {
            kind: 'all',
            action: 'sync',
            userId,
            source: 'remote_sync',
            syncState: 'synced',
          },
          { broadcast: true }
        );
      }
    }
  })().finally(() => {
    inflightSync.delete(userId);
  });

  inflightSync.set(userId, run);
  return run;
}

export async function listRecords<T extends BaseEntityRecord>(
  entity: SheetEntity,
  userId: string,
  options?: { forceRemote?: boolean; predicate?: (item: T) => boolean }
): Promise<T[]> {
  if (!userId) return [];

  if (isGasConfigured() && (options?.forceRemote || !syncedUsers.has(userId))) {
    // Dispara sync em segundo plano ou aguarda na primeira carga se cache local estiver vazio
    const localBefore = readLocalList<T>(userId, entity);
    if (options?.forceRemote || localBefore.length === 0) {
      await syncAllUserData(userId, Boolean(options?.forceRemote));
    } else {
      void syncAllUserData(userId);
    }
  }

  const list = readLocalList<T>(userId, entity);
  return options?.predicate ? list.filter(options.predicate) : list;
}

export async function getRecord<T extends BaseEntityRecord>(
  entity: SheetEntity,
  userId: string,
  id: string
): Promise<T | null> {
  if (!userId || !id) return null;
  const list = await listRecords<T>(entity, userId);
  return list.find((item) => String(item.id) === String(id)) || null;
}

export async function upsertRecord<T extends BaseEntityRecord>(
  entity: SheetEntity,
  userId: string,
  record: T,
  options?: WriteRecordOptions
): Promise<T> {
  if (!userId) {
    throw new Error('Usuário não autenticado.');
  }

  const id = record.id
    ? String(record.id)
    : `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const normalized: T = sanitizeData({
    ...record,
    id,
    userId,
    atualizadoEm: new Date().toISOString(),
  });

  const current = readLocalList<T>(userId, entity);
  const idx = current.findIndex((item) => String(item.id) === id);
  const next = [...current];
  if (idx >= 0) {
    next[idx] = normalized;
  } else {
    next.push(normalized);
  }
  writeLocalList(userId, entity, next);

  if (!isGasConfigured()) {
    const localOutcome = setLastPersistenceOutcome({
      localSaved: true,
      cloudState: 'saved_local',
      pendingCount: 0,
      error: null,
      entity,
      recordId: id,
    });
    updateSyncStatus({ mode: 'local', cloudState: 'saved_local', lastError: null });
    options?.onCloudSettled?.(localOutcome);
    return normalized;
  }

  // Enfileira persistentemente ANTES do envio HTTP (sobrevive se navegador fechar no meio)
  const queuedOp = enqueuePersistentSyncOp({
    userId,
    entity,
    recordId: id,
    action: 'SALVAR_REGISTRO',
    payload: {
      action: 'SALVAR_REGISTRO',
      entity,
      record: normalized,
    },
  });

  setLastPersistenceOutcome({
    localSaved: true,
    cloudState: 'sync_pending',
    pendingCount: getPendingSyncQueue(userId).length,
    error: null,
    opId: queuedOp.id,
    entity,
    recordId: id,
  });

  const pushToCloud = async (): Promise<PersistenceOutcome> => {
    markPersistentSyncOpSyncing(queuedOp.id);
    const res = await postGasWithRetry(queuedOp.payload, {
      trackSync: false,
      queueOnError: false,
    });

    if (res.success) {
      removePersistentSyncOp(queuedOp.id);
      const outcome = setLastPersistenceOutcome({
        localSaved: true,
        cloudState: 'synced',
        pendingCount: getPendingSyncQueue(userId).length,
        error: null,
        opId: queuedOp.id,
        entity,
        recordId: id,
      });
      options?.onCloudSettled?.(outcome);
      return outcome;
    }

    const errMsg = res.error || 'Falha ao sincronizar registro com a Planilha Google.';
    markPersistentSyncOpFailed(queuedOp.id, errMsg);
    const outcome = setLastPersistenceOutcome({
      localSaved: true,
      cloudState: 'sync_failed',
      pendingCount: getPendingSyncQueue(userId).length,
      error: errMsg,
      opId: queuedOp.id,
      entity,
      recordId: id,
    });
    options?.onCloudSettled?.(outcome);
    return outcome;
  };

  const timerKey = `${userId}_${entity}_${id}`;
  const existingTimer = debounceTimers.get(timerKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
    debounceTimers.delete(timerKey);
  }

  // Criação ou escrita explícita imediata vai na hora; com backgroundCloud não trava a UI se o GAS demorar
  if (options?.immediate || idx === -1) {
    if (options?.backgroundCloud) {
      void pushToCloud();
    } else {
      await pushToCloud();
    }
  } else {
    const timer = setTimeout(() => {
      debounceTimers.delete(timerKey);
      void pushToCloud();
    }, DEBOUNCE_MS);
    debounceTimers.set(timerKey, timer);
  }

  return normalized;
}

export async function deleteRecord(
  entity: SheetEntity,
  userId: string,
  id: string,
  options?: Pick<WriteRecordOptions, 'backgroundCloud' | 'onCloudSettled'>
): Promise<PersistenceOutcome> {
  if (!userId || !id) {
    return setLastPersistenceOutcome({
      localSaved: false,
      cloudState: 'saved_local',
      pendingCount: getPendingSyncQueue(userId).length,
      error: 'Parâmetros inválidos para exclusão.',
      entity,
      recordId: id,
    });
  }

  // Cancela eventual timer debounced de edição do mesmo registro
  const timerKey = `${userId}_${entity}_${id}`;
  const existingTimer = debounceTimers.get(timerKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
    debounceTimers.delete(timerKey);
  }

  const current = readLocalList(userId, entity);
  const next = current.filter((item) => String(item.id) !== String(id));
  writeLocalList(userId, entity, next);

  if (!isGasConfigured()) {
    const localOutcome = setLastPersistenceOutcome({
      localSaved: true,
      cloudState: 'saved_local',
      pendingCount: 0,
      error: null,
      entity,
      recordId: id,
    });
    updateSyncStatus({ mode: 'local', cloudState: 'saved_local', lastError: null });
    options?.onCloudSettled?.(localOutcome);
    return localOutcome;
  }

  // Enfileira exclusão na fila persistente (substituindo qualquer SALVAR_REGISTRO pendente do mesmo ID)
  const queuedOp = enqueuePersistentSyncOp({
    userId,
    entity,
    recordId: id,
    action: 'EXCLUIR_REGISTRO',
    payload: {
      action: 'EXCLUIR_REGISTRO',
      entity,
      id,
    },
  });

  const pendingOutcome = setLastPersistenceOutcome({
    localSaved: true,
    cloudState: 'sync_pending',
    pendingCount: getPendingSyncQueue(userId).length,
    error: null,
    opId: queuedOp.id,
    entity,
    recordId: id,
  });

  const pushDelete = async (): Promise<PersistenceOutcome> => {
    markPersistentSyncOpSyncing(queuedOp.id);
    const res = await postGasWithRetry(queuedOp.payload, {
      trackSync: false,
      queueOnError: false,
    });

    if (res.success) {
      removePersistentSyncOp(queuedOp.id);
      const outcome = setLastPersistenceOutcome({
        localSaved: true,
        cloudState: 'synced',
        pendingCount: getPendingSyncQueue(userId).length,
        error: null,
        opId: queuedOp.id,
        entity,
        recordId: id,
      });
      options?.onCloudSettled?.(outcome);
      return outcome;
    }

    const errMsg = res.error || 'Falha ao excluir registro na Planilha Google.';
    markPersistentSyncOpFailed(queuedOp.id, errMsg);
    const outcome = setLastPersistenceOutcome({
      localSaved: true,
      cloudState: 'sync_failed',
      pendingCount: getPendingSyncQueue(userId).length,
      error: errMsg,
      opId: queuedOp.id,
      entity,
      recordId: id,
    });
    options?.onCloudSettled?.(outcome);
    return outcome;
  };

  if (options?.backgroundCloud) {
    void pushDelete();
    return pendingOutcome;
  }

  return pushDelete();
}

export async function clearEntityRecords(
  entity: SheetEntity,
  userId: string,
  predicate?: (item: BaseEntityRecord) => boolean
): Promise<number> {
  if (!userId) return 0;
  const current = readLocalList(userId, entity);
  const toDelete = predicate ? current.filter(predicate) : current;
  const remaining = predicate ? current.filter((item) => !predicate(item)) : [];
  writeLocalList(userId, entity, remaining);

  if (isGasConfigured() && toDelete.length > 0) {
    const deletedIds = toDelete.map((item) => String(item.id));
    const queuedOp = enqueuePersistentSyncOp({
      userId,
      entity,
      action: 'SINCRONIZAR_LOTE',
      payload: {
        action: 'SINCRONIZAR_LOTE',
        entity,
        upserts: [],
        deletedIds,
      },
    });
    markPersistentSyncOpSyncing(queuedOp.id);
    const res = await postGasWithRetry(queuedOp.payload, {
      trackSync: false,
      queueOnError: false,
    });
    if (res.success) {
      removePersistentSyncOp(queuedOp.id);
    } else {
      markPersistentSyncOpFailed(
        queuedOp.id,
        res.error || 'Falha ao limpar registros em lote na Planilha Google.'
      );
    }
  }

  return toDelete.length;
}

/**
 * Limpeza total de memória, caches locais e fila persistente ao sair (LOGOUT) ou trocar de conta
 * (proteção obrigatória para computadores compartilhados e isolamento entre usuários).
 */
export function clearAllUserLocalCaches(): void {
  debounceTimers.forEach((timer) => clearTimeout(timer));
  debounceTimers.clear();
  memoryStore.clear();
  syncedUsers.clear();
  inflightSync.clear();
  lastPersistenceOutcome = null;
  clearSyncQueue();

  if (isBrowser()) {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith(DATA_CACHE_PREFIX) ||
        k.startsWith('claritas_draft_') ||
        k.startsWith('deriv_') ||
        k.startsWith('ollama_') ||
        k === CROSS_TAB_STORAGE_KEY
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
    try {
      window.sessionStorage.removeItem('log_archiver_run');
    } catch {
      // ignore
    }
  }
}

/**
 * Hooks reativos para componentes React lerem entidades sem resetar formulários
 */
export function useSheetCollection<T extends BaseEntityRecord>(
  entity: SheetEntity,
  userId: string | undefined,
  predicate?: (item: T) => boolean
): { data: T[]; isLoading: boolean; refresh: () => Promise<void> } {
  const [data, setData] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setData([]);
      setIsLoading(false);
      return;
    }

    const key = cacheKey(userId, entity);
    const updateFromCache = () => {
      const list = readLocalList<T>(userId, entity);
      setData(predicate ? list.filter(predicate) : list);
    };

    if (!entityListeners.has(key)) {
      entityListeners.set(key, new Set());
    }
    entityListeners.get(key)!.add(updateFromCache);

    let cancelled = false;
    setIsLoading(true);
    listRecords<T>(entity, userId, { predicate })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setIsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      entityListeners.get(key)?.delete(updateFromCache);
    };
  }, [entity, userId]);

  const refresh = async () => {
    if (!userId) return;
    const res = await listRecords<T>(entity, userId, { forceRemote: true, predicate });
    setData(res);
  };

  return { data, isLoading, refresh };
}

export function useSheetDoc<T extends BaseEntityRecord>(
  entity: SheetEntity,
  userId: string | undefined,
  id: string | undefined
): { data: T | null; isLoading: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!userId || !id) {
      setData(null);
      setIsLoading(false);
      return;
    }

    const key = cacheKey(userId, entity);
    const updateFromCache = () => {
      const list = readLocalList<T>(userId, entity);
      setData(list.find((r) => String(r.id) === String(id)) || null);
    };

    if (!entityListeners.has(key)) {
      entityListeners.set(key, new Set());
    }
    entityListeners.get(key)!.add(updateFromCache);

    let cancelled = false;
    setIsLoading(true);
    getRecord<T>(entity, userId, id)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setIsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      entityListeners.get(key)?.delete(updateFromCache);
    };
  }, [entity, userId, id]);

  return { data, isLoading };
}
