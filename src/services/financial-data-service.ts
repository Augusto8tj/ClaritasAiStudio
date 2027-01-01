// /src/services/financial-data-service.ts
'use client';

import type {
  Goal,
  BudgetCategory,
  Transaction,
  RobotPerformance,
  TradeDecisionLog,
  EnhancedRobotPerformance,
  AssetProfileV1,
} from '@/lib/types';
import type { EvolutionEvent } from '@/features/trading/hooks/use-strategy-evolution-v2';
import {
  clearEntityRecords,
  deleteRecord,
  getLastPersistenceOutcome,
  getRecord,
  listRecords,
  upsertRecord,
  type BaseEntityRecord,
  type PersistenceOutcome,
} from './gasStore';
import { sanitizeData } from './utils/sanitize-data';
import {
  notifyFinancialDataUpdated,
  type FinancialDataKind,
  type FinancialMutationAction,
} from '@/lib/ajudaIaEvents';

export interface FinancialWriteOptions {
  awaitCloudSync?: boolean;
  onCloudSettled?: (outcome: PersistenceOutcome) => void;
}

export { getLastPersistenceOutcome as getLastFinancialSyncOutcome };
export type { PersistenceOutcome as FinancialSyncOutcome };

const DEFAULT_BUDGET_LIMITS: Record<string, number> = {
  Moradia: 2000,
  Alimentação: 1000,
  Transporte: 500,
  Lazer: 400,
  Compras: 600,
  Outros: 300,
  Contas: 800,
};

function emitFinancialMutation(params: {
  kind: FinancialDataKind;
  action: FinancialMutationAction;
  userId: string;
  entityId?: string;
  summary?: string;
}): void {
  const outcome = getLastPersistenceOutcome();
  notifyFinancialDataUpdated({
    kind: params.kind,
    action: params.action,
    userId: params.userId,
    entityId: params.entityId,
    summary: params.summary,
    syncState: outcome?.cloudState || 'saved_local',
    syncError: outcome?.error || null,
    source: 'service',
  });
}

// --- Transactions ---

export async function getTransactions(userId: string): Promise<Transaction[]> {
  if (!userId) throw new Error('User ID is required.');
  const rows = await listRecords<BaseEntityRecord>('Transacoes', userId);
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.userId || userId),
    description: String(r.description || ''),
    amount: Number(r.amount || 0),
    type: (r.type === 'income' ? 'income' : 'expense') as Transaction['type'],
    category: String(r.category || 'Outros'),
    date: String(r.date || new Date().toISOString().slice(0, 10)),
  }));
}

export async function addTransaction(
  userId: string,
  data: Omit<Transaction, 'id' | 'userId'>,
  options?: FinancialWriteOptions
): Promise<string> {
  if (!userId) throw new Error('User not authenticated.');

  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!description) {
    throw new Error('Informe uma descrição válida para o lançamento.');
  }

  const amount = Number(data.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Informe um valor numérico maior que zero.');
  }

  const type: Transaction['type'] = data.type === 'income' ? 'income' : 'expense';
  const category =
    (typeof data.category === 'string' ? data.category.trim() : '') ||
    (type === 'income' ? 'Receita' : 'Outros');
  const date =
    typeof data.date === 'string' && data.date.trim()
      ? data.date.trim()
      : new Date().toISOString().slice(0, 10);

  const normalizedAmount = Math.round(amount * 100) / 100;
  const id = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  await upsertRecord(
    'Transacoes',
    userId,
    {
      id,
      description,
      amount: normalizedAmount,
      type,
      category,
      date,
      userId,
    },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );

  const message = `Transação "${description}" de R$${normalizedAmount.toFixed(2)} foi salva com sucesso.`;
  emitFinancialMutation({
    kind: 'transaction',
    action: 'create',
    userId,
    entityId: id,
    summary: message,
  });
  return message;
}

