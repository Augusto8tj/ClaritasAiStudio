'use client';

/**
 * Claritas Screen Controller (v6.3)
 * Motor seguro de leitura, navegacao e alteracao de variaveis/controles
 * diretamente na tela ativa do navegador (compativel com React 18/19, react-hook-form e Radix UI).
 *
 * Guardrails de seguranca:
 * - NUNCA le ou altera campos sensiveis (senha, token, api key, secret, auth, hidden, file).
 * - NUNCA aciona botoes destrutivos ou de confirmacao direta em Conta Real com dinheiro.
 * - Sempre ignora elementos internos do proprio widget Ajuda IA ([data-claritas-help-root="true"]).
 */

export interface ScreenFieldChangeRequest {
  field: string;
  value: string;
  fieldId?: string;
  kind?: 'input' | 'select' | 'switch' | 'slider' | 'checkbox';
}

export interface ScreenControlClickRequest {
  target: string;
  controlKind?: 'tab' | 'button' | 'toggle';
}

export interface ScreenActionResult {
  ok: boolean;
  message: string;
  matchedLabel?: string;
  appliedValue?: string;
}

const SENSITIVE_FIELD_REGEX =
  /password|passwd|senha|token|secret|api[_\s-]?key|chave|credential|bearer|private[_\s-]?key|oauth|auth[_\s-]?code|seed|mnemonic|cvv|card[_\s-]?number/i;

const BLOCKED_CLICK_REGEX =
  /apagar\s+tudo|excluir\s+tudo|deletar\s+conta|excluir\s+conta|limpar\s+banco|resetar\s+tudo|confirmar\s+em\s+conta\s+real|executar\s+ordem\s+agora\s*\(\s*real\s*\)|piloto\s+autom[aá]tico\s*\(\s*real\s*\)|confirmar\s+piloto\s+real|enviar\s+ordem\s+real/i;

const TRUTHY_REGEX =
  /^(true|1|on|sim|yes|s|y|ativar|ativado|ativo|ligar|ligado|habilitar|habilitado|marcar|marcado)$/i;
const FALSY_REGEX =
  /^(false|0|off|nao|não|no|n|desativar|desativado|inativo|desligar|desligado|desabilitar|desabilitado|desmarcar|desmarcado)$/i;

const EDITABLE_CONTROL_SELECTOR =
  'input:not([type="hidden"]):not([type="password"]):not([type="file"]), textarea, select, [role="switch"], [role="checkbox"], [role="combobox"], [role="slider"]';

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s.%$()/+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(/[^a-z0-9]+/i)
    .filter((token) => token.length >= 2);
}

export function isSensitiveFieldDescriptor(text: string): boolean {
  return SENSITIVE_FIELD_REGEX.test(text);
}

export function isBlockedControlDescriptor(text: string): boolean {
  return BLOCKED_CLICK_REGEX.test(text);
}

function isInsideHelpWidget(el: Element): boolean {
  return Boolean(el.closest('[data-claritas-help-root="true"]'));
}

function isVisibleElement(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isSensitiveElement(el: Element): boolean {
  if (el instanceof HTMLInputElement) {
    const t = (el.type || 'text').toLowerCase();
    if (t === 'password' || t === 'hidden' || t === 'file') return true;
  }
  const descriptor = [
    el.getAttribute('id') || '',
    el.getAttribute('name') || '',
    el.getAttribute('aria-label') || '',
    el.getAttribute('placeholder') || '',
    el.getAttribute('autocomplete') || '',
    el.getAttribute('data-tip') || '',
  ].join(' ');
  return SENSITIVE_FIELD_REGEX.test(descriptor);
}

function extractCleanLabelText(node: Element, excludeEl?: Element): string {
  const clone = node.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('input, select, textarea, button, svg, [role="combobox"], [role="switch"], [role="slider"]').forEach((n) => n.remove());
  if (excludeEl && excludeEl.id) {
    try {
      clone.querySelector(`#${CSS.escape(excludeEl.id)}`)?.remove();
    } catch {
      // ignore
    }
  }
  const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 96) return '';
  // Ignora textos puramente simbolicos como "$", "%", "R$"
  if (/^[\s$%€£R+-.,:/]+$/i.test(text)) return '';
  return text;
}

