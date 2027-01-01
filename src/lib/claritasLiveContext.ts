// /src/lib/claritasLiveContext.ts
// Coletor leve e seguro do contexto ao vivo da tela/laboratório atual no navegador.
// Detecta símbolo ativo da corretora, botões visíveis, parâmetros, alertas e alvos [data-tip].
// Nunca lê senhas, tokens ou campos privados, e aplica redação automática de privacidade.
'use client';

import { findScreenCatalogItem } from './claritasHelpCatalog';
import { redactSensitiveText } from './privacyRedactor';

export interface LiveScreenField {
  label: string;
  value: string;
  kind: 'input' | 'select' | 'slider' | 'switch' | 'radio' | 'metric';
  fieldId?: string;
  options?: string[];
  min?: string;
  max?: string;
}

export interface LiveScreenContext {
  route: string;
  activeSection: string;
  screenTitle: string;
  stage: string;
  screenSummary: string;
  focusedSymbol?: string;
  activeTabs: string[];
  availableTabs: string[];
  visibleHeadings: string[];
  visibleButtons: string[];
  visibleFields: LiveScreenField[];
  visibleMetricsAndControls: string[];
  visibleAlerts: string[];
  visibleTipIds: string[];
  viewport: { width: number; height: number; isMobile: boolean };
  capturedAtIso: string;
}

const KNOWN_SYMBOL_PATTERN =
  /\b(frx[A-Z]{6}|cry[A-Z]{6}|R_(?:10|25|50|75|100)|1HZ(?:10|25|50|75|100)V|JD(?:10|25|50|75|100)|BOOM(?:300|500|1000)N|CRASH(?:300|500|1000)N|stpRNG|BMV_[A-Z0-9]+)\b/;

function isInsideHelpWidget(el: Element | null): boolean {
  if (!el) return false;
  return Boolean(el.closest('[data-claritas-help-root="true"]'));
}

function cleanText(raw: string | null | undefined, maxLen = 140): string {
  if (!raw) return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const redacted = redactSensitiveText(collapsed).sanitized;
  return redacted.length > maxLen ? `${redacted.slice(0, maxLen - 1)}…` : redacted;
}

function isSensitiveInput(el: Element): boolean {
  if (el instanceof HTMLInputElement) {
    const t = (el.type || '').toLowerCase();
    if (t === 'password' || t === 'hidden' || t === 'file') return true;
  }
  const combined = `${el.getAttribute('name') || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`.toLowerCase();
  return /(key|token|secret|senha|passcode|password|cpf|cnpj|email|auth|bearer|credential)/.test(combined);
}

function resolveFieldLabel(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) return cleanText(ariaLabel, 48);

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const target = document.getElementById(labelledBy);
    if (target?.textContent) return cleanText(target.textContent, 48);
  }

  if (el.id) {
    try {
      const explicitLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicitLabel?.textContent) return cleanText(explicitLabel.textContent, 48);
    } catch {
      // ignore invalid selector
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel?.textContent) {
    return cleanText(wrappingLabel.textContent, 56);
  }

  // Sobe até 3 níveis de container para encontrar o rótulo real mesmo quando o input está em wrapper <div className="relative">
  const controlSelector =
    'select, input:not([type="hidden"]), textarea, [role="combobox"], [role="slider"], [role="switch"]';
  let parent = el.parentElement;
  for (let depth = 0; depth < 3 && parent; depth += 1) {
    if (parent === document.body || parent.tagName === 'MAIN' || parent.tagName === 'FORM') {
      break;
    }
    const controlCount = parent.querySelectorAll(controlSelector).length;
    if (controlCount > 1 && depth > 0) break;

    const explicit = parent.querySelector('label, legend, [data-slot="form-label"]');
    if (explicit && (!explicit.contains(el) || explicit.tagName === 'LABEL') && explicit.textContent) {
      const txt = cleanText(explicit.textContent, 56);
      if (txt && !/^[\s$%€£R+-.,:/]+$/i.test(txt)) return txt;
    }

    if (controlCount <= 1) {
      const siblingLabel = parent.querySelector(':scope > span, :scope > p, :scope > div > label, :scope > div > span');
      if (siblingLabel && siblingLabel !== el && !siblingLabel.contains(el) && siblingLabel.textContent) {
        const txt = cleanText(siblingLabel.textContent, 56);
        if (txt && txt.length >= 2 && !/^[\s$%€£R+-.,:/]+$/i.test(txt)) return txt;
      }
    }
    parent = parent.parentElement;
  }

  return cleanText(el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('title'), 56);
}