export async function updateTransaction(
  userId: string,
  transactionId: string,
  patch: Partial<Omit<Transaction, 'id' | 'userId'>>,
  options?: FinancialWriteOptions
): Promise<Transaction | null> {
  if (!userId || !transactionId) throw new Error('User ID e Transaction ID são obrigatórios.');
  const existing = await getRecord<BaseEntityRecord>('Transacoes', userId, transactionId);
  if (!existing) return null;

  if (patch.amount !== undefined) {
    const num = Number(patch.amount);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error('O valor do lançamento deve ser maior que zero.');
    }
  }
  if (patch.description !== undefined && !patch.description.trim()) {
    throw new Error('A descrição do lançamento não pode ficar vazia.');
  }

  const ownerUserId = String(existing.userId || userId);
  const updated: Transaction = {
    id: String(existing.id),
    description:
      typeof patch.description === 'string' && patch.description.trim()
        ? patch.description.trim()
        : String(existing.description || ''),
    amount:
      typeof patch.amount === 'number' && Number.isFinite(patch.amount) && patch.amount > 0
        ? Math.round(patch.amount * 100) / 100
        : Number(existing.amount || 0),
    type:
      patch.type === 'income' || patch.type === 'expense'
        ? patch.type
        : ((existing.type === 'income' ? 'income' : 'expense') as Transaction['type']),
    category:
      typeof patch.category === 'string' && patch.category.trim()
        ? patch.category.trim()
        : String(existing.category || 'Outros'),
    date:
      typeof patch.date === 'string' && patch.date.trim()
        ? patch.date.trim()
        : String(existing.date || new Date().toISOString().slice(0, 10)),
  };

  await upsertRecord(
    'Transacoes',
    userId,
    { ...updated, userId: ownerUserId },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );

  emitFinancialMutation({
    kind: 'transaction',
    action: 'update',
    userId,
    entityId: updated.id,
    summary: `Lançamento "${updated.description}" atualizado.`,
  });
  return updated;
}

export async function deleteTransaction(
  userId: string,
  transactionId: string,
  options?: FinancialWriteOptions
): Promise<void> {
  if (!userId || !transactionId) throw new Error('User ID e Transaction ID são obrigatórios.');
  await deleteRecord('Transacoes', userId, transactionId, {
    backgroundCloud: !options?.awaitCloudSync,
    onCloudSettled: options?.onCloudSettled,
  });
  emitFinancialMutation({
    kind: 'transaction',
    action: 'delete',
    userId,
    entityId: transactionId,
    summary: `Lançamento removido.`,
  });
}

// --- Financial Summary ---

export async function getFinancialSummary(
  userId: string
): Promise<{ income: number; expenses: number; balance: number }> {
  const transactions = await getTransactions(userId);
  const income = transactions
    .filter((t) => t.type === 'income')
    .reduce((acc, t) => acc + t.amount, 0);
  const expenses = transactions
    .filter((t) => t.type === 'expense')
    .reduce((acc, t) => acc + t.amount, 0);
  return { income, expenses, balance: income - expenses };
}

// --- Goals ---

export async function getGoals(userId: string): Promise<Goal[]> {
  if (!userId) throw new Error('User ID is required.');
  const rows = await listRecords<BaseEntityRecord>('Metas', userId);
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name || ''),
    targetAmount: Number(r.targetAmount || 0),
    currentAmount: Number(r.currentAmount || 0),
    deadline: r.deadline ? String(r.deadline) : undefined,
    imageUrl: String(r.imageUrl || 'https://placehold.co/600x400.png'),
    imageHint: String(r.imageHint || 'financial goal'),
  }));
}

