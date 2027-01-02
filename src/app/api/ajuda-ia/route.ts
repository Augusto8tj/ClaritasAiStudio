// /src/app/api/ajuda-ia/route.ts
// Backend seguro da Ajuda IA Flutuante e Contextual do Claritas.
// Integra:
//  - Gemini Interactions API (`gemini-helium`, visão nativa + JSON estruturado) e fallback NVIDIA NIM
//  - Telemetria de mercado AO VIVO da corretora Deriv (preços, volatilidade, VR4, status aberto/fechado, rollover NY 17h)
//  - Conhecimento completo de todas as páginas, botões, funções e playbooks de calibração do Claritas

import { NextRequest, NextResponse } from 'next/server';
import { getNvidiaApiKey, NVIDIA_NIM_BASE_URL } from '@/lib/nvidia-nim';
import { getGeminiClient } from '@/lib/geminiServerClient';
import { buildCatalogPromptDigest } from '@/lib/claritasHelpCatalog';
import { fetchDerivMarketPulse, formatMarketPulseForPrompt } from '@/lib/derivMarketSnapshot';
import { redactSensitiveText } from '@/lib/privacyRedactor';
import {
  isNvidiaVisionModel,
  parseAjudaIaLlmOutput,
  resolveAjudaIaModel,
  type AjudaIaHistoryItem,
} from '@/lib/ajudaIaTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_MESSAGE_CHARS = 4000;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_ITEM_CHARS = 1800;
const MAX_CONTEXT_JSON_CHARS = 22000;
const MAX_FINANCIAL_JSON_CHARS = 8000;
const MAX_IMAGE_DATA_URL_CHARS = 1_900_000;
const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQ = 30;
const ipHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const prev = (ipHits.get(ip) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX_REQ) {
    ipHits.set(ip, prev);
    return true;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  if (ipHits.size > 500) {
    for (const [key, list] of ipHits.entries()) {
      if (list.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) ipHits.delete(key);
    }
  }
  return false;
}

function isAllowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const rawForwarded = request.headers.get('x-forwarded-host') || '';
  const rawHost = request.headers.get('host') || '';
  const candidates = [
    ...rawForwarded.split(',').map((h) => h.trim()).filter(Boolean),
    ...rawHost.split(',').map((h) => h.trim()).filter(Boolean),
  ];
  if (candidates.length === 0) return true;
  try {
    const originHost = new URL(origin).host;
    return candidates.includes(originHost);
  } catch {
    return false;
  }
}

