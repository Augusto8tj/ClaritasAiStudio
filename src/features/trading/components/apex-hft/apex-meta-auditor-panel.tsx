// /src/features/trading/components/apex-hft/apex-meta-auditor-panel.tsx
'use client';

import React from 'react';
import {
  Activity,
  Brain,
  CheckCircle2,
  Download,
  Gauge,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { ApexMonitoredAssetState } from '@/features/trading/hooks/use-apex-hft-desk';
import type {
  ApexMetaAuditReport,
  ApexRegimeShiftType,
} from '@/features/trading/services/apex-meta-auditor';
import { APEX_DESK_VERSION } from '@/features/trading/services/apex-hft-engine';
import { cn } from '@/lib/utils';

interface ApexMetaAuditorPanelProps {
  assetStates: ApexMonitoredAssetState[];
  droughtRelaxationEnabled: boolean;
  onToggleDroughtRelaxation: (enabled: boolean) => void;
  metaAuditorAutoApply: boolean;
  onToggleMetaAuditorAutoApply: (enabled: boolean) => void;
  autoRotateDeadAssets: boolean;
  onToggleAutoRotateDeadAssets: (enabled: boolean) => void;
  latestMetaAudit: ApexMetaAuditReport | null;
  metaAuditHistory: ApexMetaAuditReport[];
  onRunMetaAuditNow: () => void;
  onExportUnifiedMasterReport: () => void;
  onFocusSymbol: (symbol: string) => void;
}

function getShiftLabel(type: ApexRegimeShiftType): string {
  switch (type) {
    case 'TREND_BREAKOUT':
      return 'Ruptura p/ Tendência';
    case 'REVERSION_FLIP':
      return 'Virada p/ Reversão';
    case 'VOL_REGIME_JUMP':
      return 'Salto de Volatilidade';
    case 'VOL_REGIME_COLLAPSE':
      return 'Colapso de Volatilidade';
    case 'EDGE_DECAY_FAST':
      return 'Queda Rápida de Edge';
    default:
      return 'Regime Estável';
  }
}

export function ApexMetaAuditorPanel({
  assetStates,
  droughtRelaxationEnabled,
  onToggleDroughtRelaxation,
  metaAuditorAutoApply,
  onToggleMetaAuditorAutoApply,
  autoRotateDeadAssets,
  onToggleAutoRotateDeadAssets,
  latestMetaAudit,
  metaAuditHistory,
  onRunMetaAuditNow,
  onExportUnifiedMasterReport,
  onFocusSymbol,
}: ApexMetaAuditorPanelProps) {
  const activeShiftsCount = assetStates.filter(
    (a) => a.regimeShift.severity === 'SHIFT_DETECTED'
  ).length;
  const relaxingAssetsCount = assetStates.filter(
    (a) => a.droughtRelaxation.factor > 0.05
  ).length;

  return (
    <section
      data-tip="apex-meta-auditor-panel"
      className="rounded-xl border border-border bg-card overflow-hidden"
    >
      {/* Cabeçalho do Meta-Auditor Autônomo */}
      <div className="p-4 sm:p-5 border-b border-border flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Brain className="h-4 w-4 text-primary shrink-0" />
            <h2 className="text-base font-semibold font-headline text-foreground">
              Meta-Auditor Autônomo &amp; Detector de Mudança de Regime
            </h2>
            <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-primary leading-none">
              {APEX_DESK_VERSION}
            </span>
            {latestMetaAudit && (
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 text-[11px] font-mono font-semibold tabular-nums',
                  latestMetaAudit.healthScore >= 70
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : latestMetaAudit.healthScore >= 45
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'bg-destructive/15 text-destructive'
                )}
              >
                Saúde {latestMetaAudit.healthScore}/100
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Banda fechada de elasticidade |Z| [1.98–2.38σ], teto rígido |OFI| ≤ 0.35, Dual-Regime validado no OOS profundo e auto-rodízio de ativos presos em ruído.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-xs cursor-pointer">
            <Switch
              checked={droughtRelaxationEnabled}
              onCheckedChange={onToggleDroughtRelaxation}
            />
            <span className="font-medium text-foreground whitespace-nowrap">
              Relaxamento Seca
            </span>
          </label>

          <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-xs cursor-pointer">
            <Switch
              checked={metaAuditorAutoApply}
              onCheckedChange={onToggleMetaAuditorAutoApply}
            />
            <span className="font-medium text-foreground whitespace-nowrap">
              Auto-Promover OOS
            </span>
          </label>

          <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-xs cursor-pointer">
            <Switch
              checked={autoRotateDeadAssets}
              onCheckedChange={onToggleAutoRotateDeadAssets}
            />
            <span className="font-medium text-foreground whitespace-nowrap">
              Auto-Rodízio Ruído
            </span>
          </label>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRunMetaAuditNow}
            className="h-9 gap-1.5 text-xs whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Meditar &amp; Auditar Agora
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={onExportUnifiedMasterReport}
            className="h-9 gap-1.5 text-xs whitespace-nowrap"
            title="Exporta 1 único JSON completo com Ledger, Autópsias, Estudos 70/30, Funil de Vetos, Mudanças de Regime e Meta-Auditor"
          >
            <Download className="h-3.5 w-3.5" />
            Relatório Mestre Unificado (.json)
          </Button>
        </div>
      </div>

      {/* Faixa 1: Estado de Regime Rápido & Relaxamento Progressivo por Ativo */}
      <div className="p-4 sm:p-5 border-b border-border space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <Gauge className="h-3.5 w-3.5 text-primary" />
            <span>Monitor de Microestrutura &amp; Paciência Adaptativa ({assetStates.length} ativos)</span>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-muted-foreground tabular-nums">
            <span>
              Quebras de Regime:{' '}
              <strong className={activeShiftsCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'}>
                {activeShiftsCount}
              </strong>
            </span>
            <span>
              Em Relaxamento:{' '}
              <strong className="text-foreground">{relaxingAssetsCount}</strong>
            </span>
            <span>
              Ciclos Auditados:{' '}
              <strong className="text-foreground">{metaAuditHistory.length}</strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {assetStates.map((st) => {
            const shift = st.regimeShift;
            const drought = st.droughtRelaxation;
            const relaxPct = Math.round(drought.factor * 100);
            const totalVetoes = Object.values(st.vetoCounts).reduce((s, n) => s + (n ?? 0), 0);

            return (
              <button
                key={`meta-card-${st.symbol}`}
                type="button"
                onClick={() => onFocusSymbol(st.symbol)}
                className={cn(
                  'text-left rounded-lg border p-3 transition-colors space-y-2 hover:bg-muted/40',
                  shift.severity === 'SHIFT_DETECTED'
                    ? 'border-amber-500/50 bg-amber-500/[0.06]'
                    : st.isFocused
                      ? 'border-primary/50 bg-primary/[0.04]'
                      : 'border-border bg-background/60'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-foreground truncate">
                    {st.symbol}
                  </span>
                  <span
                    className={cn(
                      'text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded leading-none',
                      shift.severity === 'SHIFT_DETECTED'
                        ? 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
                        : shift.severity === 'TRANSITION'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    )}
                  >
                    {shift.severity === 'SHIFT_DETECTED'
                      ? getShiftLabel(shift.shiftType)
                      : shift.severity === 'TRANSITION'
                        ? 'Transição'
                        : 'Estável'}
                  </span>
                </div>

                {/* Barra de Relaxamento Progressivo */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono tabular-nums">
                    <span>{drought.stageLabel}</span>
                    <span>
                      {relaxPct}% · {drought.idleSeconds}s
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all duration-300',
                        relaxPct === 0
                          ? 'bg-emerald-500'
                          : relaxPct < 75
                            ? 'bg-sky-500'
                            : 'bg-amber-500'
                      )}
                      style={{ width: `${Math.max(6, relaxPct)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground tabular-nums">
                  <span>
                    ΔVR4 {shift.metrics.deltaVr4 >= 0 ? '+' : ''}
                    {shift.metrics.deltaVr4.toFixed(2)} ·{' '}
                    {st.enabledStrategies.IMPULSE_CONTINUATION && st.enabledStrategies.SNAPBACK_REVERSION
                      ? 'Dual'
                      : st.enabledStrategies.IMPULSE_CONTINUATION
                        ? 'IMP'
                        : 'SB'}
                  </span>
                  <span>
                    {st.sessionTrades}t / {totalVetoes}v
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Faixa 2: Diagnóstico & Propostas Validadas da Última Meditação */}
      <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            <span>Síntese da Última Meta-Auditoria</span>
          </div>

          {latestMetaAudit ? (
            <div className="space-y-2.5 text-xs">
              <p className="text-foreground/90 leading-relaxed font-medium">
                {latestMetaAudit.summary}
              </p>
              <ul className="space-y-1.5 text-muted-foreground">
                {latestMetaAudit.keyFindings.map((finding, idx) => (
                  <li key={`finding-${idx}`} className="flex items-start gap-2 leading-snug">
                    <Activity className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
                    <span>{finding}</span>
                  </li>
                ))}
              </ul>

              {latestMetaAudit.starvationAlerts.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-2.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Alertas de Funil Estreito ({latestMetaAudit.starvationAlerts.length})</span>
                  </div>
                  {latestMetaAudit.starvationAlerts.slice(0, 3).map((al) => (
                    <p key={`starve-${al.symbol}`} className="text-[11px] text-muted-foreground leading-snug">
                      <strong className="font-mono text-foreground">{al.symbol}</strong>: {al.diagnosis}
                    </p>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground leading-relaxed">
              O Meta-Auditor dispara automaticamente a cada 4 trades reais, quando um ativo sofre quebra rápida
              de regime ou em caso de seca prolongada (&gt;90s sem entradas). Você também pode clicar em{' '}
              <strong className="text-foreground">Meditar &amp; Auditar Agora</strong> a qualquer momento.
            </p>
          )}
        </div>

        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-foreground">
              Propostas &amp; Auto-Ajustes Validados no OOS
            </span>
            {latestMetaAudit && (
              <span className="font-mono text-[11px] text-muted-foreground">
                {new Date(latestMetaAudit.timestamp).toLocaleTimeString()} · gatilho {latestMetaAudit.trigger}
              </span>
            )}
          </div>

          {latestMetaAudit && latestMetaAudit.proposals.length > 0 ? (
            <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
              {latestMetaAudit.proposals.map((prop) => (
                <div
                  key={prop.id}
                  className={cn(
                    'rounded-lg border p-2.5 text-xs space-y-1',
                    prop.status === 'APPLIED'
                      ? 'border-emerald-500/30 bg-emerald-500/[0.05]'
                      : prop.status === 'REJECTED_OOS'
                        ? 'border-border bg-muted/30 opacity-80'
                        : 'border-sky-500/30 bg-sky-500/[0.05]'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{prop.title}</span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded',
                        prop.status === 'APPLIED'
                          ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                          : prop.status === 'REJECTED_OOS'
                            ? 'bg-muted text-muted-foreground'
                            : 'bg-sky-500/20 text-sky-800 dark:text-sky-200'
                      )}
                    >
                      {prop.status === 'APPLIED' ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : prop.status === 'REJECTED_OOS' ? (
                        <XCircle className="h-3 w-3" />
                      ) : null}
                      {prop.status === 'APPLIED'
                        ? 'APLICADO'
                        : prop.status === 'REJECTED_OOS'
                          ? 'REJEITADO OOS'
                          : 'CONSULTIVO'}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{prop.evidence}</p>
                  {prop.validationSummary && (
                    <p className="text-[11px] font-mono text-foreground/80 leading-snug">
                      {prop.validationSummary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              {latestMetaAudit
                ? 'Nenhuma anomalia ou estrangulamento crítico exigiu intervenção neste ciclo — parâmetros atuais preservados.'
                : 'Aguardando primeiro ciclo de auditoria para listar hipóteses testadas e ajustes promovidos no OOS.'}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
