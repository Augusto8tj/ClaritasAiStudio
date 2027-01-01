// /src/lib/ajudaIaEvents.ts
// Ponte central de eventos de atualização financeira, sincronização entre abas
// (BroadcastChannel + fallback localStorage storage) e abertura da Ajuda IA Claritas.

export type AjudaIaWidgetTab = 'chat' | 'copiloto' | 'roteiros' | 'mercado';

export interface OpenAjudaIaOptions {
  tab?: AjudaIaWidgetTab;
  prefill?: string;
  autoSend?: boolean;
  startVoice?: boolean;
}

export type FinancialDataKind = 'transaction' | 'goal' | 'budget' | 'all';
export type FinancialMutationAction = 'create' | 'update' | 'delete' | 'rename' | 'sync';
export type FinancialSyncState =
  | 'saved_local'
  | 'sync_pending'
  | 'syncing'
  | 'synced'
  | 'sync_failed';

export interface FinancialDataUpdatedDetail {
  kind: FinancialDataKind;
  action?: FinancialMutationAction;
  userId?: string;
  entityId?: string;
  summary?: string;
  syncState?: FinancialSyncState;
  syncError?: string | null;
  source?: 'service' | 'ui' | 'ai' | 'remote_sync' | 'cross_tab';
  eventId?: string;
  originTabId?: string;
  timestamp?: number;
}

export const AJUDA_IA_OPEN_EVENT = 'claritas:open-ajuda-ia';
export const FINANCIAL_DATA_UPDATED_EVENT = 'claritas:financial-data-updated';
export const CROSS_TAB_CHANNEL_NAME = 'claritas_financial_sync_v1';
export const CROSS_TAB_STORAGE_KEY = 'claritas_financial_sync_pulse_v1';

const MAX_PROCESSED_EVENT_IDS = 200;
const FOCUS_REVALIDATE_MIN_INTERVAL_MS = 2500;

let tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
const processedEventIds = new Set<string>();
const cacheInvalidators = new Set<(userId?: string, kind?: FinancialDataKind) => void>();

let broadcastChannel: BroadcastChannel | null = null;
let crossTabInitialized = false;
let storageListenerBound: ((event: StorageEvent) => void) | null = null;

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function createEventId(): string {
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function rememberEventId(eventId: string): boolean {
  if (processedEventIds.has(eventId)) {
    return false;
  }
  processedEventIds.add(eventId);
  if (processedEventIds.size > MAX_PROCESSED_EVENT_IDS) {
    const oldest = processedEventIds.values().next().value;
    if (oldest) processedEventIds.delete(oldest);
  }
  return true;
}

export function getCurrentTabId(): string {
  return tabId;
}

/**
 * Permite que a camada de cache local (gasStore) invalide seu cache em memória
 * antes de re-disparar atualizações vindas de outra aba, sem criar import circular.
 */
export function registerFinancialCacheInvalidator(
  invalidator: (userId?: string, kind?: FinancialDataKind) => void
): () => void {
  cacheInvalidators.add(invalidator);
  return () => {
    cacheInvalidators.delete(invalidator);
  };
}

function runCacheInvalidators(userId?: string, kind?: FinancialDataKind): void {
  cacheInvalidators.forEach((fn) => {
    try {
      fn(userId, kind);
    } catch {
      // ignora erro de invalidator isolado
    }
  });
}

function handleIncomingCrossTabPayload(raw: unknown): void {
  if (!isBrowser() || !raw || typeof raw !== 'object') return;
  const payload = raw as FinancialDataUpdatedDetail;
  if (!payload.kind) return;

  // Evita eco da própria aba
  if (payload.originTabId && payload.originTabId === tabId) {
    return;
  }

  // Deduplicação (evita processar o mesmo evento via BroadcastChannel + storage fallback)
  const eventId = payload.eventId || createEventId();
  if (!rememberEventId(eventId)) {
    return;
  }

  // Invalida cache em memória local ANTES de notificar os componentes da aba atual
  runCacheInvalidators(payload.userId, payload.kind);

  const localDetail: FinancialDataUpdatedDetail = {
    ...payload,
    eventId,
    source: 'cross_tab',
  };

  window.dispatchEvent(
    new CustomEvent<FinancialDataUpdatedDetail>(FINANCIAL_DATA_UPDATED_EVENT, {
      detail: localDetail,
    })
  );
}

/**
 * Inicializa os ouvintes de sincronização entre abas (BroadcastChannel + fallback storage).
 * Idempotente e seguro para SSR.
 */
export function ensureCrossTabFinancialSync(): void {
  if (!isBrowser() || crossTabInitialized) return;
  crossTabInitialized = true;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChannel = new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
      broadcastChannel.onmessage = (event: MessageEvent) => {
        handleIncomingCrossTabPayload(event.data);
      };
    } catch {
      broadcastChannel = null;
    }
  }

  storageListenerBound = (event: StorageEvent) => {
    if (event.key !== CROSS_TAB_STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as FinancialDataUpdatedDetail;
      handleIncomingCrossTabPayload(parsed);
    } catch {
      // ignora payload inválido
    }
  };
  window.addEventListener('storage', storageListenerBound);
}