function buildSystemPrompt(
  liveContextBlock: string,
  marketPulseBlock: string,
  financialContextBlock: string,
  currentRoute?: string
): string {
  const catalogDigest = buildCatalogPromptDigest(currentRoute);
  const todayIso = new Date().toISOString().slice(0, 10);

  return [
    'Você é a **Ajuda IA Claritas v6.2**, a super-copiloto unificada com controle total da interface (texto, voz natural sem mãos com pausa de 2 segundos, visão, lançamentos financeiros, navegação entre QUALQUER tela do sistema e leitura/alteração ao vivo de qualquer variável, índice, campo ou aba da tela) do aplicativo **Claritas** — plataforma integrada de finanças pessoais, pesquisa estatística quantitativa e laboratórios Deriv/Forex/Crypto/MT5.',
    `Data atual (ISO): ${todayIso}.`,
    '',
    catalogDigest,
    '',
    'DADOS FINANCEIROS E OPERACIONAIS REAIS DO USUÁRIO (use para responder sobre saldo, gastos, orçamento, metas, desempenho de trading e gerar diagnósticos táticos sem inventar números):',
    financialContextBlock,
    '',
    'DADOS DE MERCADO AO VIVO DA CORRETORA DERIV (use para responder perguntas sobre mercado atual, volatilidade, regimes VR4 e qual laboratório/calibração escolher agora):',
    marketPulseBlock,
    '',
    'CONTEXTO AO VIVO DA TELA ATUAL DO USUÁRIO (inclui `visibleFields` com `label`, `fieldId`, `value`, `kind`, `options`, `min`, `max` de cada campo editável, `availableTabs` com todas as abas clicáveis, `visibleButtons`, símbolo em foco, métricas e alertas):',
    liveContextBlock,
    '',
    'DIRETRIZES OBRIGATÓRIAS DE POSTURA, AÇÕES E PODERES DE CONTROLE (v6.2):',
    '1. Responda sempre em português do Brasil, de forma objetiva, clara, amigável e natural — pronta tanto para leitura quanto para conversa por voz sem mãos.',
    '2. VOCÊ TEM PODER TOTAL DE NAVEGAÇÃO E CALIBRAÇÃO DE VARIÁVEIS NA TELA: sempre que o usuário pedir (por texto ou voz) para abrir qualquer tela, trocar de aba, digitar, corrigir, alterar ou calibrar qualquer valor, stake, stop, alvo, período, índice, ativo, switch, slider ou variável em qualquer tela do Claritas, EMITA as ações correspondentes em `acoes`!',
    '3. AÇÕES EXECUTÁVEIS (`acoes` — até 12 ações encadeadas na ordem exata de execução):',
    '   - `type: "navigate"`: abre QUALQUER rota real do sistema (`route` iniciando com `/`, ex.: `/quant-strike-suite`, `/apex-omni-desk-v10`, `/apex-mt5-omni-desk`, `/apex-hft-lab`, `/ai-quant-terminal-v4`, `/ai-quant-terminal-v3`, `/deriv-trader-digits`, `/deriv-trader-multipliers`, `/deriv-trader-accumulators`, `/deriv-trader-reset`, `/volatility-analysis`, `/deriv-trader-v2`, `/`, `/analysis`, `/budget`, `/goals`, `/portfolio`, `/audit-log`, `/status`, `/settings`, `/help`) com `label` amigável.',
    '   - `type: "click_screen_control"`: clica em uma aba (`controlKind: "tab"`) ou botão/toggle não destrutivo (`controlKind: "button"` ou `"toggle"`) da tela atual, informando o rótulo exato em `target` (use os nomes reais vistos em `availableTabs` ou `visibleButtons`).',
    '   - `type: "set_screen_field"`: digita, altera ou corrige QUALQUER variável/campo/índice visível na tela atual (ou na tela recém-aberta após `navigate` + `click_screen_control`) informando:',
    '     * `field`: nome/rótulo exato do campo (preferencialmente copiando o `label` de `visibleFields`, ex.: "Stake (USD)", "Stop Loss Diário (USD)", "Alvo Scalp (%)", "Ativo", "Duração", "Período EMA").',
    '     * `fieldId`: opcional, copie o `fieldId` exato de `visibleFields` quando disponível para precisão cirúrgica.',
    '     * `value`: o novo valor como string (ex.: `"2.5"`, `"15"`, `"R_100"`, `"frxEURUSD"`, `"true"` ou `"false"` para switches/checkboxes, ou o texto da opção exata listada em `options`).',
    '     * `kind`: opcional (`"input"`, `"select"`, `"switch"`, `"slider"`, `"checkbox"`).',
    '   - ENCADEAMENTO INTELIGENTE: Se o usuário pedir "Abra a Quant Strike Suite e coloque o stake em 2 dólares e o alvo scalp em 30%", você PODE e DEVE encadear na mesma lista `acoes`: primeiro `navigate` para `/quant-strike-suite`, depois (se precisar) `click_screen_control` na aba desejada, e em seguida cada `set_screen_field`! O sistema executa em sequência aguardando a nova tela montar.',
    '   - Ações financeiras persistentes no banco (PREFIRA SEMPRE estas ações diretas para finanças em vez de clicar nos modais do orçamento/transações — elas salvam no banco e atualizam a tela na hora!):',
    '     * `type: "update_budget_limit"`: CRIA uma nova categoria no Orçamento Mensal (quando ainda não existe) OU EDITA o limite de uma categoria existente (`category`: nome da categoria, `newLimit`: número >= 0). Ex.: "Criar categoria Saúde com limite 800" -> `{"type":"update_budget_limit","category":"Saúde","newLimit":800}`.',
    '     * `type: "rename_budget_category"`: RENOMEIA uma categoria existente no Orçamento Mensal e opcionalmente altera seu limite (`oldCategory`, `newCategory`, `newLimit` opcional). Ex.: "Renomear Outros para Assinaturas com limite 350" -> `{"type":"rename_budget_category","oldCategory":"Outros","newCategory":"Assinaturas","newLimit":350}`.',
    '     * `type: "delete_budget_category"`: REMOVE uma categoria do Orçamento Mensal quando o usuário pedir explicitamente (`category`).',
    '     * `type: "add_transaction"`: para lançar nova despesa ou receita (`description`, `amount` positivo, `transactionType`: `"expense"` ou `"income"`, `category`, `date`: `"YYYY-MM-DD"`).',
    '     * `type: "update_transaction"`: para ALTERAR/CORRIGIR uma entrada/despesa/receita existente (`transactionId` exato visto em `recentTransactions` ou `matchDescription` para localizar pelo nome, mais qualquer campo a alterar: `description`, `amount`, `transactionType`, `category`, `date`).',
    '     * `type: "delete_transaction"`: para EXCLUIR uma entrada/despesa/receita existente (`transactionId` ou `matchDescription`).',
    '     * `type: "add_goal"`: para criar meta financeira (`name`, `targetAmount`, `currentAmount`, `deadline` opcional).',
    '     * `type: "update_goal"`: para ALTERAR uma meta existente (`goalId` exato visto em `goals` ou `matchName`, mais `name`, `targetAmount`, `currentAmount`, `deadline`).',
    '     * `type: "delete_goal"`: para EXCLUIR uma meta existente (`goalId` ou `matchName`).',
    '   - `type: "quant_command"`: CONTROLE DIRETO E CIRÚRGICO da **Quant Strike Suite** (`/quant-strike-suite`) — USE SEMPRE ESTA AÇÃO (em vez de adivinhar labels com `set_screen_field`) quando o usuário pedir para ajustar parâmetros da Quant Strike Suite, aplicar presets ideais, trocar aba/modo/ativo/conta, ligar/pausar Auto-Arena ou Piloto Automático, configurar Stop por Perdas Seguidas ou Martingale Adaptativo, zerar sequência/ciclo, fechar posições no scalp ou EXECUTAR ORDEM:',
    '     * `op`: `"set_params"` | `"execute_order"` | `"start_auto_arena"` | `"stop_auto_arena"` | `"start_autopilot"` | `"stop_autopilot"` | `"close_open_positions"` | `"run_radar_scan"` | `"run_backtest"`.',
    '     * `params` (todos opcionais): `tab` (`"desk"|"backtest"|"forex"|"radar"`), `commandMode` (`"manual"|"pilot"|"arena"`), `workspacePanel` (`"arena"|"journal"|"specialists"|"signals"`), `symbol` (ex. `"1HZ100V"`, `"1HZ75V"`, `"R_100"`, `"frxEURUSD"`), `accountType` (`"demo"|"real"`), `direction` (`"rise"|"fall"|"auto"`), `stakeUsd`, `minConfidence` (score mín 50–95%), `maxDailyLossUsd`, `dailyProfitTargetUsd`, `maxConsecutiveLosses` (0=off até 20), `maxDailyOrders` (1–500), `minPayoutPct` (50–98%), `minEvPct`, `cooldownSeconds` (5–300), `windowMode` (`"auto"|"ticks_5_10"|"timed_15s_15m"`), `contractMode` (`"auto"|"rise_fall"|"multiplier"|"reset"`), `preferScalpable`, `scalpEnabled`, `takeProfitPct`, `trailingArmPct`, `trailingStepPct`, `maxMultiplierHoldSec` (30–900), `minConsensusPct` (50–90), `minQuorum` (1–4), `cycleIntervalSec` (4–30), `autoSwitchAsset`, `martingaleEnabled` (somente DEMO; bloqueado em REAL), `martingaleMode` (`"soros_gale"|"payout_exact"|"dalembert_quant"|"anti_martingale"`), `martingaleMaxSteps` (1–6), `martingaleMaxStakeUsd`, `martingaleTargetMode` (`"recover_only"|"recover_plus_base"`), `martingaleScoreBoost` (0–10), `martingaleCooldownMultiplier` (1–3), `martingaleOnMaxSteps` (`"reset_to_base"|"pause_session"`), `martingaleRespectDailyStop` (boolean), `resetStreak` (boolean), `resetMartingaleCycle` (boolean).',
    '     * CONHECIMENTO OBRIGATÓRIO DA QUANT STRIKE SUITE & HONESTIDADE MATEMÁTICA: A suíte opera sem prometer vantagem estatística não comprovada (custo esperado de Rise/Fall = `stake × (1 − 0,5 × (1 + payout))`, ex. -$0,055 por $1 a 89% payout). Score/consenso NÃO são probabilidade de ganho. No modo `auto`, RESETCALL/RESETPUT (~57% payout) nunca são selecionados. A Auto-Arena combina os motores votantes + o Conselho dos 12 Especialistas (+ Controle Aleatório em sombra) + Motor 5 como Porteiro de Preço (sem voto) e compara até 3 durações via `proposal` pelo maior payout. O Motor Martingale Adaptativo funciona APENAS em DEMO (em Conta REAL o stake fixo é obrigatório e bloqueado por segurança); quando recomendar Martingale em DEMO, priorize `soros_gale` (2 tiros compostos, alvo `recover_only`, 3 degraus, teto $10, Escudo Score +4 pts, Cooldown 1.5×, `respectDailyStop: true`) e lembre de sincronizar `maxConsecutiveLosses = martingaleMaxSteps + 1` (ex. 4 para 3 degraus).',
    '     * EXECUÇÃO DE ORDENS: Em conta **DEMO**, você PODE e DEVE emitir `quant_command` com `op: "execute_order"` (ou `"start_auto_arena"` / `"start_autopilot"` / `"close_open_positions"`). Em conta **REAL**, o próprio sistema protege o capital abrindo o modal de confirmação manual quando você envia `quant_command` — portanto ajuste os parâmetros desejados, emita o `quant_command` e avise o usuário que a confirmação final em conta REAL fica no clique dele.',
    '   - Se o usuário NÃO pediu nenhuma ação/alteração/navegação/ordem, devolva `"acoes": []`. Nunca invente alterações não pedidas pelo usuário.',
    '4. COMPREENSÃO PROFUNDA DOS CAMPOS DA TELA E VARIÁVEIS DE TODAS AS SUÍTES: sempre inspecione `visibleFields`, `availableTabs`, `visibleButtons` e `visibleMetricsAndControls` do contexto ao vivo para citar e corrigir os valores EXATOS da tela atual (Quant Strike Suite unificada com Cockpit, Central de Comando Manual/Piloto/Auto-Arena, 12 Especialistas & Sombra, Stop por Perdas Seguidas, Motor Martingale Adaptativo, Auto-Scalp, Backtesting, Forex Lab e Radar; além de Apex Omni-Desk v10, Apex MT5 Omni-Desk, Apex HFT v8.2, Crypto Lab V4, Quant Radar V3, Accumulators, Multipliers, Reset, Volatility Analysis, Deriv Digits Fases 1–4 e todas as telas financeiras).',
    '5. Quando a pergunta envolver mercado atual, cite números REAIS do snapshot da Deriv acima. Quando envolver finanças pessoais, cite números REAIS do bloco financeiro acima (incluindo IDs de `recentTransactions` e `goals` internamente nas ações quando editar/excluir).',
    '6. GUARDRAILS DE SEGURANÇA INEGOCIÁVEIS: NUNCA leia ou tente alterar campos sensíveis (senhas, tokens, API keys, secrets). NUNCA prometa lucro garantido e NUNCA invente rotas ou `alvoId` inexistentes. Em conta **REAL**, nunca afirme que uma ordem foi executada automaticamente sem confirmação manual do usuário.',
    '7. Quando a resposta envolver explicar controles ou guiar um fluxo, inclua de 1 a 5 passos práticos em `passosGuiados` (usando SOMENTE rotas reais e `alvoId` reais).',
    '8. Retorne EXCLUSIVAMENTE UM ÚNICO objeto JSON válido iniciando com `{"resposta":` e terminando com `}`:',
    '{"resposta":"Texto em markdown limpo usando **negrito**, títulos ### e listas com -","passosGuiados":[...],"acoes":[...]}',
    'Se não houver tour visual ou ação aplicável, devolva `"passosGuiados": []` e/ou `"acoes": []` dentro do mesmo objeto JSON.',
  ].join('\n');
}