function readElementLabel(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() || '')
      .filter(Boolean)
      .join(' ');
    if (text) return text;
  }

  const id = el.getAttribute('id');
  if (id) {
    try {
      const explicitLabel = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      const text = explicitLabel?.textContent?.replace(/\s+/g, ' ').trim();
      if (text) return text;
    } catch {
      // ignore invalid CSS selector id
    }
  }

  const wrappedLabel = el.closest('label');
  if (wrappedLabel) {
    const text = extractCleanLabelText(wrappedLabel, el);
    if (text) return text;
  }

  // Sobe ate 3 niveis de container (enquanto o container nao agrupar multiplos campos)
  // Isso cobre inputs embrulhados em <div className="relative"> ou <FormControl>
  let parent = el.parentElement;
  for (let depth = 0; depth < 3 && parent; depth += 1) {
    if (parent === document.body || parent.tagName === 'MAIN' || parent.tagName === 'FORM') {
      break;
    }
    const controlCount = parent.querySelectorAll(EDITABLE_CONTROL_SELECTOR).length;
    if (controlCount > 1 && depth > 0) {
      break;
    }

    // 1. Prioriza <label>, <legend> ou [data-slot="form-label"]
    const labelCandidates = Array.from(
      parent.querySelectorAll('label, legend, [data-slot="form-label"]')
    ).filter((cand) => !cand.contains(el) || cand.tagName === 'LABEL');
    if (labelCandidates.length === 1 || (labelCandidates.length > 0 && controlCount <= 1)) {
      const text = extractCleanLabelText(labelCandidates[0], el);
      if (text) return text;
    }

    // 2. Se for um container de campo unico, checa irmao anterior ou primeiro texto descritivo (span/p/div)
    if (controlCount <= 1) {
      const prevSib = el.previousElementSibling;
      if (prevSib && !prevSib.matches(EDITABLE_CONTROL_SELECTOR)) {
        const sibText = extractCleanLabelText(prevSib, el);
        if (sibText && sibText.length >= 2) return sibText;
      }

      const textEls = Array.from(
        parent.querySelectorAll(':scope > label, :scope > span, :scope > p, :scope > div > label, :scope > div > span, :scope > div > p')
      );
      for (const cand of textEls) {
        if (cand === el || cand.contains(el)) continue;
        const text = extractCleanLabelText(cand, el);
        if (text && text.length >= 2 && text.length <= 72) return text;
      }
    }

    parent = parent.parentElement;
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder && placeholder.trim()) return placeholder.trim();

  const title = el.getAttribute('title');
  if (title && title.trim()) return title.trim();

  const dataTip = el.getAttribute('data-tip');
  if (dataTip && dataTip.trim()) return dataTip.trim();

  const name = el.getAttribute('name');
  if (name && name.trim()) return name.trim();

  if (el instanceof HTMLElement && el.textContent && el.tagName !== 'SELECT') {
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    if (text && text.length <= 80) return text;
  }

  return '';
}

const FIELD_SYNONYMS: Record<string, string[]> = {
  stake: ['valor', 'aposta', 'entrada', 'lote', 'usd'],
  stop: ['loss', 'perda', 'limite', 'diario', 'drawdown'],
  loss: ['stop', 'perda'],
  alvo: ['target', 'meta', 'gain', 'profit', 'lucro'],
  target: ['alvo', 'meta', 'profit'],
  scalp: ['tp', 'take', 'profit', 'alvo'],
  confianca: ['confidence', 'minima', 'min'],
  consenso: ['consensus', 'quorum'],
  ativo: ['symbol', 'par', 'moeda', 'asset'],
  tempo: ['duracao', 'duration', 'prazo', 'intervalo', 'janela'],
  limite: ['teto', 'budget', 'orcamento'],
  descricao: ['titulo', 'nome', 'item'],
  categoria: ['grupo', 'tipo'],
};

function expandSynonyms(tokens: string[]): string[] {
  const out = new Set<string>(tokens);
  for (const tok of tokens) {
    const syns = FIELD_SYNONYMS[tok];
    if (syns) syns.forEach((s) => out.add(s));
  }
  return Array.from(out);
}

