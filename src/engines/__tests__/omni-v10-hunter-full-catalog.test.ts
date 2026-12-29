import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OMNI_V10_RISK_CONFIG,
  generateFallbackSeedCandles,
} from '@/engines/omni-v10-quant-engine';
import {
  clearContractsForMultiplierCache,
  parseDerivContractsForMultipliers,
  runRateLimitedQueue,
  scanDerivUniverseOos,
  type ContractsForMultiplierProbe,
} from '@/services/omni-v10-deriv-bridge';
import type { DerivActiveSymbolItem } from '@/types/omni-desk-v10';

function makeSyntheticCatalog(total: number): DerivActiveSymbolItem[] {
  const items: DerivActiveSymbolItem[] = [];
  for (let i = 1; i <= total; i += 1) {
    const isClosed = i % 5 === 0; // 20% mercado fechado
    const isSuspended = i === 13; // mercado suspenso -> também mercado fechado
    items.push({
      symbol: `SYN_${String(i).padStart(3, '0')}`,
      displayName: `Synthetic Index ${i}`,
      market: 'synthetic_index',
      submarket: 'random_index',
      pipSize: 0.01,
      exchangeIsOpen: !isClosed,
      isTradingSuspended: isSuspended,
    });
  }
  return items;
}

describe('Caçador Catálogo Completo (sem .slice(0, 28)) + fila contracts_for com limite de taxa', () => {
  it('removeu o corte .slice(0, 28) do Caçador no componente ApexOmniDeskV10', () => {
    const componentPath = path.resolve(
      process.cwd(),
      'src/components/labs/ApexOmniDeskV10.tsx'
    );
    const source = fs.readFileSync(componentPath, 'utf-8');
    expect(source).not.toContain('.slice(0, 28)');
  });

  it('parseDerivContractsForMultipliers identifica MULTUP/MULTDOWN, mercado fechado e sem Multiplier', () => {
    const withMult = parseDerivContractsForMultipliers('1HZ50V', {
      contracts_for: {
        available: [
          { contract_type: 'CALL', barrier_category: 'euro_atm' },
          { contract_type: 'MULTUP', multiplier_range: [20, 40, 100, 200] },
          { contract_type: 'MULTDOWN', multiplier_range: [40, 100, 400] },
        ],
      },
    });
    expect(withMult.status).toBe('MULTIPLIER_READY');
    expect(withMult.hasMultiplier).toBe(true);
    expect(withMult.supportedMultipliers).toEqual([20, 40, 100, 200, 400]);

    const noMult = parseDerivContractsForMultipliers('frxEXOTIC', {
      contracts_for: {
        available: [
          { contract_type: 'CALL' },
          { contract_type: 'PUT' },
          { contract_type: 'DIGITOVER' },
        ],
      },
    });
    expect(noMult.status).toBe('NO_MULTIPLIER');
    expect(noMult.hasMultiplier).toBe(false);
    expect(noMult.reason).toMatch(/Sem Multiplier/i);

    const closed = parseDerivContractsForMultipliers('OTC_SP500', {
      error: {
        code: 'MarketIsClosed',
        message: 'This market is presently closed.',
      },
    });
    expect(closed.status).toBe('MARKET_CLOSED');
    expect(closed.hasMultiplier).toBe(false);
    expect(closed.reason).toMatch(/Mercado fechado/i);
  });

  it('runRateLimitedQueue respeita limite máximo de concorrência e intervalo mínimo entre disparos', async () => {
    const items = Array.from({ length: 8 }, (_, idx) => idx);
    let inFlight = 0;
    let maxInFlight = 0;
    const startTimes: number[] = [];

    const out = await runRateLimitedQueue(
      items,
      async (item) => {
        startTimes.push(Date.now());
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise<void>((resolve) => setTimeout(resolve, 18));
        inFlight -= 1;
        return item * 2;
      },
      { concurrency: 2, minIntervalMs: 12 }
    );

    expect(out).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(maxInFlight).toBeLessThanOrEqual(2);
    // Verifica cadência mínima entre primeiro e último disparo (7 intervalos de >= ~12ms)
    const totalSpanMs = startTimes[startTimes.length - 1] - startTimes[0];
    expect(totalSpanMs).toBeGreaterThanOrEqual(55);
  });

  it('varre catálogo completo de 45 ativos (>28) classificando MULTUP/MULTDOWN, mercado fechado e sem Multiplier com fila controlada', async () => {
    clearContractsForMultiplierCache();
    const catalog = makeSyntheticCatalog(45);

    let contractsInFlight = 0;
    let maxContractsInFlight = 0;
    const probedSymbols: string[] = [];
    const candlesFetchedSymbols: string[] = [];

    const contractsForFetcher = async (symbol: string): Promise<ContractsForMultiplierProbe> => {
      contractsInFlight += 1;
      if (contractsInFlight > maxContractsInFlight) maxContractsInFlight = contractsInFlight;
      probedSymbols.push(symbol);
      await new Promise<void>((resolve) => setTimeout(resolve, 4));
      contractsInFlight -= 1;

      const idx = Number(symbol.replace('SYN_', ''));
      // Símbolos múltiplos de 3 (entre os abertos) não possuem Multiplier
      if (idx % 3 === 0) {
        return {
          symbol,
          status: 'NO_MULTIPLIER',
          hasMultiplier: false,
          supportedMultipliers: [],
          reason: 'Sem Multiplier',
        };
      }
      // Símbolo 7 retorna MarketIsClosed via contracts_for
      if (idx === 7) {
        return {
          symbol,
          status: 'MARKET_CLOSED',
          hasMultiplier: false,
          supportedMultipliers: [],
          reason: 'Mercado fechado',
        };
      }
      return {
        symbol,
        status: 'MULTIPLIER_READY',
        hasMultiplier: true,
        supportedMultipliers: [20, 50, 100],
        reason: null,
      };
    };

    const results = await scanDerivUniverseOos({
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      filterClass: 'ALL',
      timeframe: 'H1',
      activeSymbols: catalog,
      rateLimitOptions: { concurrency: 2, minIntervalMs: 2 },
      bypassContractsCache: true,
      contractsForFetcher,
      candlesFetcher: async (symbol, spec) => {
        candlesFetchedSymbols.push(symbol);
        return generateFallbackSeedCandles(spec, 180, { timeframe: 'H1' });
      },
    });

    // 1. TODOS os 45 ativos foram retornados (nenhum corte em 28!)
    expect(results.length).toBe(45);
    expect(results.length).toBeGreaterThan(28);

    // 2. Fila de contracts_for respeitou concorrência <= 2 e NÃO consultou mercados já fechados/suspensos
    expect(maxContractsInFlight).toBeLessThanOrEqual(2);
    expect(probedSymbols).not.toContain('SYN_005'); // fechado em active_symbols
    expect(probedSymbols).not.toContain('SYN_013'); // suspenso em active_symbols

    // 3. Classificação exata de cada categoria
    const readyRows = results.filter((r) => r.catalogStatus === 'MULTIPLIER_READY');
    const closedRows = results.filter((r) => r.catalogStatus === 'MARKET_CLOSED');
    const noMultRows = results.filter((r) => r.catalogStatus === 'NO_MULTIPLIER');

    expect(readyRows.length + closedRows.length + noMultRows.length).toBe(45);
    expect(readyRows.length).toBeGreaterThan(20);
    expect(closedRows.length).toBe(11); // 9 múltiplos de 5 + #13 suspenso + #7 via contracts_for
    expect(noMultRows.length).toBe(12); // múltiplos de 3 que estavam abertos (não múltiplos de 5 nem 13)

    // 4. Apenas ativos MULTIPLIER_READY baixaram velas OHLC
    expect(candlesFetchedSymbols.length).toBe(readyRows.length);
    for (const row of readyRows) {
      expect(row.hasMultiplierContracts).toBe(true);
      expect(row.discoveredMultipliers).toEqual([20, 50, 100]);
      // Hipóteses contam apenas os ativos Multiplier elegíveis, sem distorção de fechados/sem Multiplier
      expect(row.totalHypothesesTested).toBe(readyRows.length * 6);
    }

    // 5. Mensagens explícitas "Mercado fechado" e "Sem Multiplier"
    for (const row of closedRows) {
      expect(row.blockReason).toMatch(/Mercado fechado/i);
      expect(row.hasMultiplierContracts).toBe(false);
    }
    for (const row of noMultRows) {
      expect(row.blockReason).toMatch(/Sem Multiplier/i);
      expect(row.hasMultiplierContracts).toBe(false);
    }
  });
});
