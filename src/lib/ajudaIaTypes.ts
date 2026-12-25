// /src/lib/ajudaIaTypes.ts
// Tipos compartilhados e parser resiliente para a Ajuda IA Flutuante do Claritas
// (incluindo voz/áudio, mercado ao vivo Deriv, Balões Explicativos e Passo a Passo Roteirizado).

import { stripThinkingTags } from './nvidia-nim';

export interface GuidedTourStep {
  alvoId: string;
  rotaOuAba: string;
  titulo: string;
  descricao: string;
  /** Dica prática opcional de como calibrar este controle/painel. */
  dicaCalibracao?: string;
  /** Ação concreta esperada do usuário neste passo. */
  acaoEsperada?: string;
}

export interface ScriptedTourDefinition {
  id: string;
  title: string;
  subtitle: string;
  route: string;
  estimatedMinutes: number;
  level: 'Iniciante' | 'Calibração' | 'Avançado';
  steps: GuidedTourStep[];
}

export interface AjudaIaResponsePayload {
  resposta: string;
  passosGuiados: GuidedTourStep[];
  model: string;
  provider?: 'gemini' | 'nvidia-nim';
  supportsVision: boolean;
  visionNotice?: string;
  redactedCount?: number;
  latencyMs?: number;
  marketSnapshotUsed?: boolean;
}

export interface AjudaIaStatusPayload {
  configured: boolean;
  model: string;
  provider?: 'gemini' | 'nvidia-nim' | 'none';
  supportsVision: boolean;
  supportsGeminiAudio?: boolean;
  supportsFreeNeuralVoice?: boolean;
  supportsLiveMarket?: boolean;
}

export interface AjudaIaHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export function isNvidiaVisionModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  return /(vision|vlm|-vl\b|_vl\b|neva|kosmos|pixtral|internvl|llava|gemma-3|gemini-)/.test(m);
}

export function resolveAjudaIaModel(): string {
  return (
    process.env.NVIDIA_MODEL ||
    process.env.NVIDIA_NIM_MODEL ||
    'nvidia/nemotron-3.5-lightning-30b-a3b'
  ).trim();
}

function sanitizeGuidedSteps(rawSteps: unknown): GuidedTourStep[] {
  if (!Array.isArray(rawSteps)) return [];

  const clean: GuidedTourStep[] = [];
  for (const step of rawSteps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;
    const alvoId = typeof s.alvoId === 'string' ? s.alvoId.trim().slice(0, 80) : '';
    const rotaRaw = typeof s.rotaOuAba === 'string' ? s.rotaOuAba.trim().slice(0, 120) : '/';
    const titulo = typeof s.titulo === 'string' ? s.titulo.trim().slice(0, 120) : '';
    const descricao = typeof s.descricao === 'string' ? s.descricao.trim().slice(0, 420) : '';
    const dicaCalibracao =
      typeof s.dicaCalibracao === 'string' && s.dicaCalibracao.trim()
        ? s.dicaCalibracao.trim().slice(0, 260)
        : undefined;
    const acaoEsperada =
      typeof s.acaoEsperada === 'string' && s.acaoEsperada.trim()
        ? s.acaoEsperada.trim().slice(0, 160)
        : undefined;

    // Aceita apenas rotas internas iniciando com '/' (bloqueia esquemas externos/javascript:)
    const rotaOuAba = rotaRaw.startsWith('/') && !rotaRaw.startsWith('//') ? rotaRaw : '/';

    if (alvoId && titulo && descricao) {
      clean.push({
        alvoId,
        rotaOuAba,
        titulo,
        descricao,
        ...(dicaCalibracao ? { dicaCalibracao } : {}),
        ...(acaoEsperada ? { acaoEsperada } : {}),
      });
    }
    if (clean.length >= 8) break;
  }

  return clean;
}