export async function saveGoal(
  userId: string,
  goalData: Omit<Goal, 'id'>,
  options?: FinancialWriteOptions
): Promise<Goal> {
  if (!userId) throw new Error('User not authenticated.');
  const name = typeof goalData.name === 'string' ? goalData.name.trim() : '';
  if (!name) throw new Error('O nome da meta é obrigatório.');

  const targetAmount = Number(goalData.targetAmount);
  if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
    throw new Error('O valor alvo da meta deve ser maior que zero.');
  }

  const currentAmount = Math.max(0, Number(goalData.currentAmount || 0));
  if (!Number.isFinite(currentAmount)) {
    throw new Error('O valor acumulado inicial da meta é inválido.');
  }

  const normalizedGoal: Omit<Goal, 'id'> = {
    ...goalData,
    name,
    targetAmount: Math.round(targetAmount * 100) / 100,
    currentAmount: Math.round(currentAmount * 100) / 100,
  };

  const id = `goal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await upsertRecord(
    'Metas',
    userId,
    { id, userId, ...normalizedGoal },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );

  const created: Goal = { id, ...normalizedGoal };
  emitFinancialMutation({
    kind: 'goal',
    action: 'create',
    userId,
    entityId: id,
    summary: `Meta "${created.name}" criada.`,
  });
  return created;
}

export async function updateGoalImage(
  userId: string,
  goalId: string,
  imageUrl: string,
  options?: FinancialWriteOptions
): Promise<void> {
  if (!userId || !goalId) throw new Error('User ID e Goal ID são obrigatórios.');
  const existing = await getRecord<BaseEntityRecord>('Metas', userId, goalId);
  if (!existing) return;
  await upsertRecord(
    'Metas',
    userId,
    { ...existing, id: goalId, imageUrl },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );
  emitFinancialMutation({
    kind: 'goal',
    action: 'update',
    userId,
    entityId: goalId,
    summary: `Capa da meta atualizada.`,
  });
}

export async function updateGoalProgress(
  userId: string,
  goalId: string,
  currentAmount: number,
  options?: FinancialWriteOptions
): Promise<Goal | null> {
  if (!userId || !goalId) throw new Error('User ID e Goal ID são obrigatórios.');
  const parsedAmount = Number(currentAmount);
  if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
    throw new Error('O valor acumulado da meta deve ser um número válido maior ou igual a zero.');
  }
  const safeAmount = Math.round(parsedAmount * 100) / 100;
  const existing = await getRecord<BaseEntityRecord>('Metas', userId, goalId);
  if (!existing) return null;
  await upsertRecord(
    'Metas',
    userId,
    { ...existing, id: goalId, currentAmount: safeAmount },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );
  const updated: Goal = {
    id: goalId,
    name: String(existing.name || ''),
    targetAmount: Number(existing.targetAmount || 0),
    currentAmount: safeAmount,
    deadline: existing.deadline ? String(existing.deadline) : undefined,
    imageUrl: String(existing.imageUrl || 'https://placehold.co/600x400.png'),
    imageHint: String(existing.imageHint || 'financial goal'),
  };
  emitFinancialMutation({
    kind: 'goal',
    action: 'update',
    userId,
    entityId: goalId,
    summary: `Progresso da meta "${updated.name}" atualizado.`,
  });
  return updated;
}

export async function updateGoal(
  userId: string,
  goalId: string,
  patch: Partial<Pick<Goal, 'name' | 'targetAmount' | 'currentAmount' | 'deadline'>>,
  options?: FinancialWriteOptions
): Promise<Goal | null> {
  if (!userId || !goalId) throw new Error('User ID e Goal ID são obrigatórios.');
  const existing = await getRecord<BaseEntityRecord>('Metas', userId, goalId);
  if (!existing) return null;

  if (patch.name !== undefined && !patch.name.trim()) {
    throw new Error('O nome da meta não pode ficar vazio.');
  }
  if (
    patch.targetAmount !== undefined &&
    (!Number.isFinite(patch.targetAmount) || patch.targetAmount <= 0)
  ) {
    throw new Error('O valor alvo da meta deve ser maior que zero.');
  }
  if (
    patch.currentAmount !== undefined &&
    (!Number.isFinite(patch.currentAmount) || patch.currentAmount < 0)
  ) {
    throw new Error('O valor acumulado da meta não pode ser negativo.');
  }

  const updated: Goal = {
    id: goalId,
    name:
      typeof patch.name === 'string' && patch.name.trim()
        ? patch.name.trim()
        : String(existing.name || ''),
    targetAmount:
      typeof patch.targetAmount === 'number' && Number.isFinite(patch.targetAmount) && patch.targetAmount > 0
        ? Math.round(patch.targetAmount * 100) / 100
        : Number(existing.targetAmount || 0),
    currentAmount:
      typeof patch.currentAmount === 'number' && Number.isFinite(patch.currentAmount) && patch.currentAmount >= 0
        ? Math.round(patch.currentAmount * 100) / 100
        : Number(existing.currentAmount || 0),
    deadline:
      patch.deadline !== undefined
        ? patch.deadline || undefined
        : existing.deadline
          ? String(existing.deadline)
          : undefined,
    imageUrl: String(existing.imageUrl || 'https://placehold.co/600x400.png'),
    imageHint: String(existing.imageHint || 'financial goal'),
  };

  await upsertRecord(
    'Metas',
    userId,
    { ...existing, ...updated, id: goalId, userId },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );
  emitFinancialMutation({
    kind: 'goal',
    action: 'update',
    userId,
    entityId: goalId,
    summary: `Meta "${updated.name}" atualizada.`,
  });
  return updated;
}

export async function deleteGoal(
  userId: string,
  goalId: string,
  options?: FinancialWriteOptions
): Promise<void> {
  if (!goalId || !userId) throw new Error('User ID e Goal ID são obrigatórios.');
  await deleteRecord('Metas', userId, goalId, {
    backgroundCloud: !options?.awaitCloudSync,
    onCloudSettled: options?.onCloudSettled,
  });
  emitFinancialMutation({
    kind: 'goal',
    action: 'delete',
    userId,
    entityId: goalId,
    summary: `Meta removida.`,
  });
}

// --- Budget ---

export function normalizeCategoryKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseLimitsPayload(raw: unknown): Record<string, number> | null {
  if (!raw) return null;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    const cleanKey = key.trim();
    const num = Number(val);
    if (cleanKey && Number.isFinite(num) && num >= 0) {
      result[cleanKey] = num;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

function findMatchingCategoryKey(
  limits: Record<string, number>,
  targetName: string
): string | null {
  const trimmed = targetName.trim();
  if (!trimmed) return null;
  if (Object.prototype.hasOwnProperty.call(limits, trimmed)) return trimmed;
  const normTarget = normalizeCategoryKey(trimmed);
  for (const existing of Object.keys(limits)) {
    if (normalizeCategoryKey(existing) === normTarget) {
      return existing;
    }
  }
  return null;
}

async function getBudgetLimits(userId: string): Promise<Record<string, number>> {
  if (!userId) throw new Error('User ID is required.');
  const doc = await getRecord<BaseEntityRecord>('Orcamento', userId, 'budget');
  const fromJson = parseLimitsPayload(doc?.limitsJSON);
  if (fromJson) return fromJson;
  const fromLegacy = parseLimitsPayload(doc?.limits);
  if (fromLegacy) return fromLegacy;
  return { ...DEFAULT_BUDGET_LIMITS };
}

/**
 * Retorna a união deduplicada das categorias configuradas em budgetLimits
 * com todas as categorias presentes nas despesas registradas (incluindo novas
 * categorias lançadas pelo Ajuda IA), evitando duplicatas por caixa/espaços/acentos.
 * Categorias com despesa e sem limite cadastrado aparecem com budgeted: 0.
 */
export async function getBudgetData(userId: string): Promise<BudgetCategory[]> {
  const [transactions, budgetLimits] = await Promise.all([
    getTransactions(userId),
    getBudgetLimits(userId),
  ]);

  const expensesByNormKey: Record<string, number> = {};
  const expenseDisplayNameByNormKey: Record<string, string> = {};

  for (const t of transactions) {
    if (t.type !== 'expense') continue;
    const displayName = (t.category || 'Outros').trim() || 'Outros';
    const norm = normalizeCategoryKey(displayName);
    if (!norm) continue;
    expensesByNormKey[norm] = (expensesByNormKey[norm] || 0) + t.amount;
    if (!expenseDisplayNameByNormKey[norm]) {
      expenseDisplayNameByNormKey[norm] = displayName;
    }
  }

  const seenNormKeys = new Set<string>();
  const result: BudgetCategory[] = [];

  // 1. Preserva todas as categorias já cadastradas nos limites de orçamento
  for (const [rawName, budgeted] of Object.entries(budgetLimits)) {
    const cleanName = rawName.trim();
    const norm = normalizeCategoryKey(cleanName);
    if (!norm || seenNormKeys.has(norm)) continue;
    seenNormKeys.add(norm);
    result.push({
      name: cleanName,
      budgeted: Number(budgeted || 0),
      spent: expensesByNormKey[norm] || 0,
    });
  }

  // 2. União com categorias presentes em despesas ainda sem limite cadastrado (budgeted: 0)
  for (const [norm, spent] of Object.entries(expensesByNormKey)) {
    if (seenNormKeys.has(norm)) continue;
    seenNormKeys.add(norm);
    result.push({
      name: expenseDisplayNameByNormKey[norm] || 'Outros',
      budgeted: 0,
      spent,
    });
  }

  return result;
}

export async function updateBudgetLimit(
  userId: string,
  name: string,
  newLimit: number,
  options?: FinancialWriteOptions
): Promise<BudgetCategory | null> {
  if (!userId) throw new Error('User not authenticated.');
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Nome da categoria é obrigatório.');
  const numericLimit = Number(newLimit);
  if (!Number.isFinite(numericLimit) || numericLimit < 0) {
    throw new Error('O limite mensal deve ser um valor numérico maior ou igual a zero.');
  }
  const safeLimit = Math.round(numericLimit * 100) / 100;

  const currentLimits = await getBudgetLimits(userId);
  const existingKey = findMatchingCategoryKey(currentLimits, trimmed);
  const resolvedName = existingKey || trimmed;
  const updatedLimits = { ...currentLimits, [resolvedName]: safeLimit };

  await upsertRecord(
    'Orcamento',
    userId,
    { id: 'budget', userId, limitsJSON: updatedLimits },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );
  const transactions = await getTransactions(userId);
  const normResolved = normalizeCategoryKey(resolvedName);
  const spent = transactions
    .filter((t) => t.type === 'expense' && normalizeCategoryKey(t.category || '') === normResolved)
    .reduce((sum, t) => sum + t.amount, 0);

  const saved: BudgetCategory = { name: resolvedName, budgeted: safeLimit, spent };
  emitFinancialMutation({
    kind: 'budget',
    action: existingKey ? 'update' : 'create',
    userId,
    entityId: resolvedName,
    summary: `Limite de "${resolvedName}" definido para R$ ${safeLimit.toFixed(2)}.`,
  });
  return saved;
}

export async function renameBudgetCategory(
  userId: string,
  oldName: string,
  newName: string,
  newLimit?: number,
  options?: FinancialWriteOptions
): Promise<BudgetCategory | null> {
  if (!userId) throw new Error('User not authenticated.');
  const trimmedOld = oldName.trim();
  const trimmedNew = newName.trim();
  if (!trimmedOld || !trimmedNew) {
    throw new Error('Informe o nome atual e o novo nome da categoria.');
  }
  if (newLimit !== undefined && (!Number.isFinite(newLimit) || newLimit < 0)) {
    throw new Error('O novo limite deve ser maior ou igual a zero.');
  }

  const currentLimits = await getBudgetLimits(userId);
  const existingOldKey = findMatchingCategoryKey(currentLimits, trimmedOld);
  const existingNewKey = findMatchingCategoryKey(currentLimits, trimmedNew);
  const inheritedLimit =
    typeof newLimit === 'number' && Number.isFinite(newLimit) && newLimit >= 0
      ? Math.round(newLimit * 100) / 100
      : existingOldKey
        ? currentLimits[existingOldKey]
        : existingNewKey
          ? currentLimits[existingNewKey]
          : 500;

  const updatedLimits: Record<string, number> = {};
  let inserted = false;
  for (const [key, val] of Object.entries(currentLimits)) {
    if (existingOldKey && key === existingOldKey) {
      updatedLimits[trimmedNew] = inheritedLimit;
      inserted = true;
    } else if (existingNewKey && key === existingNewKey && existingNewKey !== existingOldKey) {
      // mescla para evitar duplicata
      continue;
    } else {
      updatedLimits[key] = val;
    }
  }
  if (!inserted) {
    updatedLimits[trimmedNew] = inheritedLimit;
  }

  await upsertRecord(
    'Orcamento',
    userId,
    { id: 'budget', userId, limitsJSON: updatedLimits },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );

  // Atualiza lançamentos da categoria antiga para manter gastos sincronizados
  const transactions = await getTransactions(userId);
  const normOld = normalizeCategoryKey(existingOldKey || trimmedOld);
  const normNew = normalizeCategoryKey(trimmedNew);
  let spent = 0;

  for (const tx of transactions) {
    const txNorm = normalizeCategoryKey(tx.category || '');
    if (txNorm === normOld && normOld !== normNew) {
      await upsertRecord(
        'Transacoes',
        userId,
        { ...tx, category: trimmedNew, userId },
        { immediate: true, backgroundCloud: !options?.awaitCloudSync }
      );
      if (tx.type === 'expense') spent += tx.amount;
    } else if (txNorm === normNew && tx.type === 'expense') {
      spent += tx.amount;
    }
  }

  const renamed: BudgetCategory = { name: trimmedNew, budgeted: inheritedLimit, spent };
  emitFinancialMutation({
    kind: 'all',
    action: 'rename',
    userId,
    entityId: trimmedNew,
    summary: `Categoria "${trimmedOld}" renomeada para "${trimmedNew}".`,
  });
  return renamed;
}

export async function deleteBudgetCategory(
  userId: string,
  name: string,
  options?: FinancialWriteOptions
): Promise<void> {
  if (!userId) throw new Error('User not authenticated.');
  const trimmed = name.trim();
  if (!trimmed) return;
  const currentLimits = await getBudgetLimits(userId);
  const matchedKey = findMatchingCategoryKey(currentLimits, trimmed);
  const keyToRemove = matchedKey || trimmed;
  const updatedLimits: Record<string, number> = {};
  for (const [key, val] of Object.entries(currentLimits)) {
    if (key !== keyToRemove) updatedLimits[key] = val;
  }
  await upsertRecord(
    'Orcamento',
    userId,
    { id: 'budget', userId, limitsJSON: updatedLimits },
    {
      immediate: true,
      backgroundCloud: !options?.awaitCloudSync,
      onCloudSettled: options?.onCloudSettled,
    }
  );
  emitFinancialMutation({
    kind: 'budget',
    action: 'delete',
    userId,
    entityId: keyToRemove,
    summary: `Categoria "${keyToRemove}" removida do orçamento.`,
  });
}

export async function getExpenseCategories(userId: string): Promise<string[]> {
  const [limits, transactions] = await Promise.all([
    getBudgetLimits(userId),
    getTransactions(userId),
  ]);
  const seen = new Set<string>();
  const categories: string[] = [];

  for (const key of Object.keys(limits)) {
    const clean = key.trim();
    const norm = normalizeCategoryKey(clean);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    categories.push(clean);
  }

  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    const clean = (tx.category || '').trim();
    const norm = normalizeCategoryKey(clean);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    categories.push(clean);
  }

  return categories;
}

// --- TRADING SERVICES ---

type PerformanceData = RobotPerformance | EnhancedRobotPerformance;
type Version = 'v1' | 'v2' | 'v3';

export async function saveRobotPerformance(
  userId: string,
  performance: PerformanceData[],
  version: Version
): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Performance_Robos',
    userId,
    {
      id: `robot_council_${version}`,
      userId,
      version,
      robotsJSON: sanitizeData(performance),
    },
    { immediate: false }
  );
}

export async function loadRobotPerformance(
  userId: string,
  version: Version
): Promise<PerformanceData[] | null> {
  if (!userId) return null;
  const doc = await getRecord<BaseEntityRecord>(
    'Performance_Robos',
    userId,
    `robot_council_${version}`
  );
  if (!doc) return null;
  const robots = Array.isArray(doc.robotsJSON) ? doc.robotsJSON : [];
  return robots.map((robot: any) => ({ ...robot, tradeHistory: robot.tradeHistory || [] }));
}

export async function getHallOfFameRobots(userId: string): Promise<RobotPerformance[]> {
  const performanceData = await loadRobotPerformance(userId, 'v1');
  if (!performanceData) return [];
  return (performanceData as RobotPerformance[]).filter(
    (p) => (p.wins || 0) >= 3 && (p.totalProfit || 0) > 4 && (p.sharpeRatio || 0) > 0.62
  );
}

export async function saveTradeDecision(
  userId: string,
  log: TradeDecisionLog,
  version: 'v1' | 'v2' | 'v3' = 'v2'
): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Logs_Decisoes',
    userId,
    {
      ...sanitizeData(log),
      id: log.id || `dec_${Date.now()}`,
      userId,
      version,
    },
    { immediate: true }
  );
}

export async function getTradeDecisionLogs(
  userId: string,
  version: 'v1' | 'v2' | 'v3' = 'v2'
): Promise<TradeDecisionLog[]> {
  if (!userId) return [];
  const rows = await listRecords<BaseEntityRecord>('Logs_Decisoes', userId, {
    predicate: (r) => String(r.version || 'v2') === version,
  });
  return (rows as unknown as TradeDecisionLog[]).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

export async function deleteTradeDecisionLog(userId: string, logId: string): Promise<void> {
  if (!userId || !logId) return;
  await deleteRecord('Logs_Decisoes', userId, logId);
}

export async function clearTradeDecisionLogs(
  userId: string,
  version: 'v1' | 'v2' | 'v3'
): Promise<number> {
  if (!userId) return 0;
  return clearEntityRecords(
    'Logs_Decisoes',
    userId,
    (r) => String(r.version || 'v2') === version
  );
}

// --- Evolution History ---

export async function saveEvolutionHistory(
  userId: string,
  history: EvolutionEvent[],
  version: Version,
  assetSymbol: string
): Promise<void> {
  if (!userId || !history || !assetSymbol) return;
  const serialized = history.map((event) => ({
    ...event,
    timestamp:
      event.timestamp instanceof Date ? event.timestamp.toISOString() : String(event.timestamp),
  }));
  await upsertRecord(
    'Historico_Evolucao',
    userId,
    {
      id: `${version}_${assetSymbol}`,
      userId,
      version,
      assetSymbol,
      historyJSON: sanitizeData(serialized),
    },
    { immediate: false }
  );
}

export async function loadEvolutionHistory(
  userId: string,
  version: Version,
  assetSymbol: string
): Promise<EvolutionEvent[]> {
  if (!userId || !assetSymbol) return [];
  const doc = await getRecord<BaseEntityRecord>(
    'Historico_Evolucao',
    userId,
    `${version}_${assetSymbol}`
  );
  if (!doc || !Array.isArray(doc.historyJSON)) return [];
  return doc.historyJSON
    .map((event: any) => ({ ...event, timestamp: new Date(event.timestamp) }))
    .sort((a: EvolutionEvent, b: EvolutionEvent) => b.timestamp.getTime() - a.timestamp.getTime());
}

export async function clearEvolutionHistory(
  userId: string,
  version: Version,
  assetSymbol: string
): Promise<void> {
  if (!userId || !assetSymbol) return;
  await deleteRecord('Historico_Evolucao', userId, `${version}_${assetSymbol}`);
}

export async function deleteEvolutionEvent(
  userId: string,
  eventTimestamp: string,
  version: Version,
  assetSymbol: string
): Promise<void> {
  if (!userId || !assetSymbol) return;
  const currentHistory = await loadEvolutionHistory(userId, version, assetSymbol);
  const newHistory = currentHistory.filter(
    (event) => event.timestamp.toISOString() !== eventTimestamp
  );
  if (newHistory.length < currentHistory.length) {
    await saveEvolutionHistory(userId, newHistory, version, assetSymbol);
  }
}

// --- Asset Profile V1 ---

export async function loadAssetProfileV1(
  userId: string,
  assetSymbol: string
): Promise<AssetProfileV1 | null> {
  if (!userId || !assetSymbol) return null;
  const doc = await getRecord<BaseEntityRecord>('Perfis_Ativos', userId, assetSymbol);
  return doc ? (doc as unknown as AssetProfileV1) : null;
}

export async function saveAssetProfileV1(
  userId: string,
  profile: AssetProfileV1
): Promise<void> {
  if (!userId || !profile.assetSymbol) return;
  await upsertRecord(
    'Perfis_Ativos',
    userId,
    { ...sanitizeData(profile), id: profile.assetSymbol, userId },
    { immediate: false }
  );
}

// --- Predictive Trade Log ---

export async function savePredictiveTradeLog(userId: string, log: any): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Logs_Preditivos',
    userId,
    {
      ...sanitizeData(log),
      id: log.id || `pred_${Date.now()}`,
      userId,
      archived: 'NAO',
    },
    { immediate: true }
  );
}

export async function getPredictiveTradeLogs(userId: string): Promise<any[]> {
  if (!userId) return [];
  const rows = await listRecords<BaseEntityRecord>('Logs_Preditivos', userId, {
    predicate: (r) => String(r.archived || 'NAO') !== 'SIM',
  });
  return rows.sort(
    (a, b) =>
      new Date(String(b.timestamp || 0)).getTime() - new Date(String(a.timestamp || 0)).getTime()
  );
}

export async function deletePredictiveTradeLog(userId: string, logId: string): Promise<void> {
  if (!userId || !logId) return;
  await deleteRecord('Logs_Preditivos', userId, logId);
}

export async function clearPredictiveTradeLogs(userId: string): Promise<number> {
  if (!userId) return 0;
  return clearEntityRecords(
    'Logs_Preditivos',
    userId,
    (r) => String(r.archived || 'NAO') !== 'SIM'
  );
}

export const archiveOldLogs = async (userId: string): Promise<number> => {
  if (!userId) return 0;
  const cutoffDate = new Date();
  cutoffDate.setMonth(cutoffDate.getMonth() - 3);
  const cutoffMs = cutoffDate.getTime();
  const active = await getPredictiveTradeLogs(userId);
  const old = active.filter((l) => Date.parse(String(l.timestamp || '')) < cutoffMs).slice(0, 100);
  for (const item of old) {
    await upsertRecord(
      'Logs_Preditivos',
      userId,
      { ...item, id: String(item.id), userId, archived: 'SIM' },
      { immediate: false }
    );
  }
  return old.length;
};

// --- Council Decision Persistence ---

export async function saveCouncilDecisionLog(userId: string, data: any): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Decisoes_Conselho',
    userId,
    {
      ...sanitizeData(data),
      id: `dec_${Date.now()}`,
      userId,
      timestamp: data?.timestamp || new Date().toISOString(),
    },
    { immediate: true }
  );
}

export async function getCouncilDecisionLogs(userId: string, limitN = 15): Promise<any[]> {
  if (!userId) return [];
  const rows = await listRecords<BaseEntityRecord>('Decisoes_Conselho', userId);
  return rows
    .sort(
      (a, b) =>
        new Date(String(b.timestamp || 0)).getTime() -
        new Date(String(a.timestamp || 0)).getTime()
    )
    .slice(0, limitN);
}

// --- Models Persistence ---

export async function savePredictiveModels(
  userId: string,
  models: Record<string, any>
): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Modelos_Preditivos',
    userId,
    {
      id: 'all_horizons',
      userId,
      modelsJSON: sanitizeData(models),
    },
    { immediate: false }
  );
}

export async function loadPredictiveModels(userId: string): Promise<Record<string, any> | null> {
  if (!userId) return null;
  const doc = await getRecord<BaseEntityRecord>('Modelos_Preditivos', userId, 'all_horizons');
  if (!doc) return null;
  return (doc.modelsJSON as Record<string, any>) || null;
}

// --- Backtesting ---

export async function saveBacktestRun(userId: string, asset: string, run: any): Promise<void> {
  if (!userId) throw new Error('User not authenticated.');
  await upsertRecord(
    'Backtests',
    userId,
    {
      ...sanitizeData(run),
      id: run?.id || `bt_${Date.now()}`,
      userId,
      asset,
      timestamp: run?.timestamp || new Date().toISOString(),
    },
    { immediate: true }
  );
}

export async function getBacktestRuns(userId: string, asset: string, limitN = 10) {
  if (!userId) throw new Error('User not authenticated.');
  const rows = await listRecords<BaseEntityRecord>('Backtests', userId, {
    predicate: (r) => String(r.asset || '') === asset,
  });
  return rows
    .sort(
      (a, b) =>
        new Date(String(b.timestamp || 0)).getTime() -
        new Date(String(a.timestamp || 0)).getTime()
    )
    .slice(0, limitN);
}

// --- Ollama Benchmark ---

export async function saveOllamaBenchmark(userId: string, result: any): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Benchmarks_Ollama',
    userId,
    {
      ...sanitizeData(result),
      id: `bench_${Date.now()}`,
      userId,
      timestamp: new Date().toISOString(),
    },
    { immediate: true }
  );
}

export async function getOllamaBenchmarkHistory(userId: string): Promise<any[]> {
  if (!userId) return [];
  const rows = await listRecords<BaseEntityRecord>('Benchmarks_Ollama', userId);
  return rows.sort(
    (a, b) =>
      new Date(String(b.timestamp || 0)).getTime() - new Date(String(a.timestamp || 0)).getTime()
  );
}
