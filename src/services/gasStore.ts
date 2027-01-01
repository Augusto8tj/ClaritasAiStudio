// /src/services/gasStore.ts
// Armazenamento reativo de entidades Claritas com cache localStorage + debounce 750ms + sync GAS

import { useEffect, useState } from 'react';
import {
  getGas,
  isGasConfigured,
  postGasWithRetry,
  type SheetEntity,
} from './gasApi';
import { sanitizeData } from './utils/sanitize-data';

export interface BaseEntityRecord {
  id: string;
  userId?: string;
  atualizadoEm?: string;
  [key: string]: unknown;
}

const DATA_CACHE_PREFIX = 'claritas_data_v1_';
const DEBOUNCE_MS = 750;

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

function writeLocalList<T extends BaseEntityRecord>(userId: string, entity: SheetEntity, items: T[]): void {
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
 * Mescla segura por id + atualizadoEm (nunca sobrescreve edições mais recentes)
 */
function mergeRecordsById<T extends BaseEntityRecord>(local: T[], remote: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of local) {
    if (item?.id) byId.set(String(item.id), item);
  }
  for (const rItem of remote) {
    if (!rItem?.id) continue;
    const id = String(rItem.id);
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
 * Sincroniza em segundo plano todas as abas do usuário via GET_ALL sem resetar formulários abertos.
 */
export async function syncAllUserData(userId: string, force = false): Promise<void> {
  if (!userId || !isGasConfigured()) return;
  if (!force && syncedUsers.has(userId)) return;
  if (inflightSync.has(userId)) return inflightSync.get(userId);

  const run = (async () => {
    const res = await getGas<Record<string, BaseEntityRecord[]>>({ action: 'GET_ALL' });
    if (res.success && res.data && typeof res.data === 'object') {
      Object.entries(res.data).forEach(([entityName, remoteItems]) => {
        if (!Array.isArray(remoteItems)) return;
        const entity = entityName as SheetEntity;
        const local = readLocalList(userId, entity);
        const merged = mergeRecordsById(local, remoteItems);
        writeLocalList(userId, entity, merged);
      });
      syncedUsers.add(userId);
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
  options?: { immediate?: boolean; backgroundCloud?: boolean }
): Promise<T> {
  if (!userId) {
    throw new Error('Usuário não autenticado.');
  }

  const id = record.id ? String(record.id) : `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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
    return normalized;
  }

  const pushToCloud = async () => {
    await postGasWithRetry(
      {
        action: 'SALVAR_REGISTRO',
        entity,
        record: normalized,
      },
      { trackSync: true, queueOnError: true }
    );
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
  id: string
): Promise<void> {
  if (!userId || !id) return;

  const current = readLocalList(userId, entity);
  const next = current.filter((item) => String(item.id) !== String(id));
  writeLocalList(userId, entity, next);

  if (!isGasConfigured()) return;

  const res = await postGasWithRetry(
    {
      action: 'EXCLUIR_REGISTRO',
      entity,
      id,
    },
    { trackSync: true, queueOnError: true }
  );

  if (!res.success) {
    throw new Error(res.error || 'Falha ao excluir registro na Planilha Google.');
  }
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
    await postGasWithRetry(
      {
        action: 'SINCRONIZAR_LOTE',
        entity,
        upserts: [],
        deletedIds,
      },
      { trackSync: true, queueOnError: true }
    );
  }

  return toDelete.length;
}

/**
 * Limpeza total de memória e caches locais ao sair (LOGOUT) ou trocar de conta
 * (proteção obrigatória para computadores compartilhados)
 */
export function clearAllUserLocalCaches(): void {
  debounceTimers.forEach((timer) => clearTimeout(timer));
  debounceTimers.clear();
  memoryStore.clear();
  syncedUsers.clear();
  inflightSync.clear();

  if (isBrowser()) {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith(DATA_CACHE_PREFIX) ||
        k.startsWith('claritas_draft_') ||
        k.startsWith('deriv_') ||
        k.startsWith('ollama_')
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