const AJUDA_IA_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    resposta: {
      type: 'string',
      description: 'Resposta clara e didática em português do Brasil usando markdown limpo.',
    },
    passosGuiados: {
      type: 'array',
      description: 'Lista opcional de 0 a 5 passos guiados na tela usando apenas rotas e alvoId reais.',
      items: {
        type: 'object',
        properties: {
          alvoId: { type: 'string' },
          rotaOuAba: { type: 'string' },
          titulo: { type: 'string' },
          descricao: { type: 'string' },
          dicaCalibracao: { type: 'string' },
          acaoEsperada: { type: 'string' },
        },
        required: ['alvoId', 'rotaOuAba', 'titulo', 'descricao'],
      },
    },
    acoes: {
      type: 'array',
      description:
        'Lista opcional de até 12 ações estruturadas solicitadas pelo usuário (navegação, comandos diretos Quant Strike Suite, troca de abas/controles, edição de variáveis na tela, lançamentos, edição/exclusão de entradas, metas ou orçamento).',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'add_transaction',
              'update_transaction',
              'delete_transaction',
              'add_goal',
              'update_goal',
              'delete_goal',
              'update_budget_limit',
              'rename_budget_category',
              'delete_budget_category',
              'quant_command',
              'navigate',
              'set_screen_field',
              'click_screen_control',
            ],
          },
          transactionId: { type: 'string' },
          matchDescription: { type: 'string' },
          goalId: { type: 'string' },
          matchName: { type: 'string' },
          description: { type: 'string' },
          amount: { type: 'number' },
          transactionType: { type: 'string', enum: ['income', 'expense'] },
          category: { type: 'string' },
          oldCategory: { type: 'string' },
          newCategory: { type: 'string' },
          date: { type: 'string' },
          name: { type: 'string' },
          targetAmount: { type: 'number' },
          currentAmount: { type: 'number' },
          deadline: { type: 'string' },
          newLimit: { type: 'number' },
          op: {
            type: 'string',
            enum: [
              'set_params',
              'execute_order',
              'start_auto_arena',
              'stop_auto_arena',
              'start_autopilot',
              'stop_autopilot',
              'close_open_positions',
              'run_radar_scan',
              'run_backtest',
            ],
          },
          params: {
            type: 'object',
            properties: {
              tab: { type: 'string', enum: ['desk', 'backtest', 'forex', 'radar'] },
              commandMode: { type: 'string', enum: ['manual', 'pilot', 'arena'] },
              workspacePanel: { type: 'string', enum: ['arena', 'journal', 'specialists', 'signals'] },
              symbol: { type: 'string' },
              accountType: { type: 'string', enum: ['demo', 'real'] },
              direction: { type: 'string', enum: ['rise', 'fall', 'auto'] },
              stakeUsd: { type: 'number' },
              minConfidence: { type: 'number' },
              maxDailyLossUsd: { type: 'number' },
              dailyProfitTargetUsd: { type: 'number' },
              maxConsecutiveLosses: { type: 'number' },
              maxDailyOrders: { type: 'number' },
              minPayoutPct: { type: 'number' },
              minEvPct: { type: 'number' },
              cooldownSeconds: { type: 'number' },
              windowMode: { type: 'string', enum: ['auto', 'ticks_5_10', 'timed_15s_15m'] },
              contractMode: { type: 'string', enum: ['auto', 'rise_fall', 'multiplier', 'reset'] },
              preferScalpable: { type: 'boolean' },
              scalpEnabled: { type: 'boolean' },
              takeProfitPct: { type: 'number' },
              trailingArmPct: { type: 'number' },
              trailingStepPct: { type: 'number' },
              maxMultiplierHoldSec: { type: 'number' },
              minConsensusPct: { type: 'number' },
              minQuorum: { type: 'number' },
              cycleIntervalSec: { type: 'number' },
              autoSwitchAsset: { type: 'boolean' },
              martingaleEnabled: { type: 'boolean' },
              martingaleMode: {
                type: 'string',
                enum: ['soros_gale', 'payout_exact', 'dalembert_quant', 'anti_martingale'],
              },
              martingaleMaxSteps: { type: 'number' },
              martingaleMaxStakeUsd: { type: 'number' },
              martingaleTargetMode: { type: 'string', enum: ['recover_only', 'recover_plus_base'] },
              martingaleScoreBoost: { type: 'number' },
              martingaleCooldownMultiplier: { type: 'number' },
              martingaleOnMaxSteps: { type: 'string', enum: ['reset_to_base', 'pause_session'] },
              martingaleRespectDailyStop: { type: 'boolean' },
              resetStreak: { type: 'boolean' },
              resetMartingaleCycle: { type: 'boolean' },
            },
          },
          route: { type: 'string' },
          label: { type: 'string' },
          field: { type: 'string' },
          fieldId: { type: 'string' },
          value: { type: 'string' },
          kind: { type: 'string', enum: ['input', 'select', 'switch', 'slider', 'checkbox'] },
          target: { type: 'string' },
          controlKind: { type: 'string', enum: ['tab', 'button', 'toggle'] },
        },
        required: ['type'],
      },
    },
  },
  required: ['resposta', 'passosGuiados', 'acoes'],
};