function scoreMatch(candidateText: string, query: string): number {
  const normCand = normalizeText(candidateText);
  const normQuery = normalizeText(query);
  if (!normCand || !normQuery) return 0;

  if (normCand === normQuery) return 100;
  if (normCand.startsWith(normQuery)) return 88;
  if (normCand.includes(normQuery)) return 78;
  if (normQuery.includes(normCand) && normCand.length >= 4) return 68;

  const qTokens = tokenize(normQuery);
  const cTokens = tokenize(normCand);
  if (qTokens.length === 0 || cTokens.length === 0) return 0;

  const cExpanded = expandSynonyms(cTokens);
  let matched = 0;
  let exactMatched = 0;
  for (const qt of qTokens) {
    if (cTokens.some((ct) => ct === qt || ct.startsWith(qt) || qt.startsWith(ct))) {
      matched += 1;
      exactMatched += 1;
    } else if (cExpanded.some((ct) => ct === qt || ct.startsWith(qt) || qt.startsWith(ct))) {
      matched += 0.85;
    }
  }
  const ratio = matched / qTokens.length;
  if (ratio >= 1) return exactMatched === qTokens.length ? 74 : 66;
  if (ratio >= 0.75) return 58;
  if (ratio >= 0.5 && matched >= 1.5) return 46;
  if (qTokens.length === 1 && matched >= 0.85) return 60;
  return 0;
}

function highlightElement(el: HTMLElement): void {
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  } catch {
    // ignore scroll errors
  }
  const prevOutline = el.style.outline;
  const prevOutlineOffset = el.style.outlineOffset;
  const prevBoxShadow = el.style.boxShadow;
  const prevTransition = el.style.transition;

  el.style.transition = 'outline 180ms ease, box-shadow 220ms ease';
  el.style.outline = '2px solid #10b981';
  el.style.outlineOffset = '2px';
  el.style.boxShadow = '0 0 0 5px rgba(16, 185, 129, 0.25)';

  window.setTimeout(() => {
    el.style.outline = prevOutline;
    el.style.outlineOffset = prevOutlineOffset;
    el.style.boxShadow = prevBoxShadow;
    el.style.transition = prevTransition;
  }, 1900);
}

/**
 * Define valor em <input>/<textarea> de forma 100% compatível com React 18/19 e react-hook-form:
 * atualiza o _valueTracker interno do React antes de disparar InputEvent + change.
 */
function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string
): void {
  const prevValue = el.value;
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');

  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, nextValue);
  } else {
    el.value = nextValue;
  }

  // Garante que o React detecte a mudanca mesmo em inputs controlados / react-hook-form
  const tracker = (el as unknown as { _valueTracker?: { setValue: (v: string) => void } })
    ._valueTracker;
  if (tracker && typeof tracker.setValue === 'function') {
    tracker.setValue(prevValue === nextValue ? `${nextValue}__prev` : prevValue);
  }

  try {
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        data: nextValue,
        inputType: 'insertReplacementText',
      })
    );
  } catch {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setNativeSelectValue(el: HTMLSelectElement, nextValue: string): void {
  const prevValue = el.value;
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    'value'
  );
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  const tracker = (el as unknown as { _valueTracker?: { setValue: (v: string) => void } })
    ._valueTracker;
  if (tracker && typeof tracker.setValue === 'function') {
    tracker.setValue(prevValue === nextValue ? '' : prevValue);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function dispatchPointerClick(el: HTMLElement): void {
  try {
    el.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: 'mouse',
      })
    );
  } catch {
    // ignore environments without PointerEvent constructor
  }
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  try {
    el.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: 'mouse',
      })
    );
  } catch {
    // ignore
  }
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
  el.click();
}

function parseNumericInputValue(raw: string): string {
  const cleaned = raw.trim();
  const stripped = cleaned.replace(/[R$€£%\s]/g, '');
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(stripped)) {
    return stripped.replace(/\./g, '').replace(',', '.');
  }
  if (/^-?\d+(,\d+)$/.test(stripped)) {
    return stripped.replace(',', '.');
  }
  const match = stripped.match(/-?\d+(\.\d+)?/);
  return match ? match[0] : cleaned;
}

