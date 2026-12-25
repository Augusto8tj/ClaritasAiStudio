// /src/lib/claritasLiveContext.ts
// Coletor leve e seguro do contexto ao vivo da tela/laboratório atual no navegador.
// Detecta símbolo ativo da corretora, botões visíveis, parâmetros, alertas e alvos [data-tip].
// Nunca lê senhas, tokens ou campos privados, e aplica redação automática de privacidade.
'use client';

import { findScreenCatalogItem } from './claritasHelpCatalog';
import { redactSensitiveText } from './privacyRedactor';

export interface LiveScreenContext {
  route: string;
  activeSection: string;
  screenTitle: string;
  stage: string;
  screenSummary: string;
  focusedSymbol?: string;
  activeTabs: string[];
  visibleHeadings: string[];
  visibleButtons: string[];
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

function isSensitiveInput(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): boolean {
  if (el instanceof HTMLInputElement) {
    const t = (el.type || '').toLowerCase();
    if (t === 'password' || t === 'hidden' || t === 'file') return true;
  }
  const combined = `${el.name || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`.toLowerCase();
  return /(key|token|secret|senha|password|cpf|cnpj|email|auth|bearer|credential)/.test(combined);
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
      visibleHeadings: [],
      visibleButtons: [],
      visibleMetricsAndControls: [],
      visibleAlerts: [],
      visibleTipIds: [],
      viewport: { width: 1440, height: 900, isMobile: false },
      capturedAtIso: nowIso,
    };
  }

  const mainRoot = document.querySelector('main') || document.body;
  const focusedSymbol = detectFocusedSymbolInDom();

  // 1. Abas ativas visíveis
  const activeTabs: string[] = [];
  mainRoot.querySelectorAll('[role="tab"][data-state="active"], [role="tab"][aria-selected="true"]').forEach((tab) => {
    if (isInsideHelpWidget(tab)) return;
    const txt = cleanText(tab.textContent, 80);
    if (txt && !activeTabs.includes(txt)) activeTabs.push(txt);
  });

  // 2. Títulos visíveis (h1..h3)
  const visibleHeadings: string[] = [];
  mainRoot.querySelectorAll('h1, h2, h3').forEach((h) => {
    if (isInsideHelpWidget(h) || visibleHeadings.length >= 12) return;
    const txt = cleanText(h.textContent, 90);
    if (txt && !visibleHeadings.includes(txt)) visibleHeadings.push(txt);
  });

  // 3. Botões principais visíveis na página (para a IA conhecer exatamente os controles na tela)
  const visibleButtons: string[] = [];
  mainRoot.querySelectorAll('button, [role="switch"]').forEach((btn) => {
    if (isInsideHelpWidget(btn) || visibleButtons.length >= 22) return;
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

  // 5. Parâmetros selecionados e métricas leves visíveis (sem dados sensíveis)
  const visibleMetricsAndControls: string[] = [];
  mainRoot.querySelectorAll('select, input, [role="radiogroup"] [data-state="on"]').forEach((el) => {
    if (isInsideHelpWidget(el) || visibleMetricsAndControls.length >= 16) return;
    if (el instanceof HTMLSelectElement) {
      if (isSensitiveInput(el)) return;
      const selectedLabel = el.options[el.selectedIndex]?.text || el.value;
      const label =
        el.getAttribute('aria-label') ||
        (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : '') ||
        el.name ||
        'Seletor';
      const item = cleanText(`${cleanText(label, 35)}: ${cleanText(selectedLabel, 45)}`, 90);
      if (item && !visibleMetricsAndControls.includes(item)) visibleMetricsAndControls.push(item);
    } else if (el instanceof HTMLInputElement) {
      if (isSensitiveInput(el)) return;
      if (el.type === 'checkbox' || el.type === 'radio') {
        if (!el.checked) return;
        const label =
          (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : '') ||
          el.getAttribute('aria-label');
        const item = cleanText(`Marcado: ${cleanText(label, 60)}`, 80);
        if (item && !visibleMetricsAndControls.includes(item)) visibleMetricsAndControls.push(item);
      } else if (el.value && el.value.length <= 40) {
        const label =
          (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : '') ||
          el.getAttribute('aria-label') ||
          el.placeholder;
        if (label) {
          const item = cleanText(`${cleanText(label, 35)}=${cleanText(el.value, 35)}`, 80);
          if (item && !visibleMetricsAndControls.includes(item)) visibleMetricsAndControls.push(item);
        }
      }
    } else {
      const txt = cleanText(el.textContent, 30);
      if (txt) {
        const item = `Toggle ativo: ${txt}`;
        if (!visibleMetricsAndControls.includes(item)) visibleMetricsAndControls.push(item);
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
    'trader-v2-header',
    'forex-config-generate',
    'analysis-chart',
    'budget-overview',
    'portfolio-positions',
    'audit-filters',
    'status-services',
  ]);
  mainRoot.querySelectorAll('[data-tip]').forEach((el) => {
    if (isInsideHelpWidget(el) || visibleMetricsAndControls.length >= 26) return;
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
    if (isInsideHelpWidget(el) || visibleMetricsAndControls.length >= 32) return;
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
    visibleHeadings,
    visibleButtons,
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
