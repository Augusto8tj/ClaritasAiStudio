import { describe, expect, it } from 'vitest';
import { redactSensitiveText } from '../privacyRedactor';
import { isNvidiaVisionModel, parseAjudaIaLlmOutput } from '../ajudaIaTypes';
import {
  buildCatalogPromptDigest,
  CLARITAS_HELP_CATALOG,
  findScreenCatalogItem,
  findTipAnchorById,
  getScriptedToursForRoute,
} from '../claritasHelpCatalog';
import { sanitizeTextForSpeech } from '../geminiServerClient';
import { formatMarketPulseForPrompt, sanitizeBrokerSymbol } from '../derivMarketSnapshot';
import {
  CLARITAS_FREE_NEURAL_VOICES,
  DEFAULT_FREE_NEURAL_VOICE,
  formatEdgeProsodyRate,
  resolveFreeNeuralVoice,
  sanitizeSsmlText,
} from '../claritasFreeTts';

describe('privacyRedactor', () => {
  it('masks NVIDIA keys, Google keys, Bearer tokens, CPFs and Deriv accounts', () => {
    const sample =
      'Minha chave nvapi-AbCdEf1234567890xyz e AIzaSyD1234567890abcdefghij12345, conta VRTC9876543, CPF 123.456.789-01, Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef';
    const res = redactSensitiveText(sample);

    expect(res.redactedCount).toBeGreaterThanOrEqual(5);
    expect(res.sanitized).not.toContain('nvapi-AbCdEf1234567890xyz');
    expect(res.sanitized).not.toContain('AIzaSyD1234567890abcdefghij12345');
    expect(res.sanitized).not.toContain('VRTC9876543');
    expect(res.sanitized).not.toContain('123.456.789-01');
    expect(res.sanitized).toContain('[NVIDIA_KEY_OCULTADA]');
    expect(res.sanitized).toContain('[CPF_OCULTADO]');
    expect(res.sanitized).toContain('[CONTA_DERIV_OCULTADA]');
  });

  it('keeps normal trading and financial text untouched', () => {
    const clean = 'Quero testar Kelly Fracionado 0.25 com payout de 85% no Backtesting.';
    const res = redactSensitiveText(clean);
    expect(res.redactedCount).toBe(0);
    expect(res.sanitized).toBe(clean);
  });
});