/**
 * Tenta detectar o símbolo Deriv/BMV em foco na tela atual (ex.: frxEURUSD, frxXAUUSD, cryBTCUSD, R_100).
 */
export function detectFocusedSymbolInDom(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const mainRoot = document.querySelector('main') || document.body;

  // 1. Checa selects de ativo primeiro (fonte mais confiável)
  const selects = mainRoot.querySelectorAll('select');
  for (const sel of Array.from(selects)) {
    if (isInsideHelpWidget(sel)) continue;
    const m = KNOWN_SYMBOL_PATTERN.exec(sel.value || '');
    if (m) return m[1];
  }

  // 2. Checa cabeçalhos e elementos data-tip principais
  const prioritySelectors = [
    '[data-tip="apex-hft-header"]',
    '[data-tip="crypto-v4-header"]',
    '[data-tip="multipliers-header"]',
    '[data-tip="accumulators-header"]',
    '[data-tip="reset-header"]',
    '[data-tip="digits-header"]',
    '[data-tip="trader-v2-header"]',
    '[data-tip="forex-config-generate"]',
    'h1, h2',
  ];
  for (const selector of prioritySelectors) {
    const el = mainRoot.querySelector(selector);
    if (!el || isInsideHelpWidget(el)) continue;
    const m = KNOWN_SYMBOL_PATTERN.exec(el.textContent || '');
    if (m) return m[1];
  }

  return undefined;
}

