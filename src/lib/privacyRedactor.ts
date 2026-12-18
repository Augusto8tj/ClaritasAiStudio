// /src/lib/privacyRedactor.ts
// Camada de proteção de privacidade (client + server) para mascarar credenciais,
// chaves de API, CPFs, CNPJs, IDs de conta e senhas antes de enviar texto para LLMs externos.

export interface RedactionResult {
  sanitized: string;
  redactedCount: number;
  categories: string[];
}

interface RedactionRule {
  category: string;
  pattern: RegExp;
  replacement: string;
}

const REDACTION_RULES: RedactionRule[] = [
  {
    category: 'api_key',
    pattern: /\bnvapi-[A-Za-z0-9_-]{12,}\b/g,
    replacement: '[NVIDIA_KEY_OCULTADA]',
  },
  {
    category: 'api_key',
    pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: '[GOOGLE_KEY_OCULTADA]',
  },
  {
    category: 'api_key',
    pattern: /\b(?:sk|pk|rk|gsk|ghp|gho|glpat|xox[baprs])[-_][A-Za-z0-9_-]{12,}\b/g,
    replacement: '[CHAVE_API_OCULTADA]',
  },
  {
    category: 'bearer_token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    replacement: 'Bearer [TOKEN_OCULTADO]',
  },
  {
    category: 'token',
    pattern: /\b(api[_-]?key|token|secret|senha|password|pwd)\s*[:=]\s*["']?[^\s"',;]{6,}["']?/gi,
    replacement: '$1: [CREDENCIAL_OCULTADA]',
  },
  {
    category: 'deriv_account',
    pattern: /\b(?:VRTC|CR|MF|MLT)\d{4,12}\b/gi,
    replacement: '[CONTA_DERIV_OCULTADA]',
  },
  {
    category: 'cpf',
    pattern: /\b\d{3}\.?\d{3}\.?\d{3}-\d{2}\b/g,
    replacement: '[CPF_OCULTADO]',
  },
  {
    category: 'cnpj',
    pattern: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-\d{2}\b/g,
    replacement: '[CNPJ_OCULTADO]',
  },
  {
    category: 'bank_account',
    pattern: /\b(ag[êe]ncia|conta(?:\s+corrente|\s+poupan[çc]a)?)\s*[:#-]?\s*\d[\d.-]{2,14}\b/gi,
    replacement: '$1 [CONTA_OCULTADA]',
  },
  {
    category: 'card_number',
    pattern: /\b(?:\d{4}[ -]?){3}\d{4}\b/g,
    replacement: '[CARTAO_OCULTADO]',
  },
];

export function redactSensitiveText(input: string): RedactionResult {
  if (!input) {
    return { sanitized: '', redactedCount: 0, categories: [] };
  }

  let sanitized = input;
  let redactedCount = 0;
  const foundCategories = new Set<string>();

  for (const rule of REDACTION_RULES) {
    rule.pattern.lastIndex = 0;
    const matches = sanitized.match(rule.pattern);
    if (matches && matches.length > 0) {
      redactedCount += matches.length;
      foundCategories.add(rule.category);
      sanitized = sanitized.replace(rule.pattern, rule.replacement);
    }
  }

  return {
    sanitized,
    redactedCount,
    categories: Array.from(foundCategories),
  };
}