describe('ajudaIaTypes parser & vision detection', () => {
  it('parses structured JSON wrapped in markdown fences and thinking tags including calibration tips', () => {
    const raw = `<think>Pensando no melhor passo</think>
\`\`\`json
{
  "resposta": "### Próximos passos\\nUse o **Backtesting Estatístico** antes de operar.",
  "passosGuiados": [
    {
      "alvoId": "backtest-run-btn",
      "rotaOuAba": "/backtesting",
      "titulo": "Executar Super Relatório",
      "descricao": "Clique aqui para rodar o motor estatístico com correção de Holm.",
      "dicaCalibracao": "Informe payout real e marque Excluir Rollover FX.",
      "acaoEsperada": "Clique em Executar Super Relatório"
    }
  ]
}
\`\`\``;
    const parsed = parseAjudaIaLlmOutput(raw);
    expect(parsed.resposta).toContain('Backtesting Estatístico');
    expect(parsed.passosGuiados).toHaveLength(1);
    expect(parsed.passosGuiados[0].alvoId).toBe('backtest-run-btn');
    expect(parsed.passosGuiados[0].rotaOuAba).toBe('/backtesting');
    expect(parsed.passosGuiados[0].dicaCalibracao).toContain('payout real');
    expect(parsed.passosGuiados[0].acaoEsperada).toContain('Executar Super Relatório');
  });

  it('sanitizes unsafe external or javascript: routes in passosGuiados', () => {
    const raw = JSON.stringify({
      resposta: 'Teste de segurança',
      passosGuiados: [
        {
          alvoId: 'dashboard-kpis',
          rotaOuAba: 'javascript:alert(1)',
          titulo: 'Passo',
          descricao: 'Descrição',
        },
        {
          alvoId: 'settings-tabs',
          rotaOuAba: '//evil.example/phish',
          titulo: 'Passo 2',
          descricao: 'Descrição 2',
        },
      ],
    });
    const parsed = parseAjudaIaLlmOutput(raw);
    expect(parsed.passosGuiados[0].rotaOuAba).toBe('/');
    expect(parsed.passosGuiados[1].rotaOuAba).toBe('/');
  });

  it('parses split adjacent JSON objects like {"resposta":...},{"passosGuiados":[...]}', () => {
    const raw =
      '{"resposta":"Passo a passo no **Backtesting**."},{"passosGuiados":[{"alvoId":"backtest-run-btn","rotaOuAba":"/backtesting","titulo":"Executar","descricao":"Rode o motor."}]}';
    const parsed = parseAjudaIaLlmOutput(raw);
    expect(parsed.resposta).toBe('Passo a passo no **Backtesting**.');
    expect(parsed.passosGuiados).toHaveLength(1);
    expect(parsed.passosGuiados[0].alvoId).toBe('backtest-run-btn');
  });

  it('repairs stray closing brace before passosGuiados and strips echoed prefix text', () => {
    const raw =
      'qual o seu nome?\n\ncomo está o mercado hoje?\n\n{"resposta":"Meu nome é Ajuda IA Contextual do Claritas.\\n\\nUse os laboratórios abaixo."},"passosGuiados":[{"alvoId":"dashboard-quant-suite","rotaOuAba":"/","titulo":"Acessar Suíte Quant","descricao":"Clique no atalho."}]}';
    const parsed = parseAjudaIaLlmOutput(raw);
    expect(parsed.resposta).toContain('Meu nome é Ajuda IA Contextual do Claritas.');
    expect(parsed.resposta).not.toContain('{"resposta"');
    expect(parsed.resposta).not.toContain('passosGuiados');
    expect(parsed.passosGuiados).toHaveLength(1);
    expect(parsed.passosGuiados[0].alvoId).toBe('dashboard-quant-suite');
  });

  it('falls back safely to plain text when model does not output JSON', () => {
    const raw = 'Use o Simulador de Banca Monte Carlo para comparar Kelly vs Martingale.';
    const parsed = parseAjudaIaLlmOutput(raw);
    expect(parsed.resposta).toBe(raw);
    expect(parsed.passosGuiados).toEqual([]);
  });

  it('detects NVIDIA vision vs text-only models accurately', () => {
    expect(isNvidiaVisionModel('nvidia/nemotron-3.5-lightning-30b-a3b')).toBe(false);
    expect(isNvidiaVisionModel('meta/llama-3.3-70b-instruct')).toBe(false);
    expect(isNvidiaVisionModel('meta/llama-3.2-90b-vision-instruct')).toBe(true);
    expect(isNvidiaVisionModel('nvidia/neva-22b')).toBe(true);
    expect(isNvidiaVisionModel('gemini-helium')).toBe(true);
  });
});

describe('claritasHelpCatalog, scripted tours & explanatory balloons', () => {
  it('resolves routes accurately and builds detailed prompt digest with active screen buttons', () => {
    expect(CLARITAS_HELP_CATALOG.length).toBeGreaterThanOrEqual(20);
    expect(findScreenCatalogItem('/backtesting').route).toBe('/backtesting');
    expect(findScreenCatalogItem('/forex-lab/').route).toBe('/forex-lab');
    const unknown = findScreenCatalogItem('/rota-desconhecida');
    expect(unknown.route).toBe('/rota-desconhecida');
    expect(unknown.title).toBe('Área do Aplicativo');

    const digest = buildCatalogPromptDigest('/apex-hft-lab');
    expect(digest).toContain('/backtesting');
    expect(digest).toContain('backtest-run-btn');
    expect(digest).toContain('sidebar-nav');
    expect(digest).toContain('DETALHAMENTO DOS BOTÕES E FUNÇÕES DA TELA ATUAL');
    expect(digest).toContain('apex-hft-master-report');
  });

  it('resolves explanatory balloon anchors and scripted tours for every page', () => {
    const tip = findTipAnchorById('apex-meta-auditor-panel', '/apex-hft-lab');
    expect(tip?.label).toContain('Meta-Auditor');
    expect(tip?.howToCalibrate).toBeTruthy();

    const globalTip = findTipAnchorById('sidebar-nav', '/apex-hft-lab');
    expect(globalTip?.label).toContain('Menu Lateral');

    const apexTours = getScriptedToursForRoute('/apex-hft-lab');
    expect(apexTours.screenTours.length).toBeGreaterThanOrEqual(2);
    expect(apexTours.globalJourneys.length).toBeGreaterThanOrEqual(2);

    // Auto-synthesizes a guided tour for pages that define tips without custom tours
    const settingsTours = getScriptedToursForRoute('/settings');
    expect(settingsTours.screenTours.length).toBe(1);
    expect(settingsTours.screenTours[0].steps[0].alvoId).toBe('settings-tabs');
  });
});

