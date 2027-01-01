// /src/services/__tests__/financial-sync-architecture.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addTransaction,
  deleteBudgetCategory,
  deleteGoal,
  deleteTransaction,
  getBudgetData,
  getExpenseCategories,
  getFinancialSummary,
  getGoals,
  getLastFinancialSyncOutcome,
  getTransactions,
  renameBudgetCategory,
  saveGoal,
  updateBudgetLimit,
  updateGoal,
  updateGoalProgress,
  updateTransaction,
} from '@/services/financial-data-service';
import {
  clearSyncQueue,
  getPendingSyncQueue,
  getSyncStatus,
  hydratePersistentSyncQueue,
  retryPendingSync,
  setGasUrl,
} from '@/services/gasApi';
import {
  clearAllUserLocalCaches,
  invalidateLocalMemoryCache,
  syncAllUserData,
} from '@/services/gasStore';
import {
  __resetFinancialEventsForTests,
  CROSS_TAB_STORAGE_KEY,
  ensureCrossTabFinancialSync,
  FINANCIAL_DATA_UPDATED_EVENT,
  subscribeFinancialDataUpdates,
  type FinancialDataUpdatedDetail,
} from '@/lib/ajudaIaEvents';

const USER_A = 'usr_test_alpha';
const USER_B = 'usr_test_beta';
const MOCK_GAS_URL = 'https://script.google.com/macros/s/test-claritas-sync/exec';

// Compatibilidade dupla: usa jsdom nativo no Vitest e shim leve de Storage/Window no bun test
function ensureTestBrowserGlobals(): void {
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.localStorage !== 'undefined') {
    return;
  }

  const createMemoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      clear() {
        map.clear();
      },
      getItem(key: string) {
        return map.has(key) ? map.get(key)! : null;
      },
      key(index: number) {
        return Array.from(map.keys())[index] ?? null;
      },
      removeItem(key: string) {
        map.delete(key);
      },
      setItem(key: string, value: string) {
        map.set(key, String(value));
      },
    };
  };

  const target = new EventTarget();
  const localStorageMock = createMemoryStorage();
  const sessionStorageMock = createMemoryStorage();

  const winShim = {
    localStorage: localStorageMock,
    sessionStorage: sessionStorageMock,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };

  Object.defineProperty(globalThis, 'window', {
    value: winShim,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: sessionStorageMock,
    writable: true,
    configurable: true,
  });

  if (typeof globalThis.StorageEvent === 'undefined') {
    class StorageEventShim extends Event {
      readonly key: string | null;
      readonly newValue: string | null;
      readonly oldValue: string | null;
      constructor(type: string, init?: { key?: string | null; newValue?: string | null; oldValue?: string | null }) {
        super(type);
        this.key = init?.key ?? null;
        this.newValue = init?.newValue ?? null;
        this.oldValue = init?.oldValue ?? null;
      }
    }
    Object.defineProperty(globalThis, 'StorageEvent', {
      value: StorageEventShim,
      writable: true,
      configurable: true,
    });
  }
}

ensureTestBrowserGlobals();