function escapeControlCharsInsideStrings(jsonLike: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonLike.length; i += 1) {
    const ch = jsonLike[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

function extractFieldsLoosely(text: string): {
  resposta: string;
  passosGuiados: GuidedTourStep[];
} | null {
  const respMatch = text.match(/"resposta"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (!respMatch) return null;

  let resposta = '';
  try {
    resposta = JSON.parse(`"${respMatch[1].replace(/\r?\n/g, '\\n')}"`);
  } catch {
    resposta = respMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
  resposta = resposta.trim();
  if (!resposta) return null;

  let passosGuiados: GuidedTourStep[] = [];
  const stepsKeyMatch = text.match(/"passosGuiados"\s*:\s*(\[[\s\S]*\])/);
  if (stepsKeyMatch) {
    const rawArr = stepsKeyMatch[1];
    let depth = 0;
    let inStr = false;
    let esc = false;
    let endIdx = -1;
    for (let i = 0; i < rawArr.length; i += 1) {
      const ch = rawArr[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '[') depth += 1;
        else if (ch === ']') {
          depth -= 1;
          if (depth === 0) {
            endIdx = i;
            break;
          }
        }
      }
    }
    if (endIdx !== -1) {
      try {
        const parsedArr = JSON.parse(escapeControlCharsInsideStrings(rawArr.slice(0, endIdx + 1)));
        passosGuiados = sanitizeGuidedSteps(parsedArr);
      } catch {
        // mantém [] se array estiver corrompido
      }
    }
  }

  return { resposta, passosGuiados };
}

/**
 * Faz parse estruturado de `{ resposta, passosGuiados }` a partir da saída da IA (Gemini ou NVIDIA NIM),
 * com reparo automático de quirks comuns de LLMs e fallback seguro para texto puro.
 */
export function parseAjudaIaLlmOutput(rawText: string): {
  resposta: string;
  passosGuiados: GuidedTourStep[];
} {
  const cleaned = stripThinkingTags(rawText || '').trim();
  if (!cleaned) {
    return {
      resposta: 'Não recebi conteúdo útil do modelo agora. Tente reformular sua pergunta.',
      passosGuiados: [],
    };
  }

  const unfenced = cleaned
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (candidate: string): { resposta: string; passosGuiados: GuidedTourStep[] } | null => {
    const attempts = [candidate, escapeControlCharsInsideStrings(candidate)];
    for (const text of attempts) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.resposta === 'string') {
          return {
            resposta: parsed.resposta.trim(),
            passosGuiados: sanitizeGuidedSteps(parsed.passosGuiados),
          };
        }
        if (Array.isArray(parsed)) {
          const merged: Record<string, unknown> = {};
          for (const item of parsed) {
            if (item && typeof item === 'object' && !Array.isArray(item)) {
              Object.assign(merged, item);
            }
          }
          if (typeof merged.resposta === 'string' && merged.resposta.trim()) {
            return {
              resposta: merged.resposta.trim(),
              passosGuiados: sanitizeGuidedSteps(merged.passosGuiados),
            };
          }
        }
      } catch {
        // tenta próxima estratégia
      }
    }
    return null;
  };

  const direct = tryParse(unfenced);
  if (direct && direct.resposta) return direct;

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = unfenced.slice(firstBrace, lastBrace + 1);

    const sliced = tryParse(slice);
    if (sliced && sliced.resposta) return sliced;

    const repairedStrayBrace = slice.replace(/\}\s*,\s*"passosGuiados"\s*:/g, ',"passosGuiados":');
    const fixedStray = tryParse(repairedStrayBrace);
    if (fixedStray && fixedStray.resposta) return fixedStray;

    const asArrayComma = tryParse(`[${slice}]`);
    if (asArrayComma && asArrayComma.resposta) return asArrayComma;

    const normalizedAdjacent = slice.replace(/\}\s*\{/g, '},{');
    const asArrayMerged = tryParse(`[${normalizedAdjacent}]`);
    if (asArrayMerged && asArrayMerged.resposta) return asArrayMerged;

    const loose = extractFieldsLoosely(slice);
    if (loose && loose.resposta) return loose;
  }

  return {
    resposta: cleaned,
    passosGuiados: [],
  };
}
