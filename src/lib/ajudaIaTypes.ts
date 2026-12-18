// /src/lib/ajudaIaTypes.ts
// Tipos compartilhados e parser resiliente para a Ajuda IA Flutuante do Claritas.

import { stripThinkingTags } from './nvidia-nim';

export interface GuidedTourStep {
  alvoId: string;
  rotaOuAba: string;
  titulo: string;
  descricao: string;
}

export interface AjudaIaResponsePayload {
  resposta: string;
  passosGuiados: GuidedTourStep[];
  model: string;
  supportsVision: boolean;
  visionNotice?: string;
  redactedCount?: number;
  latencyMs?: number;
}

export interface AjudaIaStatusPayload {
  configured: boolean;
  model: string;
  supportsVision: boolean;
}

export interface AjudaIaHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export function isNvidiaVisionModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  return /(vision|vlm|-vl\b|_vl\b|neva|kosmos|pixtral|internvl|llava|gemma-3)/.test(m);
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
    const descricao = typeof s.descricao === 'string' ? s.descricao.trim().slice(0, 380) : '';

    // Aceita apenas rotas internas iniciando com '/' (bloqueia esquemas externos/javascript:)
    const rotaOuAba = rotaRaw.startsWith('/') && !rotaRaw.startsWith('//') ? rotaRaw : '/';

    if (alvoId && titulo && descricao) {
      clean.push({ alvoId, rotaOuAba, titulo, descricao });
    }
    if (clean.length >= 6) break;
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
  // Extrai "resposta": "..." respeitando escapes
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
    // Encontra o colchete de fechamento balanceado do array passosGuiados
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
 * Faz parse estruturado de `{ resposta, passosGuiados }` a partir da saída da NVIDIA NIM,
 * com reparo automático de quirks comuns de LLMs (ex.: `},"passosGuiados":`, objetos separados
 * ou texto antes do JSON) e fallback seguro para texto puro.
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

    // 1. JSON único direto recortado de eventual prefixo/sufixo de texto
    const sliced = tryParse(slice);
    if (sliced && sliced.resposta) return sliced;

    // 2. Quirk específico do Nemotron: fecha chave antes de passosGuiados:
    //    {"resposta":"..."},"passosGuiados":[...]}
    const repairedStrayBrace = slice.replace(/\}\s*,\s*"passosGuiados"\s*:/g, ',"passosGuiados":');
    const fixedStray = tryParse(repairedStrayBrace);
    if (fixedStray && fixedStray.resposta) return fixedStray;

    // 3. Dois objetos separados por vírgula: {"resposta":"..."},{"passosGuiados":[...]}
    const asArrayComma = tryParse(`[${slice}]`);
    if (asArrayComma && asArrayComma.resposta) return asArrayComma;

    // 4. Dois objetos separados por quebra de linha sem vírgula: {...}\n{...}
    const normalizedAdjacent = slice.replace(/\}\s*\{/g, '},{');
    const asArrayMerged = tryParse(`[${normalizedAdjacent}]`);
    if (asArrayMerged && asArrayMerged.resposta) return asArrayMerged;

    // 5. Extração resiliente de campos para nunca vazar JSON cru na interface
    const loose = extractFieldsLoosely(slice);
    if (loose && loose.resposta) return loose;
  }

  // Fallback seguro para texto limpo
  return {
    resposta: cleaned,
    passosGuiados: [],
  };
}