describe('Arquitetura Financeira & Sincronização do Ajuda IA Claritas', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    clearAllUserLocalCaches();
    clearSyncQueue();
    __resetFinancialEventsForTests('tab_test_A');
    // Por padrão, roda em modo local determinístico (sem chamadas externas)
    // Exceto nos testes de nuvem que configuram MOCK_GAS_URL explicitamente
    setGasUrl('');
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    clearAllUserLocalCaches();
    clearSyncQueue();
    window.localStorage.clear();
  });

  it('Cenário 1: Despesa em categoria existente atualiza extrato, resumo, orçamento e dispara evento', async () => {
    const events: FinancialDataUpdatedDetail[] = [];
    const listener = (ev: Event) => {
      events.push((ev as CustomEvent<FinancialDataUpdatedDetail>).detail);
    };
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, listener);

    await addTransaction(USER_A, {
      description: 'Almoço executivo',
      amount: 120,
      type: 'expense',
      category: 'Alimentação',
      date: '2026-04-10',
    });

    window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, listener);

    const transactions = await getTransactions(USER_A);
    const summary = await getFinancialSummary(USER_A);
    const budget = await getBudgetData(USER_A);
    const foodBudget = budget.find((b) => b.name === 'Alimentação');

    expect(transactions).toHaveLength(1);
    expect(transactions[0].description).toBe('Almoço executivo');
    expect(summary).toEqual({ income: 0, expenses: 120, balance: -120 });
    expect(foodBudget).toBeDefined();
    expect(foodBudget?.budgeted).toBe(1000);
    expect(foodBudget?.spent).toBe(120);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('transaction');
    expect(events[0].action).toBe('create');
    expect(events[0].userId).toBe(USER_A);
  });

  it('Cenário 2: Despesa em nova categoria sem limite aparece no Orçamento com budgeted: 0 e sem duplicação por caixa/acentos', async () => {
    await addTransaction(USER_A, {
      description: 'Consulta clínica pet',
      amount: 85,
      type: 'expense',
      category: 'Veterinário',
      date: '2026-04-11',
    });

    // Segunda despesa com variação de maiúsculas, espaços e sem acento
    await addTransaction(USER_A, {
      description: 'Vacina',
      amount: 65,
      type: 'expense',
      category: '  veterinario  ',
      date: '2026-04-12',
    });

    const budget = await getBudgetData(USER_A);
    const vetCategories = budget.filter((c) =>
      c.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === 'veterinario'
    );

    expect(vetCategories).toHaveLength(1);
    expect(vetCategories[0].name).toBe('Veterinário');
    expect(vetCategories[0].budgeted).toBe(0);
    expect(vetCategories[0].spent).toBe(150);

    // Preserva categorias padrão existentes
    expect(budget.find((c) => c.name === 'Moradia')?.budgeted).toBe(2000);

    // Também aparece em getExpenseCategories sem duplicatas
    const categories = await getExpenseCategories(USER_A);
    const vetInSelect = categories.filter(
      (c) => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === 'veterinario'
    );
    expect(vetInSelect).toHaveLength(1);

    // Ao definir limite depois, preserva o gasto acumulado
    const updated = await updateBudgetLimit(USER_A, 'veterinario', 400);
    expect(updated?.budgeted).toBe(400);
    expect(updated?.spent).toBe(150);
  });

  it('Cenário 3: Receita atualiza extrato, recalcula saldo/resumo e não polui categorias de despesa do orçamento', async () => {
    await addTransaction(USER_A, {
      description: 'Salário Mensal',
      amount: 2500,
      type: 'income',
      category: 'Salário',
      date: '2026-04-05',
    });
    await addTransaction(USER_A, {
      description: 'Supermercado',
      amount: 350,
      type: 'expense',
      category: 'Alimentação',
      date: '2026-04-06',
    });

    const transactions = await getTransactions(USER_A);
    const summary = await getFinancialSummary(USER_A);
    const budget = await getBudgetData(USER_A);

    expect(transactions).toHaveLength(2);
    expect(summary).toEqual({ income: 2500, expenses: 350, balance: 2150 });
    expect(budget.find((c) => c.name === 'Salário')).toBeUndefined();
    expect(budget.find((c) => c.name === 'Alimentação')?.spent).toBe(350);
  });

  it('Cenário 4: Edição de lançamento existente altera no local sem duplicação e recalcula orçamento e saldo', async () => {
    await addTransaction(USER_A, {
      description: 'Uber aeroporto',
      amount: 90,
      type: 'expense',
      category: 'Transporte',
      date: '2026-04-07',
    });

    const [created] = await getTransactions(USER_A);
    const updated = await updateTransaction(USER_A, created.id, {
      amount: 140,
      category: 'Viagens',
      description: 'Uber aeroporto (corrigido)',
    });

    expect(updated?.amount).toBe(140);
    expect(updated?.category).toBe('Viagens');

    const allTx = await getTransactions(USER_A);
    expect(allTx).toHaveLength(1); // Sem duplicação

    const summary = await getFinancialSummary(USER_A);
    expect(summary.expenses).toBe(140);

    const budget = await getBudgetData(USER_A);
    expect(budget.find((b) => b.name === 'Transporte')?.spent).toBe(0);
    expect(budget.find((b) => b.name === 'Viagens')).toEqual({
      name: 'Viagens',
      budgeted: 0,
      spent: 140,
    });
  });

  it('Cenário 5: Exclusão de lançamento remove do extrato e recalcula resumo e orçamento', async () => {
    await addTransaction(USER_A, {
      description: 'Farmácia',
      amount: 75,
      type: 'expense',
      category: 'Saúde',
      date: '2026-04-08',
    });

    const [tx] = await getTransactions(USER_A);
    await deleteTransaction(USER_A, tx.id);

    const afterTx = await getTransactions(USER_A);
    const summary = await getFinancialSummary(USER_A);
    const budget = await getBudgetData(USER_A);

    expect(afterTx).toHaveLength(0);
    expect(summary).toEqual({ income: 0, expenses: 0, balance: 0 });
    // Categoria sem limite e sem gastos não permanece sujando o orçamento
    expect(budget.find((b) => b.name === 'Saúde')).toBeUndefined();
  });

  it('Cenário 6: Metas (criar, editar, aportar e excluir) persistem e emitem eventos', async () => {
    const goalEvents: FinancialDataUpdatedDetail[] = [];
    const listener = (ev: Event) => {
      const detail = (ev as CustomEvent<FinancialDataUpdatedDetail>).detail;
      if (detail.kind === 'goal') goalEvents.push(detail);
    };
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, listener);

    const created = await saveGoal(USER_A, {
      name: 'Reserva de Emergência',
      targetAmount: 15000,
      currentAmount: 2000,
      imageUrl: 'https://placehold.co/600x400.png',
      imageHint: 'emergency fund',
    });

    await updateGoalProgress(USER_A, created.id, 3500);
    await updateGoal(USER_A, created.id, { targetAmount: 20000 });

    let goals = await getGoals(USER_A);
    expect(goals).toHaveLength(1);
    expect(goals[0].currentAmount).toBe(3500);
    expect(goals[0].targetAmount).toBe(20000);

    await deleteGoal(USER_A, created.id);
    window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, listener);

    goals = await getGoals(USER_A);
    expect(goals).toHaveLength(0);
    expect(goalEvents.map((e) => e.action)).toEqual(['create', 'update', 'update', 'delete']);
  });

  it('Cenário 7: Falha na nuvem mantém dados locais, persiste fila após reload e reenvia sem duplicação ao recuperar rede', async () => {
    setGasUrl(MOCK_GAS_URL);

    // Simula rede / Google Apps Script indisponível
    const sentPayloads: Array<Record<string, unknown>> = [];
    let cloudOnline = false;

    global.fetch = vi.fn(async (_input, init) => {
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'GET') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { Transacoes: [], Metas: [], Orcamento: [] },
          }),
        } as unknown as Response;
      }

      if (!cloudOnline) {
        throw new Error('Failed to fetch (offline simulation)');
      }

      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      sentPayloads.push(parsed);
      return {
        ok: true,
        json: async () => ({ success: true }),
      } as unknown as Response;
    }) as typeof fetch;

    // 1. Grava despesa com nuvem fora do ar (awaitCloudSync para inspecionar o resultado exato)
    await addTransaction(
      USER_A,
      {
        description: 'Internet fibra',
        amount: 119.9,
        type: 'expense',
        category: 'Contas',
        date: '2026-04-09',
      },
      { awaitCloudSync: true }
    );

    const outcomeAfterFail = getLastFinancialSyncOutcome();
    expect(outcomeAfterFail?.localSaved).toBe(true);
    expect(outcomeAfterFail?.cloudState).toBe('sync_failed');
    expect(getSyncStatus().cloudState).toBe('sync_failed');

    // Dado local permanece salvo e fila persistida em localStorage
    const [savedTx] = await getTransactions(USER_A);
    expect(savedTx.description).toBe('Internet fibra');
    expect(getPendingSyncQueue(USER_A)).toHaveLength(1);

    // 2. Edita o mesmo registro ainda offline -> fila deve coalescer (deduplicar), mantendo apenas 1 operação!
    await updateTransaction(
      USER_A,
      savedTx.id,
      { amount: 129.9 },
      { awaitCloudSync: true }
    );
    expect(getPendingSyncQueue(USER_A)).toHaveLength(1);

    // 3. Simula fechamento e reabertura do navegador (limpa cache em memória e re-hidrata fila do localStorage)
    invalidateLocalMemoryCache();
    const hydratedQueue = hydratePersistentSyncQueue();
    expect(hydratedQueue).toHaveLength(1);
    expect(hydratedQueue[0].recordId).toBe(savedTx.id);
    expect(getSyncStatus().cloudState).toBe('sync_failed');

    // 4. Nuvem volta online e retryPendingSync reenvia com idempotência sem duplicar
    cloudOnline = true;
    const retryRes = await retryPendingSync(USER_A);
    expect(retryRes.synced).toBe(1);
    expect(retryRes.remaining).toBe(0);
    expect(getPendingSyncQueue(USER_A)).toHaveLength(0);
    expect(getSyncStatus().cloudState).toBe('synced');
    expect(sentPayloads).toHaveLength(1);
    expect((sentPayloads[0].record as Record<string, unknown>).amount).toBe(129.9);

    // 5. Testa exclusão offline + syncAllUserData (GET_ALL não pode ressuscitar item deletado localmente!)
    cloudOnline = false;
    await deleteTransaction(USER_A, savedTx.id, { awaitCloudSync: true });
    expect(await getTransactions(USER_A)).toHaveLength(0);
    expect(getPendingSyncQueue(USER_A)).toHaveLength(1);
    expect(getPendingSyncQueue(USER_A)[0].action).toBe('EXCLUIR_REGISTRO');

    // Simula GET_ALL retornando o registro antigo antes do delete subir
    global.fetch = vi.fn(async (_input, init) => {
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'GET') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { Transacoes: [{ ...savedTx, userId: USER_A }] },
          }),
        } as unknown as Response;
      }
      throw new Error('Still offline for delete');
    }) as typeof fetch;

    await syncAllUserData(USER_A, true);
    expect(await getTransactions(USER_A)).toHaveLength(0);
  });

  it('Cenário 8: Sincronização entre abas invalida cache em memória, atualiza outra aba sem loop e respeita isolamento por usuário', async () => {
    ensureCrossTabFinancialSync();

    // Popula cache em memória na Aba A inicialmente vazio
    expect(await getTransactions(USER_A)).toHaveLength(0);

    const receivedUserA: FinancialDataUpdatedDetail[] = [];
    const receivedUserB: FinancialDataUpdatedDetail[] = [];

    const unsubA = subscribeFinancialDataUpdates(
      (detail) => {
        if (detail) receivedUserA.push(detail);
      },
      { userId: USER_A, debounceMs: 0, revalidateOnFocus: false }
    );
    const unsubB = subscribeFinancialDataUpdates(
      (detail) => {
        if (detail) receivedUserB.push(detail);
      },
      { userId: USER_B, debounceMs: 0, revalidateOnFocus: false }
    );

    // Simula Aba B gravando uma transação diretamente no localStorage e emitindo evento storage
    const remoteTx = {
      id: 'tx_from_tab_b',
      userId: USER_A,
      description: 'Compra na Aba B',
      amount: 210,
      type: 'expense',
      category: 'Compras',
      date: '2026-04-14',
      atualizadoEm: new Date().toISOString(),
    };
    window.localStorage.setItem(`claritas_data_v1_${USER_A}_Transacoes`, JSON.stringify([remoteTx]));

    const pulsePayload: FinancialDataUpdatedDetail = {
      kind: 'transaction',
      action: 'create',
      userId: USER_A,
      entityId: remoteTx.id,
      eventId: 'evt_cross_tab_unique_001',
      originTabId: 'tab_remote_B',
      timestamp: Date.now(),
    };

    const dispatchStoragePulse = () => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: CROSS_TAB_STORAGE_KEY,
          newValue: JSON.stringify(pulsePayload),
        })
      );
    };

    // Dispara duas vezes com o mesmo eventId para comprovar deduplicação e ausência de loop
    dispatchStoragePulse();
    dispatchStoragePulse();

    unsubA();
    unsubB();

    // Aba A recebeu exatamente 1 atualização; Aba B (outro usuário) recebeu 0
    expect(receivedUserA).toHaveLength(1);
    expect(receivedUserA[0].source).toBe('cross_tab');
    expect(receivedUserB).toHaveLength(0);

    // Cache em memória da Aba A foi invalidado automaticamente e agora lê o registro da Aba B!
    const refreshedTx = await getTransactions(USER_A);
    expect(refreshedTx).toHaveLength(1);
    expect(refreshedTx[0].description).toBe('Compra na Aba B');
  });

  it('Cenário 9: Persistência após recarregamento, renomeação/exclusão de categoria, validação de entrada e isolamento entre usuários', async () => {
    await addTransaction(USER_A, {
      description: 'Streaming',
      amount: 55,
      type: 'expense',
      category: 'Assinaturas',
      date: '2026-04-02',
    });
    await renameBudgetCategory(USER_A, 'Assinaturas', 'Streaming & Apps', 120);
    await saveGoal(USER_A, {
      name: 'Notebook Novo',
      targetAmount: 6000,
      currentAmount: 1500,
      imageUrl: 'https://placehold.co/600x400.png',
      imageHint: 'laptop',
    });

    // Simula reload total limpando o cache em memória (mantendo localStorage)
    invalidateLocalMemoryCache();

    const reloadedTx = await getTransactions(USER_A);
    const reloadedBudget = await getBudgetData(USER_A);
    const reloadedGoals = await getGoals(USER_A);

    expect(reloadedTx).toHaveLength(1);
    expect(reloadedTx[0].category).toBe('Streaming & Apps');
    expect(reloadedBudget.find((b) => b.name === 'Streaming & Apps')).toEqual({
      name: 'Streaming & Apps',
      budgeted: 120,
      spent: 55,
    });
    expect(reloadedGoals).toHaveLength(1);
    expect(reloadedGoals[0].name).toBe('Notebook Novo');

    // Isolamento estrito entre USER_A e USER_B
    expect(await getTransactions(USER_B)).toHaveLength(0);
    expect(await getGoals(USER_B)).toHaveLength(0);
    expect(
      (await getBudgetData(USER_B)).find((b) => b.name === 'Streaming & Apps')
    ).toBeUndefined();

    // Validação: operações inválidas rejeitam e NÃO disparam evento de sucesso
    const invalidEvents: FinancialDataUpdatedDetail[] = [];
    const listener = (ev: Event) => {
      invalidEvents.push((ev as CustomEvent<FinancialDataUpdatedDetail>).detail);
    };
    window.addEventListener(FINANCIAL_DATA_UPDATED_EVENT, listener);

    await expect(
      addTransaction(USER_A, {
        description: 'Valor negativo',
        amount: -10,
        type: 'expense',
        category: 'Outros',
        date: '2026-04-02',
      })
    ).rejects.toThrow();

    await expect(
      saveGoal(USER_A, {
        name: '   ',
        targetAmount: 1000,
        currentAmount: 0,
        imageUrl: '',
        imageHint: '',
      })
    ).rejects.toThrow();

    await expect(updateBudgetLimit(USER_A, 'Outros', -50)).rejects.toThrow();

    window.removeEventListener(FINANCIAL_DATA_UPDATED_EVENT, listener);
    expect(invalidEvents).toHaveLength(0);

    // Excluir categoria remove o limite mantendo a despesa no extrato (e aparecendo com budgeted: 0)
    await deleteBudgetCategory(USER_A, 'Streaming & Apps');
    const afterCatDelete = await getBudgetData(USER_A);
    expect(afterCatDelete.find((b) => b.name === 'Streaming & Apps')).toEqual({
      name: 'Streaming & Apps',
      budgeted: 0,
      spent: 55,
    });
  });
});