export function openAjudaIa(options: OpenAjudaIaOptions = {}): void {
  if (!isBrowser()) return;
  window.dispatchEvent(
    new CustomEvent<OpenAjudaIaOptions>(AJUDA_IA_OPEN_EVENT, { detail: options })
  );
}

export function notifyFinancialDataUpdated(
  detail: FinancialDataUpdatedDetail,
  options?: { broadcast?: boolean }
): void {
  if (!isBrowser()) return;
  ensureCrossTabFinancialSync();

  const eventId = detail.eventId || createEventId();
  const enriched: FinancialDataUpdatedDetail = {
    ...detail,
    eventId,
    originTabId: detail.originTabId || tabId,
    timestamp: detail.timestamp || Date.now(),
  };

  rememberEventId(eventId);

  window.dispatchEvent(
    new CustomEvent<FinancialDataUpdatedDetail>(FINANCIAL_DATA_UPDATED_EVENT, {
      detail: enriched,
    })
  );

  const shouldBroadcast =
    options?.broadcast !== false && detail.source !== 'cross_tab';

  if (shouldBroadcast) {
    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage(enriched);
      } catch {
        // fallback via localStorage abaixo
      }
    }
    try {
      if (typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem(CROSS_TAB_STORAGE_KEY, JSON.stringify(enriched));
      }
    } catch {
      // ignora erro de quota do localStorage
    }
  }
}

export interface SubscribeFinancialDataOptions {
  userId?: string;
  kinds?: FinancialDataKind[];
  revalidateOnFocus?: boolean;
  debounceMs?: number;
}

/**
 * Inscreve componentes financeiros no barramento central de atualizações
 * (mesma aba, outras abas, sincronização remota e foco/visibilidade da janela)
 * com isolamento por userId e coalescência anti-tempestade de re-fetches.
 */
export function subscribeFinancialDataUpdates(
  onUpdate: (detail?: FinancialDataUpdatedDetail) => void,
  options?: SubscribeFinancialDataOptions
): () => void {
  if (!isBrowser()) return () => {};
  ensureCrossTabFinancialSync();

  const debounceMs = options?.debounceMs ?? 25;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastFocusRun = 0;

  const scheduleUpdate = (detail?: FinancialDataUpdatedDetail) => {
    if (debounceMs <= 0) {
      onUpdate(detail);
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onUpdate(detail);
    }, debounceMs);
  };

  const handleEvent = (ev: Event) => {
    const custom = ev as CustomEvent<FinancialDataUpdatedDetail | undefined>;
    const detail = custom.detail;

    // Isolamento estrito por usuário: ignora eventos pertencentes a outro usuário
    if (options?.userId && detail?.userId && detail.userId !== options.userId) {
      return;
    }

    // Filtra por tipo de entidade quando solicitado (kind === 'all' sempre passa)
    if (
      options?.kinds &&
      options.kinds.length > 0 &&
      detail?.kind &&
      detail.kind !== 'all' &&
      !options.kinds.includes(detail.kind)
    ) {
      return;
    }

    scheduleUpdate(detail);
  };

  const handleFocusOrVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    const now = Date.now();
    if (now - lastFocusRun < FOCUS_REVALIDATE_MIN_INTERVAL_MS) {
      return;
    }
    lastFocusRun = now;
    // Invalida cache em memória para garantir leitura fresca do localStorage ao voltar para a aba
    runCacheInvalidators(options?.userId, 'all');
    scheduleUpdate({
      kind: 'all',
      action: 'sync',
      userId: options?.userId,
      source: 'cross_tab',
      timestamp: now,
    });
  };

  window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, handleEvent);

  const bindFocus = options?.revalidateOnFocus !== false;
  if (bindFocus) {
    window.addEventListener('focus', handleFocusOrVisibility);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleFocusOrVisibility);
    }
  }

  return () => {
    if (timer) clearTimeout(timer);
    window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, handleEvent);
    if (bindFocus) {
      window.removeEventListener('focus', handleFocusOrVisibility);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleFocusOrVisibility);
      }
    }
  };
}

/**
 * Utilitário exclusivo para testes automatizados (Vitest) resetarem o estado entre cenários.
 */
export function __resetFinancialEventsForTests(customTabId?: string): void {
  processedEventIds.clear();
  if (broadcastChannel) {
    try {
      broadcastChannel.close();
    } catch {
      // ignore
    }
    broadcastChannel = null;
  }
  if (isBrowser() && storageListenerBound) {
    window.removeEventListener('storage', storageListenerBound);
    storageListenerBound = null;
  }
  crossTabInitialized = false;
  tabId = customTabId || `tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
