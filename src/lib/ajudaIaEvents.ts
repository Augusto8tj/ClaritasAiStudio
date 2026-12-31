// /src/lib/ajudaIaEvents.ts
// Ponte de eventos leves no navegador para abrir a Ajuda IA Claritas unificada
// a partir de qualquer tela e notificar atualizações de dados financeiros.

export type AjudaIaWidgetTab = 'chat' | 'copiloto' | 'roteiros' | 'mercado';

export interface OpenAjudaIaOptions {
  tab?: AjudaIaWidgetTab;
  prefill?: string;
  autoSend?: boolean;
  startVoice?: boolean;
}

export interface FinancialDataUpdatedDetail {
  kind: 'transaction' | 'goal' | 'budget';
  summary?: string;
}

export const AJUDA_IA_OPEN_EVENT = 'claritas:open-ajuda-ia';
export const FINANCIAL_DATA_UPDATED_EVENT = 'claritas:financial-data-updated';

export function openAjudaIa(options: OpenAjudaIaOptions = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenAjudaIaOptions>(AJUDA_IA_OPEN_EVENT, { detail: options }));
}

export function notifyFinancialDataUpdated(detail: FinancialDataUpdatedDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<FinancialDataUpdatedDetail>(FINANCIAL_DATA_UPDATED_EVENT, { detail })
  );
}
