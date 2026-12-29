import { describe, expect, test } from 'vitest';
import {
  createDefaultRealPilotState,
  loadPersistedRealPilotState,
  recordRealPilotClosedTrade,
  reserveRealPilotContract,
  validateRealPilotOrder,
} from '../omni-v10-real-pilot';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const ready = () => ({ ...createDefaultRealPilotState(1), demoAutoCleanTradesCount: 30 });
const order = (state: ReturnType<typeof ready>) =>
  validateRealPilotOrder({
    state, pilotSessionConfirmed: true, openPositions: [], proposedStakeUsd: 1,
    proposedNewRiskUsd: 0.5, dataSource: 'DERIV_WS',
  });

describe('Piloto Real: fechamento não observado', () => {
  test('a reserva sobrevive à recarga e continua bloqueando', () => {
    const store = memory();
    reserveRealPilotContract(ready(), 111, 0.5, store);
    const reloaded = loadPersistedRealPilotState(store);
    expect(reloaded.pendingPilotRiskByContract).toEqual({ '111': 0.5 });
    expect(order(reloaded).allowed).toBe(false); // limite de 1 posição
  });

  test('fechamento libera a reserva, soma a perda e não ressuscita', () => {
    const store = memory();
    let s = reserveRealPilotContract(ready(), 111, 0.5, store);
    s = recordRealPilotClosedTrade(s, { id: 'a', contractId: 111, mode: 'DERIV_API_REAL_PILOT', pnlUsd: -0.5 }, store);
    const reloaded = loadPersistedRealPilotState(store);
    expect(reloaded.pendingPilotRiskByContract).toEqual({});
    expect(reloaded.pilotCumulativeLossUsd).toBe(0.5);
    expect(order(reloaded).allowed).toBe(true);
  });
});