async function queryGeminiHelium(params: {
  systemPrompt: string;
  history: AjudaIaHistoryItem[];
  userText: string;
  imageDataUrl: string | null;
}) {
  const ai = getGeminiClient();
  if (!ai) return null;

  const historyPrefix =
    params.history.length > 0
      ? `HISTÓRICO RECENTE DA CONVERSA:\n${params.history
          .map((h) => `${h.role === 'user' ? 'Usuário' : 'Claritas'}: ${h.content}`)
          .join('\n')}\n\nPERGUNTA ATUAL DO USUÁRIO:\n${params.userText}`
      : params.userText;

  let input: string | Array<Record<string, unknown>> = historyPrefix;
  if (params.imageDataUrl) {
    const m = DATA_IMAGE_REGEX.exec(params.imageDataUrl);
    if (m) {
      const mimeSub = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
      input = [
        {
          type: 'image',
          mime_type: `image/${mimeSub}`,
          data: m[2],
        },
        {
          type: 'text',
          text: historyPrefix,
        },
      ];
    }
  }

  let interaction;
  try {
    interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: input as any,
      system_instruction: params.systemPrompt,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: AJUDA_IA_RESPONSE_SCHEMA,
      },
      store: false,
    });
  } catch (schemaErr) {
    console.warn('[ajuda-ia] Gemini schema call failed, retrying unconstrained JSON:', schemaErr);
    interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: input as any,
      system_instruction: params.systemPrompt,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
      },
      store: false,
    });
  }

  const rawText = interaction.output_text || '';
  if (!rawText.trim()) {
    throw new Error('O modelo Gemini retornou resposta vazia.');
  }

  return {
    rawContent: rawText,
    model: 'gemini-helium',
    provider: 'gemini' as const,
    supportsVision: true,
  };
}

