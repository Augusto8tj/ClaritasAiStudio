import { describe, expect, it } from 'vitest';
import {
  createDefaultRealPilotState,
  enforceFixedRealPilotConfig,
  loadPersistedRealPilotState,
  REAL_PILOT_FIXED_MAX_POSITIONS,
  REAL_PILOT_FIXED_STAKE_USD,
  reconcilePendingRealPilotContracts,
  reconcileUnknownBuyOrderWithPortfolio,
  reserveRealPilotContract,
  updateRealPilotConfig,
  validateRealPilotOrder,
  type RealPilotStorageLike,
} from '@/engines/omni-v10-real-pilot';

function createMemoryStorage(): RealPilotStorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
  };
}

function readyPilotState() {
  return { ...createDefaultRealPilotState(1_700_000_000_000), demoAutoCleanTradesCount: 30 };
}

describe('Piloto Real — reconciliação na reconexão, timeout de compra e fixação US$ 1 / 1 posição', () => {
  it('ao reconectar consulta cada contrato pendente via proposal_open_contract e registra o resultado real', async () => {
    const store = createMemoryStorage();
    let state = reserveRealPilotContract(readyPilotState(), 777001, 0.85, store, 1000);
    state = reserveRealPilotContract(state, 777002, 0.75, store, 2000);

    const queriedIds: number[] = [];
    const res = await reconcilePendingRealPilotContracts({
      state: loadPersistedRealPilotState(store),
      storage: store,
      nowMs: 5000,
      fetchContractStatus: async (contractId) => {
        queriedIds.push(contractId);
        if (contractId === 777001) {
          return {
            contractId,
            symbol: '1HZ50V',
            isSold: true,
            status: 'lost',
            profitUsd: -0.92,
          };
        }
        // Contrato 777002 ainda está aberto na Deriv -> deve manter reserva
        return {
          contractId,
          symbol: 'R_75',
          isSold: false,
          status: 'open',
          profitUsd: 0.15,
        };
      },
    });

    expect(queriedIds).toEqual([777001, 777002]);
    expect(res.settledContracts).toEqual([
      { contractId: 777001, pnlUsd: -0.92, symbol: '1HZ50V' },
    ]);
    expect(res.stillOpenContractIds).toEqual([777002]);
    expect(res.unresolvedContractIds).toEqual([]);

    const reloaded = loadPersistedRealPilotState(store);
    expect(reloaded.pilotTradesCount).toBe(1);
    expect(reloaded.pilotCumulativeLossUsd).toBe(0.92);
    expect(reloaded.pendingPilotRiskByContract).toEqual({ '777002': 0.75 });
    expect(reloaded.settledPilotContractIds).toContain(777001);
  });

  it('se a consulta proposal_open_contract falhar, mantém a reserva bloqueando novas ordens', async () => {
    const store = createMemoryStorage();
    reserveRealPilotContract(readyPilotState(), 888001, 0.9, store, 1000);

    const res = await reconcilePendingRealPilotContracts({
      state: loadPersistedRealPilotState(store),
      storage: store,
      fetchContractStatus: async () => null,
    });

    expect(res.settledContracts).toEqual([]);
    expect(res.unresolvedContractIds).toEqual([888001]);
    expect(res.nextState.pendingPilotRiskByContract).toEqual({ '888001': 0.9 });

    const check = validateRealPilotOrder({
      state: res.nextState,
      pilotSessionConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 0.9,
      dataSource: 'DERIV_WS',
    });
    expect(check.allowed).toBe(false);
  });

  it('compra com timeout/resposta desconhecida bloqueia até portfolio confirmar e reserva contrato recém-descoberto no Piloto', async () => {
    const store = createMemoryStorage();
    const initialPilot = readyPilotState();

    // 1. Se a consulta de portfolio falhar, NÃO libera (verified = false)
    const failedCheck = await reconcileUnknownBuyOrderWithPortfolio({
      pending: {
        symbol: '1HZ50V',
        mode: 'DERIV_API_REAL_PILOT',
        plannedRiskUsd: 0.88,
        knownContractIdsBeforeBuy: [],
        reason: 'Timeout na requisição Deriv',
        triggeredAt: 1000,
      },
      pilotState: initialPilot,
      storage: store,
      fetchPortfolio: async () => ({ ok: false, contracts: [], error: 'WS desconectado' }),
    });
    expect(failedCheck.verified).toBe(false);
    expect(failedCheck.discoveredContractIds).toEqual([]);

    // 2. Ao reconectar e consultar portfolio com sucesso, descobre contrato #999001 e reserva imediatamente no Piloto
    const recoveredCheck = await reconcileUnknownBuyOrderWithPortfolio({
      pending: {
        symbol: '1HZ50V',
        mode: 'DERIV_API_REAL_PILOT',
        plannedRiskUsd: 0.88,
        knownContractIdsBeforeBuy: [],
        reason: 'Timeout na requisição Deriv',
        triggeredAt: 1000,
      },
      pilotState: initialPilot,
      storage: store,
      fetchPortfolio: async () => ({
        ok: true,
        contracts: [{ contractId: 999001, symbol: '1HZ50V', isSold: false }],
      }),
    });
    expect(recoveredCheck.verified).toBe(true);
    expect(recoveredCheck.discoveredContractIds).toEqual([999001]);
    expect(recoveredCheck.nextPilotState.pendingPilotRiskByContract).toEqual({ '999001': 0.88 });

    // Com a reserva aplicada, nova ordem no Piloto fica bloqueada pelo limite de 1 posição
    const blockedNext = validateRealPilotOrder({
      state: recoveredCheck.nextPilotState,
      pilotSessionConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 0.5,
      dataSource: 'DERIV_WS',
    });
    expect(blockedNext.allowed).toBe(false);
  });

  it('enforceFixedRealPilotConfig fixa stake em US$ 1 e 1 posição preservando contadores persistidos', () => {
    const store = createMemoryStorage();
    let legacy = updateRealPilotConfig(
      readyPilotState(),
      { stakeUsd: 5, maxConcurrentPositions: 3 },
      store
    );
    legacy = reserveRealPilotContract(legacy, 555001, 0.6, store);

    const fixed = enforceFixedRealPilotConfig(legacy, store);
    expect(fixed.config.stakeUsd).toBe(REAL_PILOT_FIXED_STAKE_USD);
    expect(fixed.config.maxConcurrentPositions).toBe(REAL_PILOT_FIXED_MAX_POSITIONS);
    expect(fixed.config.stakeUsd).toBe(1);
    expect(fixed.config.maxConcurrentPositions).toBe(1);
    expect(fixed.demoAutoCleanTradesCount).toBe(30);
    expect(fixed.pendingPilotRiskByContract).toEqual({ '555001': 0.6 });
  });
});
