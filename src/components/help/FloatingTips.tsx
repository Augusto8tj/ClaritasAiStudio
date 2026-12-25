// /src/components/help/FloatingTips.tsx
// Overlay de Tour Guiado Interativo e Roteirizado (spotlight + balão explicativo posicionado),
// com navegação automática entre rotas, dicas de calibração, narração em áudio por passo
// e rolagem suave até [data-tip="alvoId"].
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  MessageSquare,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { GuidedTourStep } from '@/lib/ajudaIaTypes';

interface FloatingTipsProps {
  steps: GuidedTourStep[];
  activeIndex: number;
  onStepChange: (index: number) => void;
  onClose: () => void;
  tourTitle?: string;
  autoSpeak?: boolean;
  onToggleAutoSpeak?: () => void;
  onSpeakStep?: (text: string, stepKey: string) => void;
  speakingId?: string | null;
  onAskAboutStep?: (step: GuidedTourStep) => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const CARD_WIDTH = 368;
const CARD_ESTIMATED_HEIGHT = 275;
const VIEWPORT_MARGIN = 12;
const SPOTLIGHT_PADDING = 6;

function findTipElement(alvoId: string): HTMLElement | null {
  if (typeof document === 'undefined' || !alvoId) return null;
  try {
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(alvoId)
        : alvoId.replace(/["\\]/g, '\\$&');
    const el = document.querySelector<HTMLElement>(`[data-tip="${escaped}"]`);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return el;
  } catch {
    return null;
  }
}

function buildStepNarration(step: GuidedTourStep, index: number, total: number): string {
  const parts = [`Passo ${index + 1} de ${total}: ${step.titulo}.`, step.descricao];
  if (step.dicaCalibracao) parts.push(`Dica de calibração: ${step.dicaCalibracao}`);
  if (step.acaoEsperada) parts.push(`Ação sugerida: ${step.acaoEsperada}`);
  return parts.join(' ');
}

export function FloatingTips({
  steps,
  activeIndex,
  onStepChange,
  onClose,
  tourTitle,
  autoSpeak = false,
  onToggleAutoSpeak,
  onSpeakStep,
  speakingId,
  onAskAboutStep,
}: FloatingTipsProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [targetMissing, setTargetMissing] = useState(false);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  const isActive = steps.length > 0 && activeIndex >= 0 && activeIndex < steps.length;
  const currentStep = isActive ? steps[activeIndex] : null;
  const stepVoiceKey = currentStep ? `tour-step-${activeIndex}-${currentStep.alvoId}` : '';

  const measureElement = useCallback((el: HTMLElement | null) => {
    if (!el || typeof window === 'undefined') {
      setTargetRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      setTargetRect(null);
      return;
    }
    setTargetRect({
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
    });
  }, []);

  // Sincroniza dimensões de viewport
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  // Narração automática opcional ao avançar passo
  useEffect(() => {
    if (!isActive || !currentStep || !autoSpeak || !onSpeakStep) return;
    const narration = buildStepNarration(currentStep, activeIndex, steps.length);
    const t = window.setTimeout(() => {
      onSpeakStep(narration, stepVoiceKey);
    }, 280);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, isActive, autoSpeak, stepVoiceKey]);

  // Atalhos de teclado durante o tour (Esc, Setas)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (activeIndex < steps.length - 1) onStepChange(activeIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (activeIndex > 0) onStepChange(activeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, activeIndex, steps.length, onStepChange, onClose]);

  // Navega para a rota necessária, busca o elemento [data-tip] e rola suavemente até ele
  useEffect(() => {
    if (!currentStep) {
      setTargetRect(null);
      setIsLocating(false);
      setTargetMissing(false);
      return;
    }

    let cancelled = false;
    let pollTimer: number | null = null;
    let settleTimers: number[] = [];
    let activeEl: HTMLElement | null = null;

    setTargetRect(null);
    setTargetMissing(false);
    setIsLocating(true);

    if (currentStep.rotaOuAba && currentStep.rotaOuAba !== pathname) {
      router.push(currentStep.rotaOuAba);
    }

    const updateCurrentMeasure = () => {
      if (cancelled) return;
      if (!activeEl || !document.contains(activeEl)) {
        activeEl = findTipElement(currentStep.alvoId);
      }
      measureElement(activeEl);
    };

    let attempts = 0;
    const maxAttempts = 28;

    const locate = () => {
      if (cancelled) return;
      const found = findTipElement(currentStep.alvoId);
      if (found) {
        activeEl = found;
        setIsLocating(false);
        setTargetMissing(false);
        try {
          found.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          if (found.getAttribute('role') === 'tab' && found.getAttribute('aria-selected') !== 'true') {
            found.focus({ preventScroll: true });
          }
        } catch {
          // ignore
        }
        measureElement(found);
        settleTimers = [
          window.setTimeout(updateCurrentMeasure, 180),
          window.setTimeout(updateCurrentMeasure, 420),
          window.setTimeout(updateCurrentMeasure, 750),
        ];
        return;
      }

      attempts += 1;
      if (attempts < maxAttempts) {
        pollTimer = window.setTimeout(locate, 120);
      } else {
        setIsLocating(false);
        setTargetMissing(true);
        setTargetRect(null);
      }
    };

    locate();

    window.addEventListener('scroll', updateCurrentMeasure, true);
    window.addEventListener('resize', updateCurrentMeasure);

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      settleTimers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener('scroll', updateCurrentMeasure, true);
      window.removeEventListener('resize', updateCurrentMeasure);
    };
  }, [currentStep, pathname, router, measureElement]);

  if (!isActive || !currentStep) return null;

  const isFirst = activeIndex === 0;
  const isLast = activeIndex === steps.length - 1;
  const isSpeakingThisStep = speakingId === stepVoiceKey;
  const cardWidth = Math.min(CARD_WIDTH, Math.max(264, viewport.width - VIEWPORT_MARGIN * 2));
  const bottomReserve = viewport.width < 768 ? 82 : VIEWPORT_MARGIN;

  let cardLeft = Math.round((viewport.width - cardWidth) / 2);
  let cardTop = Math.max(
    VIEWPORT_MARGIN,
    Math.round(viewport.height - CARD_ESTIMATED_HEIGHT - Math.max(28, bottomReserve))
  );

  if (targetRect) {
    const spaceBelow =
      viewport.height - bottomReserve - (targetRect.top + targetRect.height + SPOTLIGHT_PADDING);
    const spaceAbove = targetRect.top - SPOTLIGHT_PADDING;

    if (spaceBelow >= CARD_ESTIMATED_HEIGHT + 16) {
      cardTop = targetRect.top + targetRect.height + SPOTLIGHT_PADDING + 12;
    } else if (spaceAbove >= CARD_ESTIMATED_HEIGHT + 16) {
      cardTop = targetRect.top - SPOTLIGHT_PADDING - CARD_ESTIMATED_HEIGHT - 12;
    } else {
      cardTop = Math.max(
        VIEWPORT_MARGIN,
        Math.min(viewport.height - CARD_ESTIMATED_HEIGHT - bottomReserve, targetRect.top + 16)
      );
    }

    const idealLeft = targetRect.left + targetRect.width / 2 - cardWidth / 2;
    cardLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(viewport.width - cardWidth - VIEWPORT_MARGIN, idealLeft)
    );
  }

  return (
    <div data-claritas-help-root="true" aria-live="polite">
      {/* Camada de destaque (Spotlight ao redor do alvo ou véu suave) */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="fixed pointer-events-none z-[70] rounded-xl ring-2 ring-primary transition-all duration-200 ease-out"
          style={{
            top: Math.max(4, targetRect.top - SPOTLIGHT_PADDING),
            left: Math.max(4, targetRect.left - SPOTLIGHT_PADDING),
            width: Math.min(viewport.width - 8, targetRect.width + SPOTLIGHT_PADDING * 2),
            height: Math.min(viewport.height - 8, targetRect.height + SPOTLIGHT_PADDING * 2),
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.54)',
          }}
        >
          <div className="absolute inset-0 rounded-xl ring-4 ring-primary/30" />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[70] bg-slate-950/45 pointer-events-none transition-opacity"
        />
      )}

