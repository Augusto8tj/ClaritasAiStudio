import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

// Teste de fiação (leitura do código): não substitui um teste de execução em Demo.
const ui = readFileSync('src/components/labs/ApexOmniDeskV10.tsx', 'utf8');

describe('Radar com vários ativos', () => {
  test('sinais simultâneos entram em fila', () => {
    expect(ui).toContain('radarQueueRef.current = radarQueueRef.current.then(runSignal)');
    expect(ui).toContain('await openOrder({');
  });
  test('conta real mantém 1 posição por classe', () => {
    expect(ui).toMatch(/isRealAccountMode\(executionModeRef\.current\)\s*\?\s*DEFAULT_RADAR_MAX_OPEN_PER_CLASS/);
  });
});