function parseBooleanValue(raw: string): boolean | null {
  const cleaned = normalizeText(raw);
  if (TRUTHY_REGEX.test(cleaned)) return true;
  if (FALSY_REGEX.test(cleaned)) return false;
  return null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function applyToRadixCombobox(
  trigger: HTMLElement,
  desiredValue: string
): Promise<{ ok: boolean; appliedValue?: string; error?: string }> {
  trigger.focus();

  const collectOptions = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="option"], [data-radix-collection-item][role="option"], [data-radix-select-viewport] [role="option"]'
      )
    ).filter((opt) => !isInsideHelpWidget(opt) && isVisibleElement(opt));

  // Radix UI Select abre com pointerdown (ou ArrowDown / Space)
  dispatchPointerClick(trigger);
  await wait(120);

  let freshOptions = collectOptions();
  if (freshOptions.length === 0) {
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true })
    );
    await wait(140);
    freshOptions = collectOptions();
  }
  if (freshOptions.length === 0) {
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })
    );
    await wait(140);
    freshOptions = collectOptions();
  }

  let bestOpt: HTMLElement | null = null;
  let bestScore = 0;

  for (const opt of freshOptions) {
    const optText = (opt.textContent || '').replace(/\s+/g, ' ').trim();
    const optVal = opt.getAttribute('data-value') || '';
    const s = Math.max(
      scoreMatch(optText, desiredValue),
      optVal ? scoreMatch(optVal, desiredValue) : 0
    );
    if (s > bestScore) {
      bestScore = s;
      bestOpt = opt;
    }
  }

  if (bestOpt && bestScore >= 40) {
    const appliedText = (bestOpt.textContent || desiredValue).replace(/\s+/g, ' ').trim();
    dispatchPointerClick(bestOpt);
    await wait(80);
    return { ok: true, appliedValue: appliedText };
  }

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const sampleOpts = freshOptions
    .slice(0, 6)
    .map((o) => (o.textContent || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
  return {
    ok: false,
    error: sampleOpts
      ? `Opção "${desiredValue}" não encontrada. Disponíveis: ${sampleOpts}.`
      : `Não foi possível abrir ou encontrar "${desiredValue}" na lista suspensa.`,
  };
}

async function applyToAriaSlider(
  slider: HTMLElement,
  desiredValue: string
): Promise<{ ok: boolean; appliedValue?: string; error?: string }> {
  const numStr = parseNumericInputValue(desiredValue);
  const target = Number(numStr);
  if (!Number.isFinite(target)) {
    return { ok: false, error: `Valor "${desiredValue}" não é numérico para o controle deslizante.` };
  }

  const min = Number(slider.getAttribute('aria-valuemin') ?? '0');
  const max = Number(slider.getAttribute('aria-valuemax') ?? '100');
  const current = Number(slider.getAttribute('aria-valuenow') ?? String(min));
  const clamped = Math.min(max, Math.max(min, target));

  slider.focus();

  if (Math.abs(clamped - min) < 1e-6) {
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await wait(40);
    return { ok: true, appliedValue: String(clamped) };
  }
  if (Math.abs(clamped - max) < 1e-6) {
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await wait(40);
    return { ok: true, appliedValue: String(clamped) };
  }

  const delta = clamped - current;
  if (Math.abs(delta) < 1e-6) {
    return { ok: true, appliedValue: String(current) };
  }

  const key = delta > 0 ? 'ArrowRight' : 'ArrowLeft';
  const maxSteps = 220;
  let lastVal = current;

  for (let i = 0; i < maxSteps; i += 1) {
    slider.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    const nowVal = Number(slider.getAttribute('aria-valuenow') ?? String(lastVal));
    if (nowVal === lastVal && i > 2) break;
    lastVal = nowVal;
    if ((delta > 0 && nowVal >= clamped) || (delta < 0 && nowVal <= clamped)) {
      break;
    }
  }

  await wait(40);
  const finalVal = slider.getAttribute('aria-valuenow') ?? String(clamped);
  return { ok: true, appliedValue: finalVal };
}

function getSearchRoot(): ParentNode {
  const main = document.querySelector('main');
  return main || document.body;
}

function findBestFieldCandidate(req: ScreenFieldChangeRequest): {
  el: HTMLElement | null;
  score: number;
  label: string;
  totalCandidates: number;
} {
  const fieldQuery = (req.field || '').trim();
  const fieldIdQuery = (req.fieldId || '').trim();
  const root = getSearchRoot();

  const candidates = Array.from(document.querySelectorAll<HTMLElement>(EDITABLE_CONTROL_SELECTOR)).filter(
    (el) => {
      if (isInsideHelpWidget(el)) return false;
      if (!isVisibleElement(el)) return false;
      if (isSensitiveElement(el)) return false;
      if ((el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      return root.contains(el) || Boolean(el.closest('[role="dialog"]'));
    }
  );

  let bestEl: HTMLElement | null = null;
  let bestScore = 0;
  let bestLabel = '';

  for (const el of candidates) {
    const id = el.getAttribute('id') || '';
    const name = el.getAttribute('name') || '';
    const dataTip = el.getAttribute('data-tip') || '';
    const placeholder = el.getAttribute('placeholder') || '';
    const label = readElementLabel(el);

    let score = 0;

    if (fieldIdQuery) {
      if (id && id.toLowerCase() === fieldIdQuery.toLowerCase()) score = 120;
      else if (name && name.toLowerCase() === fieldIdQuery.toLowerCase()) score = 115;
      else if (dataTip && dataTip.toLowerCase() === fieldIdQuery.toLowerCase()) score = 110;
    }

    if (fieldQuery) {
      score = Math.max(
        score,
        scoreMatch(label, fieldQuery),
        id ? scoreMatch(id, fieldQuery) : 0,
        name ? scoreMatch(name, fieldQuery) : 0,
        placeholder ? scoreMatch(placeholder, fieldQuery) : 0,
        dataTip ? scoreMatch(dataTip, fieldQuery) : 0
      );
    }

    if (score > 0 && el.closest('[role="dialog"]')) {
      score += 12;
    }

    if (score > 0 && req.kind) {
      const role = el.getAttribute('role') || '';
      const tag = el.tagName.toLowerCase();
      const inputType = el instanceof HTMLInputElement ? (el.type || 'text').toLowerCase() : '';
      const kindMatches =
        (req.kind === 'select' && (tag === 'select' || role === 'combobox')) ||
        (req.kind === 'switch' && role === 'switch') ||
        (req.kind === 'checkbox' && (inputType === 'checkbox' || role === 'checkbox')) ||
        (req.kind === 'slider' && (inputType === 'range' || role === 'slider')) ||
        (req.kind === 'input' && (tag === 'input' || tag === 'textarea'));
      if (kindMatches) score += 6;
    }

    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
      bestLabel = label || id || name || placeholder || dataTip || fieldQuery;
    }
  }

  return { el: bestEl, score: bestScore, label: bestLabel, totalCandidates: candidates.length };
}

export async function applyScreenFieldChange(
  req: ScreenFieldChangeRequest
): Promise<ScreenActionResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: false, message: 'Ambiente de navegador indisponível.' };
  }

  const fieldQuery = (req.field || '').trim();
  const fieldIdQuery = (req.fieldId || '').trim();
  const rawValue = String(req.value ?? '').trim();

  if (!fieldQuery && !fieldIdQuery) {
    return { ok: false, message: 'Campo de destino não informado.' };
  }

  if (
    isSensitiveFieldDescriptor(fieldQuery) ||
    (fieldIdQuery && isSensitiveFieldDescriptor(fieldIdQuery))
  ) {
    return {
      ok: false,
      message:
        'Por segurança, a Ajuda IA não altera campos sensíveis (senhas, tokens ou chaves de API).',
    };
  }

  // Retenta enquanto o DOM (rota recém-aberta, aba ou modal) termina de montar
  let match = findBestFieldCandidate(req);
  for (let attempt = 0; attempt < 10 && (!match.el || match.score < 40); attempt += 1) {
    await wait(260);
    match = findBestFieldCandidate(req);
  }

  if (match.totalCandidates === 0) {
    return {
      ok: false,
      message: `Nenhum campo editável visível foi encontrado para "${fieldQuery || fieldIdQuery}".`,
    };
  }

  const bestEl = match.el;
  const bestLabel = match.label;
  if (!bestEl || match.score < 40) {
    return {
      ok: false,
      message: `Não encontrei o campo "${fieldQuery || fieldIdQuery}" nesta tela. Verifique se a aba ou seção correta está aberta.`,
    };
  }

  // 1. HTMLSelectElement
  if (bestEl instanceof HTMLSelectElement) {
    const opts = Array.from(bestEl.options);
    let bestOpt: HTMLOptionElement | null = null;
    let bestOptScore = 0;

    for (const opt of opts) {
      const s = Math.max(
        scoreMatch(opt.value, rawValue),
        scoreMatch(opt.textContent || '', rawValue)
      );
      if (s > bestOptScore) {
        bestOptScore = s;
        bestOpt = opt;
      }
    }

    if (!bestOpt || bestOptScore < 40) {
      const available = opts
        .slice(0, 8)
        .map((o) => o.textContent?.trim() || o.value)
        .join(', ');
      return {
        ok: false,
        message: `Opção "${rawValue}" não encontrada em "${bestLabel}". Opções disponíveis: ${available}.`,
      };
    }

    bestEl.focus();
    setNativeSelectValue(bestEl, bestOpt.value);
    highlightElement(bestEl);
    const appliedText = bestOpt.textContent?.trim() || bestOpt.value;
    return {
      ok: true,
      matchedLabel: bestLabel,
      appliedValue: appliedText,
      message: `"${bestLabel}" alterado para "${appliedText}".`,
    };
  }

  // 2. Radix / ARIA Combobox
  if (bestEl.getAttribute('role') === 'combobox') {
    const res = await applyToRadixCombobox(bestEl, rawValue);
    if (!res.ok) {
      return {
        ok: false,
        message: res.error || `Não foi possível selecionar "${rawValue}" em "${bestLabel}".`,
      };
    }
    highlightElement(bestEl);
    return {
      ok: true,
      matchedLabel: bestLabel,
      appliedValue: res.appliedValue || rawValue,
      message: `"${bestLabel}" alterado para "${res.appliedValue || rawValue}".`,
    };
  }

  // 3. Switch / Checkbox
  const role = bestEl.getAttribute('role') || '';
  if (
    (bestEl instanceof HTMLInputElement && bestEl.type === 'checkbox') ||
    role === 'switch' ||
    role === 'checkbox'
  ) {
    const desiredBool = parseBooleanValue(rawValue);
    const currentBool =
      bestEl instanceof HTMLInputElement
        ? bestEl.checked
        : bestEl.getAttribute('aria-checked') === 'true' ||
          bestEl.getAttribute('data-state') === 'checked';

    if (desiredBool === null) {
      dispatchPointerClick(bestEl);
      highlightElement(bestEl);
      const nextState = !currentBool ? 'Ativado' : 'Desativado';
      return {
        ok: true,
        matchedLabel: bestLabel,
        appliedValue: nextState,
        message: `"${bestLabel}" alternado para ${nextState}.`,
      };
    }

    if (currentBool !== desiredBool) {
      dispatchPointerClick(bestEl);
    }
    highlightElement(bestEl);
    const nextState = desiredBool ? 'Ativado' : 'Desativado';
    return {
      ok: true,
      matchedLabel: bestLabel,
      appliedValue: nextState,
      message: `"${bestLabel}" definido como ${nextState}.`,
    };
  }

  // 4. ARIA Slider
  if (role === 'slider') {
    const res = await applyToAriaSlider(bestEl, rawValue);
    if (!res.ok) {
      return { ok: false, message: res.error || `Falha ao ajustar slider "${bestLabel}".` };
    }
    highlightElement(bestEl);
    return {
      ok: true,
      matchedLabel: bestLabel,
      appliedValue: res.appliedValue || rawValue,
      message: `"${bestLabel}" ajustado para ${res.appliedValue || rawValue}.`,
    };
  }

  // 5. HTMLInputElement / HTMLTextAreaElement
  if (bestEl instanceof HTMLInputElement || bestEl instanceof HTMLTextAreaElement) {
    const inputType =
      bestEl instanceof HTMLInputElement ? (bestEl.type || 'text').toLowerCase() : 'textarea';
    let valueToSet = rawValue;

    if (inputType === 'number' || inputType === 'range') {
      valueToSet = parseNumericInputValue(rawValue);
      const numeric = Number(valueToSet);
      if (!Number.isFinite(numeric)) {
        return {
          ok: false,
          message: `O campo "${bestLabel}" aceita apenas números (valor recebido: "${rawValue}").`,
        };
      }
      const minAttr = bestEl.getAttribute('min');
      const maxAttr = bestEl.getAttribute('max');
      let clamped = numeric;
      if (minAttr !== null && minAttr !== '' && Number.isFinite(Number(minAttr))) {
        clamped = Math.max(Number(minAttr), clamped);
      }
      if (maxAttr !== null && maxAttr !== '' && Number.isFinite(Number(maxAttr))) {
        clamped = Math.min(Number(maxAttr), clamped);
      }
      valueToSet = String(clamped);
    }

    bestEl.focus();
    setNativeInputValue(bestEl, valueToSet);
    highlightElement(bestEl);
    return {
      ok: true,
      matchedLabel: bestLabel,
      appliedValue: valueToSet,
      message: `"${bestLabel}" atualizado para "${valueToSet}".`,
    };
  }

  return {
    ok: false,
    message: `O controle "${bestLabel}" não suporta edição direta.`,
  };
}