      {/* Balão flutuante com instruções, dica de calibração, narração e navegação do passo */}
      <div
        role="dialog"
        aria-label={`Tour guiado Claritas - Passo ${activeIndex + 1} de ${steps.length}`}
        className="fixed z-[75] rounded-xl border border-border bg-card text-card-foreground shadow-2xl p-4 transition-all duration-200 ease-out"
        style={{
          top: cardTop,
          left: cardLeft,
          width: cardWidth,
        }}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <Compass className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-primary tabular-nums truncate">
                Passo {activeIndex + 1} de {steps.length}
                {tourTitle ? ` · ${tourTitle}` : ''}
              </p>
              <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1">
                <MapPin className="h-3 w-3 shrink-0" />
                {currentStep.rotaOuAba}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {onSpeakStep && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() =>
                  onSpeakStep(
                    buildStepNarration(currentStep, activeIndex, steps.length),
                    stepVoiceKey
                  )
                }
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                title={isSpeakingThisStep ? 'Parar narração do passo' : 'Ouvir este passo'}
                aria-label={isSpeakingThisStep ? 'Parar narração do passo' : 'Ouvir este passo'}
              >
                {isSpeakingThisStep ? (
                  <VolumeX className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              aria-label="Fechar tour guiado"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <h4 className="font-headline text-sm font-semibold text-foreground leading-snug">
          {currentStep.titulo}
        </h4>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {currentStep.descricao}
        </p>

        {currentStep.dicaCalibracao && (
          <div className="mt-2.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-2 space-y-0.5">
            <p className="text-[11px] font-medium text-foreground flex items-center gap-1.5">
              <SlidersHorizontal className="h-3 w-3 text-primary shrink-0" />
              Calibração recomendada
            </p>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              {currentStep.dicaCalibracao}
            </p>
          </div>
        )}

        {currentStep.acaoEsperada && (
          <p className="mt-2 text-[11px] text-foreground/85">
            <span className="font-medium text-primary">Ação sugerida:</span>{' '}
            {currentStep.acaoEsperada}
          </p>
        )}

        {isLocating && (
          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-primary">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>Navegando e localizando o elemento na tela…</span>
          </div>
        )}

        {targetMissing && !isLocating && (
          <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              Este controle pode estar em outra aba interna ou recolhido no menu. Siga a descrição acima ou avance.
            </span>
          </div>
        )}

        {/* Indicador de progresso em segmentos */}
        {steps.length > 1 && (
          <div className="mt-3 flex items-center gap-1">
            {steps.map((s, idx) => (
              <button
                key={`${s.alvoId}-${idx}`}
                type="button"
                onClick={() => onStepChange(idx)}
                aria-label={`Ir para passo ${idx + 1}: ${s.titulo}`}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  idx === activeIndex
                    ? 'bg-primary'
                    : idx < activeIndex
                      ? 'bg-primary/45'
                      : 'bg-muted'
                }`}
              />
            ))}
          </div>
        )}

        {/* Rodapé secundário: Auto-narrar e Tirar dúvida */}
        {(onToggleAutoSpeak || onAskAboutStep) && (
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
            {onToggleAutoSpeak ? (
              <button
                type="button"
                onClick={onToggleAutoSpeak}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                  autoSpeak
                    ? 'bg-primary/12 text-primary font-medium'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                }`}
              >
                <Volume2 className="h-3 w-3" />
                <span>{autoSpeak ? 'Auto-voz ligada' : 'Ligar auto-voz'}</span>
              </button>
            ) : (
              <span />
            )}

            {onAskAboutStep && (
              <button
                type="button"
                onClick={() => onAskAboutStep(currentStep)}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary px-2 py-1 rounded-md hover:bg-muted/60 transition-colors whitespace-nowrap"
              >
                <MessageSquare className="h-3 w-3" />
                <span>Tirar dúvida deste passo</span>
              </button>
            )}
          </div>
        )}

        <div className="mt-2.5 flex items-center justify-between gap-2 pt-2.5 border-t border-border/70">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onStepChange(activeIndex - 1)}
            disabled={isFirst}
            className="h-8 px-2.5 text-xs whitespace-nowrap"
          >
            <ChevronLeft className="h-3.5 w-3.5 mr-1" />
            Anterior
          </Button>

          <div className="flex items-center gap-1.5">
            {!isLast && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                className="h-8 px-2.5 text-xs whitespace-nowrap"
              >
                Encerrar
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (isLast) {
                  onClose();
                } else {
                  onStepChange(activeIndex + 1);
                }
              }}
              className="h-8 px-3 text-xs whitespace-nowrap"
            >
              {isLast ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                  Concluir
                </>
              ) : (
                <>
                  Próximo
                  <ChevronRight className="h-3.5 w-3.5 ml-1" />
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