export function collectLiveScreenContext(pathname: string): LiveScreenContext {
  const catalog = findScreenCatalogItem(pathname);
  const nowIso = new Date().toISOString();

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      route: catalog.route,
      activeSection: catalog.section,
      screenTitle: catalog.title,
      stage: catalog.stage,
      screenSummary: catalog.purpose,
      activeTabs: [],
      availableTabs: [],
      visibleHeadings: [],
      visibleButtons: [],
      visibleFields: [],
      visibleMetricsAndControls: [],
      visibleAlerts: [],
      visibleTipIds: [],
      viewport: { width: 1440, height: 900, isMobile: false },
      capturedAtIso: nowIso,
    };
  }

  const mainRoot = document.querySelector('main') || document.body;
  const focusedSymbol = detectFocusedSymbolInDom();

  // 1. Abas ativas e todas as abas disponiveis na tela
  const activeTabs: string[] = [];
  const availableTabs: string[] = [];
  mainRoot.querySelectorAll('[role="tab"]').forEach((tab) => {
    if (isInsideHelpWidget(tab)) return;
    const txt = cleanText(tab.textContent, 80);
    if (!txt) return;
    if (!availableTabs.includes(txt)) availableTabs.push(txt);
    const isActive =
      tab.getAttribute('data-state') === 'active' || tab.getAttribute('aria-selected') === 'true';
    if (isActive && !activeTabs.includes(txt)) activeTabs.push(txt);
  });

  // 2. Títulos visíveis (h1..h3 na tela e em modais abertos)
  const visibleHeadings: string[] = [];
  document.querySelectorAll('h1, h2, h3').forEach((h) => {
    if (isInsideHelpWidget(h) || visibleHeadings.length >= 14) return;
    if (!mainRoot.contains(h) && !h.closest('[role="dialog"]')) return;
    const txt = cleanText(h.textContent, 90);
    if (txt && !visibleHeadings.includes(txt)) visibleHeadings.push(txt);
  });

  // 3. Botões principais visíveis na página e em modais abertos
  const visibleButtons: string[] = [];
  document.querySelectorAll('button, [role="switch"]').forEach((btn) => {
    if (isInsideHelpWidget(btn) || visibleButtons.length >= 28) return;
    if (!mainRoot.contains(btn) && !btn.closest('[role="dialog"]')) return;
    const rect = btn.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const label = cleanText(
      btn.textContent || btn.getAttribute('aria-label') || btn.getAttribute('title'),
      55
    );
    if (!label || label.length < 2) return;
    const state =
      btn.getAttribute('aria-checked') === 'true'
        ? ' [ON]'
        : btn.getAttribute('aria-checked') === 'false'
          ? ' [OFF]'
          : btn.getAttribute('aria-pressed') === 'true'
            ? ' [ATIVO]'
            : (btn as HTMLButtonElement).disabled
              ? ' [DESABILITADO]'
              : '';
    const entry = `${label}${state}`;
    if (!visibleButtons.includes(entry)) visibleButtons.push(entry);
  });

  // 4. Alertas ou erros visíveis na tela
  const visibleAlerts: string[] = [];
  mainRoot.querySelectorAll('[role="alert"], .text-destructive').forEach((el) => {
    if (isInsideHelpWidget(el) || visibleAlerts.length >= 6) return;
    const txt = cleanText(el.textContent, 160);
    if (txt && txt.length >= 6 && !visibleAlerts.includes(txt)) {
      visibleAlerts.push(txt);
    }
  });

  // 5. Campos estruturados da tela atual e de modais abertos (inputs, textareas, selects nativos e Radix, sliders, switches e radios — sem dados sensíveis)
  const visibleFields: LiveScreenField[] = [];
  const visibleMetricsAndControls: string[] = [];
  const seenFieldKeys = new Set<string>();

  const pushField = (field: LiveScreenField) => {
    if (!field.label || visibleFields.length >= 60) return;
    const key = `${field.kind}:${field.fieldId || ''}:${field.label}:${field.value}`;
    if (seenFieldKeys.has(key)) return;
    seenFieldKeys.add(key);
    visibleFields.push(field);
    if (visibleMetricsAndControls.length < 28) {
      const line = cleanText(`${field.label}: ${field.value}`, 96);
      if (line && !visibleMetricsAndControls.includes(line)) {
        visibleMetricsAndControls.push(line);
      }
    }
  };

  const getFieldId = (el: Element): string | undefined => {
    const raw = el.getAttribute('id') || el.getAttribute('name') || el.getAttribute('data-tip') || '';
    const cleaned = raw.trim().slice(0, 64);
    return cleaned || undefined;
  };

  document
    .querySelectorAll(
      'select, input, textarea, [role="combobox"], [role="slider"], [role="switch"], [role="radiogroup"] [data-state="on"]'
    )
    .forEach((el) => {
      if (isInsideHelpWidget(el) || visibleFields.length >= 60) return;
      if (!mainRoot.contains(el) && !el.closest('[role="dialog"]')) return;
      if (isSensitiveInput(el)) return;

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0 && !(el instanceof HTMLInputElement && el.type === 'checkbox')) {
        return;
      }

      const fieldId = getFieldId(el);

      if (el instanceof HTMLSelectElement) {
        const selectedLabel = cleanText(el.options[el.selectedIndex]?.text || el.value, 55);
        const label = resolveFieldLabel(el) || 'Seletor';
        const options = Array.from(el.options)
          .slice(0, 16)
          .map((opt) => cleanText(opt.text || opt.value, 45))
          .filter(Boolean);
        pushField({
          label,
          value: selectedLabel || '(vazio)',
          kind: 'select',
          ...(fieldId ? { fieldId } : {}),
          ...(options.length > 0 ? { options } : {}),
        });
      } else if (el instanceof HTMLTextAreaElement) {
        const label = resolveFieldLabel(el);
        if (label) {
          pushField({
            label,
            value: el.value ? cleanText(el.value, 60) : '(vazio)',
            kind: 'input',
            ...(fieldId ? { fieldId } : {}),
          });
        }
      } else if (el instanceof HTMLInputElement) {
        if (el.type === 'checkbox' || el.type === 'radio') {
          const label = resolveFieldLabel(el);
          if (label) {
            pushField({
              label,
              value: el.checked ? 'Marcado (ON)' : 'Desmarcado (OFF)',
              kind: 'radio',
              ...(fieldId ? { fieldId } : {}),
            });
          }
        } else {
          const label = resolveFieldLabel(el);
          if (label) {
            const min = el.getAttribute('min') || undefined;
            const max = el.getAttribute('max') || undefined;
            pushField({
              label,
              value: el.value ? cleanText(el.value, 55) : '(vazio)',
              kind: el.type === 'range' ? 'slider' : 'input',
              ...(fieldId ? { fieldId } : {}),
              ...(min ? { min } : {}),
              ...(max ? { max } : {}),
            });
          }
        }
      } else if (el.getAttribute('role') === 'combobox') {
        const label = resolveFieldLabel(el) || 'Seleção';
        const val = cleanText(el.textContent, 55);
        if (val) {
          pushField({
            label,
            value: val,
            kind: 'select',
            ...(fieldId ? { fieldId } : {}),
          });
        }
      } else if (el.getAttribute('role') === 'slider') {
        const label = resolveFieldLabel(el) || 'Slider';
        const nowVal = el.getAttribute('aria-valuenow');
        const minVal = el.getAttribute('aria-valuemin') || undefined;
        const maxVal = el.getAttribute('aria-valuemax') || undefined;
        if (nowVal !== null) {
          const bounds = minVal !== undefined && maxVal !== undefined ? ` (faixa ${minVal}–${maxVal})` : '';
          pushField({
            label,
            value: `${nowVal}${bounds}`,
            kind: 'slider',
            ...(fieldId ? { fieldId } : {}),
            ...(minVal ? { min: minVal } : {}),
            ...(maxVal ? { max: maxVal } : {}),
          });
        }
      } else if (el.getAttribute('role') === 'switch') {
        const label = resolveFieldLabel(el);
        const checked = el.getAttribute('aria-checked') === 'true' || el.getAttribute('data-state') === 'checked';
        if (label) {
          pushField({
            label,
            value: checked ? 'ON' : 'OFF',
            kind: 'switch',
            ...(fieldId ? { fieldId } : {}),
          });
        }
      } else {
        const txt = cleanText(el.textContent, 35);
        if (txt) {
          const groupLabel = resolveFieldLabel(el.closest('[role="radiogroup"]') || el) || 'Opção ativa';
          pushField({
            label: groupLabel,
            value: txt,
            kind: 'radio',
            ...(fieldId ? { fieldId } : {}),
          });
        }
      }
    });

  // Captura KPIs e painéis ao vivo visíveis em todos os laboratórios e telas financeiras
  const richDataTipIds = new Set([
    'dashboard-kpis',
    'apex-hft-header',
    'apex-hft-kpis',
    'apex-hft-radar',
    'apex-hft-telemetry',
    'apex-hft-controls',
    'apex-hft-backtest',
    'apex-hft-autopsy',
    'apex-meta-auditor-panel',
    'backtest-results-panel',
    'crypto-v4-radar',
    'crypto-v4-header',
    'quant-v3-radar',
    'accumulators-header',
    'multipliers-header',
    'reset-header',
    'digits-header',
    'digits-historian',
    'digits-recovery',
    'digits-controls',
    'trader-v2-header',
    'forex-config-generate',
    'analysis-kpis',
    'analysis-chart',
    'budget-summary',
    'budget-overview',
    'goals-summary',
    'portfolio-summary',
    'portfolio-positions',
    'audit-filters',
    'status-services',
  ]);
  mainRoot.querySelectorAll('[data-tip]').forEach((el) => {
    if (isInsideHelpWidget(el) || visibleMetricsAndControls.length >= 30) return;
    const tipId = el.getAttribute('data-tip');
    if (tipId && richDataTipIds.has(tipId)) {
      const snippet = cleanText(el.textContent, 240);
      if (snippet && !visibleMetricsAndControls.includes(`[${tipId}] ${snippet}`)) {
        visibleMetricsAndControls.push(`[${tipId}] ${snippet}`);
      }
    }
  });

  // Captura métricas numéricas em tempo real (tabular-nums)
  mainRoot.querySelectorAll('.tabular-nums, [data-status], [role="status"]').forEach((el) => {
    if (isInsideHelpWidget(el) || visibleMetricsAndControls.length >= 36) return;
    const parentCard = el.closest('[class*="card"], [class*="surface-panel"], section, tr');
    const rawSnippet =
      parentCard && parentCard.textContent && parentCard.textContent.length <= 160
        ? parentCard.textContent
        : el.textContent;
    const snippet = cleanText(rawSnippet, 120);
    if (snippet && snippet.length >= 3 && !visibleMetricsAndControls.includes(snippet)) {
      visibleMetricsAndControls.push(snippet);
    }
  });

  // 6. IDs de tour [data-tip] atualmente montados no DOM
  const visibleTipIds: string[] = [];
  document.querySelectorAll('[data-tip]').forEach((el) => {
    if (isInsideHelpWidget(el)) return;
    const id = el.getAttribute('data-tip')?.trim();
    if (id && !visibleTipIds.includes(id)) visibleTipIds.push(id);
  });

  return {
    route: pathname || catalog.route,
    activeSection: catalog.section,
    screenTitle: catalog.title,
    stage: catalog.stage,
    screenSummary: catalog.purpose,
    ...(focusedSymbol ? { focusedSymbol } : {}),
    activeTabs,
    availableTabs,
    visibleHeadings,
    visibleButtons,
    visibleFields,
    visibleMetricsAndControls,
    visibleAlerts,
    visibleTipIds,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      isMobile: window.innerWidth < 768,
    },
    capturedAtIso: nowIso,
  };
}
