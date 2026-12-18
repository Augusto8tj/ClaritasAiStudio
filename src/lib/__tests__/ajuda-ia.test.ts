import { describe, expect, it } from 'vitest';
import { redactSensitiveText } from '../privacyRedactor';
import { isNvidiaVisionModel, parseAjudaIaLlmOutput } from '../ajudaIaTypes';
import {
  buildCatalogPromptDigest,
  CLARITAS_HELP_CATALOG,
  findScreenCatalogItem,
} from '../claritasHelpCatalog';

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
  it('parses structured JSON wrapped in markdown fences and thinking tags', () => {
    const raw = `<think>Pensando no melhor passo</think>
\`\`\`json
{
  "resposta": "### Próximos passos\\nUse o **Backtesting Estatístico** antes de operar.",
  "passosGuiados": [
    {
      "alvoId": "backtest-run-btn",
      "rotaOuAba": "/backtesting",
      "titulo": "Executar Super Relatório",
      "descricao": "Clique aqui para rodar o motor estatístico com correção de Holm."
    }
  ]
}
\`\`\``;
    const parsed = parseAjudaIaLlmOutput(raw);
    expect(parsed.resposta).toContain('Backtesting Estatístico');
    expect(parsed.passosGuiados).toHaveLength(1);
    expect(parsed.passosGuiados[0].alvoId).toBe('backtest-run-btn');
    expect(parsed.passosGuiados[0].rotaOuAba).toBe('/backtesting');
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
  });
});

describe('claritasHelpCatalog', () => {
  it('resolves routes accurately and builds non-empty prompt digest', () => {
    expect(CLARITAS_HELP_CATALOG.length).toBeGreaterThanOrEqual(15);
    expect(findScreenCatalogItem('/backtesting').route).toBe('/backtesting');
    expect(findScreenCatalogItem('/forex-lab/').route).toBe('/forex-lab');
    const unknown = findScreenCatalogItem('/rota-desconhecida');
    expect(unknown.route).toBe('/rota-desconhecida');
    expect(unknown.title).toBe('Área do Aplicativo');

    const digest = buildCatalogPromptDigest();
    expect(digest).toContain('/backtesting');
    expect(digest).toContain('backtest-run-btn');
    expect(digest).toContain('sidebar-nav');
  });
});