describe('Claritas voice sanitizer & live broker market pulse', () => {
  it('converts markdown and trading acronyms into natural spoken Portuguese', () => {
    const spoken = sanitizeTextForSpeech(
      '### Calibração **Apex**\n- Verifique `VR(4)` e **P&L** no estudo OOS com HWM 50% na BMV.'
    );
    expect(spoken).not.toContain('###');
    expect(spoken).not.toContain('**');
    expect(spoken).toContain('VR 4');
    expect(spoken).toContain('lucro e prejuízo');
    expect(spoken).toContain('fora da amostra');
    expect(spoken).toContain('trava de lucro máximo');
    expect(spoken).toContain('Bolsa Mexicana B M V');
  });

  it('validates broker symbols and formats live market pulse cleanly for AI prompts', () => {
    expect(sanitizeBrokerSymbol('frxEURUSD')).toBe('frxEURUSD');
    expect(sanitizeBrokerSymbol('invalid;drop table')).toBeUndefined();

    const formatted = formatMarketPulseForPrompt({
      ok: true,
      fetchedAtIso: '2026-12-23T10:00:00.000Z',
      source: 'DERIV_PUBLIC_WS',
      cached: false,
      openMarketsSummary: {
        totalActiveSymbols: 80,
        openForex: 20,
        openCommodities: 4,
        openCrypto: 10,
        openSynthetics: 46,
      },
      nyRolloverWarning: {
        active: false,
        message: 'Fora do rollover.',
      },
      assets: [
        {
          symbol: 'frxEURUSD',
          label: 'EUR/USD',
          category: 'FOREX',
          isOpen: true,
          spot: 1.0842,
          change15mPct: 0.09,
          change60mPct: 0.24,
          volatility1mBps: 2.8,
          atr14Bps: 3.4,
          vr4: 1.24,
          regime: 'PERSISTENTE',
          recommendedLab: 'Apex HFT (15m+) / Multipliers',
          candlesCount: 60,
        },
      ],
    });
    expect(formatted).toContain('TELEMETRIA AO VIVO DA CORRETORA DERIV');
    expect(formatted).toContain('frxEURUSD');
    expect(formatted).toContain('PERSISTENTE');
    expect(formatted).toContain('1.0842');
  });

  it('resolves free PT-BR neural voices, maps legacy voice IDs, and formats prosody safely', () => {
    expect(CLARITAS_FREE_NEURAL_VOICES.length).toBe(3);
    expect(resolveFreeNeuralVoice()).toBe(DEFAULT_FREE_NEURAL_VOICE);
    expect(resolveFreeNeuralVoice('pt-BR-FranciscaNeural')).toBe('pt-BR-FranciscaNeural');
    expect(resolveFreeNeuralVoice('pt-BR-AntonioNeural')).toBe('pt-BR-AntonioNeural');
    expect(resolveFreeNeuralVoice('Kore')).toBe('pt-BR-ThalitaMultilingualNeural');
    expect(resolveFreeNeuralVoice('Zephyr')).toBe('pt-BR-FranciscaNeural');
    expect(resolveFreeNeuralVoice('Charon')).toBe('pt-BR-AntonioNeural');
    expect(resolveFreeNeuralVoice('invalid-voice')).toBe(DEFAULT_FREE_NEURAL_VOICE);

    expect(formatEdgeProsodyRate(1.0)).toBe('+0%');
    expect(formatEdgeProsodyRate(1.15)).toBe('+15%');
    expect(formatEdgeProsodyRate(1.3)).toBe('+30%');
    expect(formatEdgeProsodyRate(0.85)).toBe('-15%');
    expect(formatEdgeProsodyRate(5.0)).toBe('+50%');

    expect(sanitizeSsmlText('Lucro & <risco> > 0')).toBe('Lucro e risco 0');
  });
});