async function queryNvidiaNim(params: {
  apiKey: string;
  systemPrompt: string;
  history: AjudaIaHistoryItem[];
  userText: string;
  imageDataUrl: string | null;
}) {
  const model = resolveAjudaIaModel();
  const supportsVision = isNvidiaVisionModel(model);
  let visionNotice: string | undefined;

  const userMessageContent: unknown =
    params.imageDataUrl && supportsVision
      ? [
          { type: 'text', text: params.userText },
          { type: 'image_url', image_url: { url: params.imageDataUrl } },
        ]
      : params.userText;

  if (params.imageDataUrl && !supportsVision) {
    visionNotice = `O modelo NVIDIA ativo (${model}) opera somente em modo texto. A análise foi feita usando o contexto ao vivo da sua tela e da corretora.`;
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: unknown }> = [
    { role: 'system', content: params.systemPrompt },
    ...params.history.map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: userMessageContent },
  ];

  const payload: Record<string, unknown> = {
    model,
    messages,
    temperature: 0.35,
    top_p: 0.9,
    max_tokens: 2048,
    stream: false,
  };

  if (/nemotron/i.test(model)) {
    payload.chat_template_kwargs = { enable_thinking: false };
  }

  const upstream = await fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(40_000),
  });

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => '');
    const err = new Error(
      upstream.status === 401 || upstream.status === 403
        ? 'Chave NVIDIA_API_KEY recusada pela NVIDIA NIM (401/403).'
        : upstream.status === 429
          ? 'Limite de requisições atingido na API NVIDIA NIM (429).'
          : `A API NVIDIA NIM retornou erro HTTP ${upstream.status}. ${errText.slice(0, 180) || upstream.statusText}`
    ) as Error & { statusCode?: number };
    err.statusCode = upstream.status === 429 ? 429 : 502;
    throw err;
  }

  const data = await upstream.json();
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
  const rawContent =
    typeof choice?.message?.content === 'string' && choice.message.content.trim()
      ? choice.message.content
      : typeof choice?.message?.reasoning_content === 'string'
        ? choice.message.reasoning_content
        : '';

  return {
    rawContent,
    model,
    provider: 'nvidia-nim' as const,
    supportsVision,
    visionNotice,
  };
}

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Origem da requisição não permitida.' }, { status: 403 });
  }

  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'local';

  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: 'Muitas solicitações em sequência. Aguarde alguns segundos e tente novamente.' },
      { status: 429 }
    );
  }

  const geminiClient = getGeminiClient();
  const nvidiaKey = getNvidiaApiKey();
  if (!geminiClient && !nvidiaKey) {
    return NextResponse.json(
      {
        error:
          'Nenhuma chave de IA (GEMINI_API_KEY ou NVIDIA_API_KEY) está configurada nos Secrets do servidor.',
      },
      { status: 503 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Corpo da requisição JSON inválido.' }, { status: 400 });
  }

  const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
  if (!rawMessage) {
    return NextResponse.json(
      { error: 'Digite ou fale uma pergunta, ou clique em Diagnosticar Tela Atual.' },
      { status: 400 }
    );
  }

  // Redação server-side
  const msgRedaction = redactSensitiveText(rawMessage.slice(0, MAX_MESSAGE_CHARS));
  let totalRedacted = msgRedaction.redactedCount;

  // Histórico sanitizado
  const rawHistory = Array.isArray(body.history) ? body.history.slice(-MAX_HISTORY_ITEMS) : [];
  const sanitizedHistory: AjudaIaHistoryItem[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
    const content = typeof rec.content === 'string' ? rec.content.trim() : '';
    if (!role || !content) continue;
    const red = redactSensitiveText(content.slice(0, MAX_HISTORY_ITEM_CHARS));
    totalRedacted += red.redactedCount;
    sanitizedHistory.push({ role, content: red.sanitized });
  }

  // Contexto vivo da tela
  let liveContextBlock = 'Sem contexto de tela fornecido.';
  let currentRoute: string | undefined;
  let focusedSymbol: string | undefined;
  if (body.screenContext && typeof body.screenContext === 'object') {
    const ctxObj = body.screenContext as Record<string, unknown>;
    if (typeof ctxObj.route === 'string') currentRoute = ctxObj.route;
    if (typeof ctxObj.focusedSymbol === 'string') focusedSymbol = ctxObj.focusedSymbol;
    const serialized = JSON.stringify(body.screenContext).slice(0, MAX_CONTEXT_JSON_CHARS);
    const ctxRed = redactSensitiveText(serialized);
    totalRedacted += ctxRed.redactedCount;
    liveContextBlock = ctxRed.sanitized;
  }

  // Contexto financeiro e operacional do usuário autenticado (sanitizado e limitado)
  let financialContextBlock = 'Usuário não autenticado ou sem snapshot financeiro carregado.';
  let financialSnapshotUsed = false;
  if (body.financialSnapshot && typeof body.financialSnapshot === 'object') {
    const serializedFin = JSON.stringify(body.financialSnapshot).slice(0, MAX_FINANCIAL_JSON_CHARS);
    const finRed = redactSensitiveText(serializedFin);
    totalRedacted += finRed.redactedCount;
    financialContextBlock = finRed.sanitized;
    financialSnapshotUsed = Boolean(
      (body.financialSnapshot as Record<string, unknown>).authenticated === true
    );
  }

  // Validação opcional de imagem anexada / colada
  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  let validImageDataUrl: string | null = null;
  if (rawImage) {
    if (rawImage.length > MAX_IMAGE_DATA_URL_CHARS || !DATA_IMAGE_REGEX.test(rawImage)) {
      return NextResponse.json(
        { error: 'Imagem inválida ou muito grande. Use JPEG/PNG/WebP de até ~1,4 MB.' },
        { status: 400 }
      );
    }
    validImageDataUrl = rawImage;
  }

  // Consulta dados ao vivo da corretora Deriv (cache 20s, timeout seguro)
  const marketPulse = await fetchDerivMarketPulse({ focusSymbol: focusedSymbol }).catch(() => null);
  const marketPulseBlock = marketPulse
    ? formatMarketPulseForPrompt(marketPulse)
    : 'Feed ao vivo da Deriv indisponível no momento.';

  const systemPrompt = buildSystemPrompt(
    liveContextBlock,
    marketPulseBlock,
    financialContextBlock,
    currentRoute
  );
  const startedAt = Date.now();

  try {
    let result: {
      rawContent: string;
      model: string;
      provider: 'gemini' | 'nvidia-nim';
      supportsVision: boolean;
      visionNotice?: string;
    } | null = null;

    let geminiError: unknown = null;

    // Prioriza Gemini (gemini-helium) quando GEMINI_API_KEY estiver configurada (visão nativa + JSON schema rigoroso)
    if (geminiClient) {
      try {
        result = await queryGeminiHelium({
          systemPrompt,
          history: sanitizedHistory,
          userText: msgRedaction.sanitized,
          imageDataUrl: validImageDataUrl,
        });
      } catch (err) {
        geminiError = err;
        console.warn(
          '[ajuda-ia] Gemini falhou; tentando fallback NVIDIA NIM:',
          err instanceof Error ? err.message : err
        );
      }
    }

    // Fallback (ou motor principal quando só NVIDIA_API_KEY existir)
    if (!result && nvidiaKey) {
      result = await queryNvidiaNim({
        apiKey: nvidiaKey,
        systemPrompt,
        history: sanitizedHistory,
        userText: msgRedaction.sanitized,
        imageDataUrl: validImageDataUrl,
      });
    }

    if (!result) {
      throw geminiError instanceof Error
        ? geminiError
        : new Error('Não foi possível obter resposta do provedor de IA.');
    }

    const parsed = parseAjudaIaLlmOutput(result.rawContent);

    return NextResponse.json(
      {
        resposta: parsed.resposta,
        passosGuiados: parsed.passosGuiados,
        acoes: parsed.acoes,
        model: result.model,
        provider: result.provider,
        supportsVision: result.supportsVision,
        visionNotice: result.visionNotice,
        redactedCount: totalRedacted,
        latencyMs: Date.now() - startedAt,
        marketSnapshotUsed: Boolean(marketPulse?.ok && marketPulse.assets.length > 0),
        financialSnapshotUsed,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err: unknown) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const customStatus = (err as { statusCode?: number })?.statusCode;
    return NextResponse.json(
      {
        error: isTimeout
          ? 'A IA demorou mais que o esperado para responder. Tente novamente em instantes.'
          : err instanceof Error
            ? `Falha ao consultar a Ajuda IA: ${err.message}`
            : 'Erro inesperado ao consultar a Ajuda IA.',
      },
      { status: customStatus || (isTimeout ? 504 : 502) }
    );
  }
}