function findBestControlCandidate(req: ScreenControlClickRequest): {
  el: HTMLElement | null;
  score: number;
  label: string;
} {
  const targetQuery = (req.target || '').trim();
  const root = getSearchRoot();
  const selector =
    req.controlKind === 'tab'
      ? '[role="tab"], button[data-radix-collection-item]'
      : '[role="tab"], button, [role="radio"], [role="button"], a[href^="/"]';

  const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (isInsideHelpWidget(el)) return false;
    if (!isVisibleElement(el)) return false;
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    return root.contains(el) || Boolean(el.closest('[role="dialog"], header, nav'));
  });

  let bestEl: HTMLElement | null = null;
  let bestScore = 0;
  let bestLabel = '';

  for (const el of candidates) {
    const aria = el.getAttribute('aria-label') || '';
    const title = el.getAttribute('title') || '';
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const dataTip = el.getAttribute('data-tip') || '';
    const label = text || aria || title || dataTip;
    if (!label) continue;

    let score = Math.max(
      text ? scoreMatch(text, targetQuery) : 0,
      aria ? scoreMatch(aria, targetQuery) : 0,
      title ? scoreMatch(title, targetQuery) : 0,
      dataTip ? scoreMatch(dataTip, targetQuery) : 0
    );

    if (score > 0 && req.controlKind === 'tab' && el.getAttribute('role') === 'tab') {
      score += 10;
    }
    if (score > 0 && el.closest('[role="dialog"]')) {
      score += 14;
    }

    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
      bestLabel = label;
    }
  }

  return { el: bestEl, score: bestScore, label: bestLabel };
}

export async function clickScreenControl(
  req: ScreenControlClickRequest
): Promise<ScreenActionResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: false, message: 'Ambiente de navegador indisponível.' };
  }

  const targetQuery = (req.target || '').trim();
  if (!targetQuery) {
    return { ok: false, message: 'Alvo do clique não informado.' };
  }

  if (isBlockedControlDescriptor(targetQuery)) {
    return {
      ok: false,
      message:
        'Por segurança, confirmações de dinheiro real ou ações destrutivas exigem seu clique manual direto.',
    };
  }

  let match = findBestControlCandidate(req);
  for (let attempt = 0; attempt < 10 && (!match.el || match.score < 45); attempt += 1) {
    await wait(260);
    match = findBestControlCandidate(req);
  }

  const bestEl = match.el;
  const bestLabel = match.label;
  if (!bestEl || match.score < 45) {
    return {
      ok: false,
      message: `Não encontrei o botão ou aba "${targetQuery}" nesta tela.`,
    };
  }

  if (isBlockedControlDescriptor(bestLabel)) {
    return {
      ok: false,
      message: `Por segurança, "${bestLabel}" exige sua confirmação manual direta na tela.`,
    };
  }

  highlightElement(bestEl);
  bestEl.focus();
  dispatchPointerClick(bestEl);
  await wait(100);

  return {
    ok: true,
    matchedLabel: bestLabel,
    message: `Controle "${bestLabel}" acionado com sucesso.`,
  };
}
