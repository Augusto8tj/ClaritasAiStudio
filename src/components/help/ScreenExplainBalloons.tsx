// /src/components/help/ScreenExplainBalloons.tsx
// Modo "Balões Explicativos": inspeciona todos os elementos [data-tip] visíveis na tela atual,
// posiciona marcadores interativos numerados sobre cada botão/seção e abre balões explicativos
// com função, dica de calibração, narração em áudio e pergunta direta à Claritas.
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  MessageSquare,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { findTipAnchorById, type HelpTipAnchor } from '@/lib/claritasHelpCatalog';

interface PositionedPin {
  id: string;
  index: number;
  top: number;
  left: number;
  rect: { top: number; left: number; width: number; height: number };
  anchor: HelpTipAnchor;
}

interface ScreenExplainBalloonsProps {
  active: boolean;
  pathname: string;
  screenTitle: string;
  onClose: () => void;
  onAskClaritas: (prompt: string) => void;
  onStartFullTour: () => void;
  onSpeakText: (text: string, id: string) => void;
  speakingId: string | null;
}

const BALLOON_WIDTH = 340;
const BALLOON_EST_HEIGHT = 240;
const MARGIN = 12;

function humanizeTipId(id: string): string {
  return id
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function ScreenExplainBalloons({
  active,
  pathname,
  screenTitle,
  onClose,
  onAskClaritas,
  onStartFullTour,
  onSpeakText,
  speakingId,
}: ScreenExplainBalloonsProps) {
  const [pins, setPins] = useState<PositionedPin[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  const scanVisibleAnchors = useCallback(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setViewport({ width: vw, height: vh });

    const seen = new Set<string>();
    const found: PositionedPin[] = [];

    document.querySelectorAll<HTMLElement>('[data-tip]').forEach((el) => {
      if (el.closest('[data-claritas-help-root="true"]')) return;
      const id = el.getAttribute('data-tip')?.trim();
      if (!id || seen.has(id)) return;
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) return;
      // Mantém apenas elementos dentro ou próximos à área visível
      if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) return;

      seen.add(id);
      const catalogAnchor = findTipAnchorById(id, pathname);
      const anchor: HelpTipAnchor = catalogAnchor || {
        alvoId: id,
        label: humanizeTipId(id),
        description: 'Controle interativo desta tela do Claritas.',
      };

      const pinTop = Math.max(10, Math.min(vh - 38, r.top + 6));
      const pinLeft = Math.max(10, Math.min(vw - 38, r.right - 26));

      found.push({
        id,
        index: found.length + 1,
        top: Math.round(pinTop),
        left: Math.round(pinLeft),
        rect: { top: r.top, left: r.left, width: r.width, height: r.height },
        anchor,
      });
    });

    setPins(found);
    setSelectedId((prev) => (prev && found.some((p) => p.id === prev) ? prev : found[0]?.id ?? null));
  }, [pathname]);

  useEffect(() => {
    if (!active) {
      setPins([]);
      setSelectedId(null);
      return;
    }
    scanVisibleAnchors();
    const timer = window.setTimeout(scanVisibleAnchors, 250);
    window.addEventListener('scroll', scanVisibleAnchors, true);
    window.addEventListener('resize', scanVisibleAnchors);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', scanVisibleAnchors, true);
      window.removeEventListener('resize', scanVisibleAnchors);
    };
  }, [active, pathname, scanVisibleAnchors]);

  // Atalhos de teclado: Esc fecha, setas navegam pelos balões
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (pins.length > 1 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        const currIdx = pins.findIndex((p) => p.id === selectedId);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = (currIdx + delta + pins.length) % pins.length;
        setSelectedId(pins[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onClose, pins, selectedId]);

  if (!active) return null;

  const selectedPin = pins.find((p) => p.id === selectedId) || null;
  const selectedIdx = selectedPin ? pins.findIndex((p) => p.id === selectedPin.id) : -1;

  // Calcula posição segura do balão explicativo selecionado
  const cardWidth = Math.min(BALLOON_WIDTH, Math.max(264, viewport.width - MARGIN * 2));
  let cardLeft = Math.round((viewport.width - cardWidth) / 2);
  let cardTop = Math.max(64, viewport.height - BALLOON_EST_HEIGHT - 24);

  if (selectedPin) {
    const r = selectedPin.rect;
    const bottomReserve = viewport.width < 768 ? 84 : MARGIN;
    const spaceBelow = viewport.height - bottomReserve - (r.top + r.height);
    const spaceAbove = r.top - 64;

    if (spaceBelow >= BALLOON_EST_HEIGHT + 16) {
      cardTop = Math.round(r.top + r.height + 12);
    } else if (spaceAbove >= BALLOON_EST_HEIGHT + 16) {
      cardTop = Math.round(r.top - BALLOON_EST_HEIGHT - 12);
    } else {
      cardTop = Math.max(
        64,
        Math.min(viewport.height - BALLOON_EST_HEIGHT - bottomReserve, Math.round(r.top + 14))
      );
    }
    const idealLeft = r.left + r.width / 2 - cardWidth / 2;
    cardLeft = Math.round(
      Math.max(MARGIN, Math.min(viewport.width - cardWidth - MARGIN, idealLeft))
    );
  }

  const balloonSpeechId = selectedPin ? `balloon-${selectedPin.id}` : '';
  const isSpeakingSelected = Boolean(selectedPin && speakingId === balloonSpeechId);

  return (
    <div data-claritas-help-root="true" aria-live="polite">
      {/* Barra superior compacta do modo Balões Explicativos */}
      <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[68] flex items-center gap-2 rounded-xl border border-border bg-card/95 backdrop-blur px-3 py-1.5 shadow-lg max-w-[calc(100vw-24px)]">
        <span className="text-xs font-medium text-foreground whitespace-nowrap truncate">
          Balões Explicativos · {screenTitle}
        </span>
        <span className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap hidden sm:inline">
          ({pins.length} {pins.length === 1 ? 'controle' : 'controles'})
        </span>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            onClose();
            onStartFullTour();
          }}
          className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
        >
          <Compass className="h-3 w-3 mr-1" />
          Tour Guiado
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onClose}
          className="h-7 px-2 text-[11px] whitespace-nowrap shrink-0"
          aria-label="Sair dos Balões Explicativos"
        >
          <X className="h-3.5 w-3.5 mr-1" />
          Sair
        </Button>
      </div>

      {/* Destaque suave no elemento selecionado */}
      {selectedPin && (
        <div
          aria-hidden="true"
          className="fixed z-[64] pointer-events-none rounded-xl ring-2 ring-primary bg-primary/5 transition-all duration-150"
          style={{
            top: Math.max(4, selectedPin.rect.top - 4),
            left: Math.max(4, selectedPin.rect.left - 4),
            width: Math.min(viewport.width - 8, selectedPin.rect.width + 8),
            height: Math.min(viewport.height - 8, selectedPin.rect.height + 8),
          }}
        />
      )}

      {/* Marcadores numerados sobre cada controle [data-tip] visível */}
      {pins.map((pin) => {
        const isSelected = pin.id === selectedId;
        return (
          <button
            key={pin.id}
            type="button"
            onClick={() => setSelectedId(pin.id)}
            style={{ top: pin.top, left: pin.left }}
            aria-label={`Explicar ${pin.anchor.label}`}
            title={`Explicar: ${pin.anchor.label}`}
            className={`fixed z-[66] h-7 min-w-[28px] px-1.5 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center shadow-md border transition-transform ${
              isSelected
                ? 'bg-primary text-primary-foreground border-primary scale-110 ring-4 ring-primary/25'
                : 'bg-card text-foreground border-primary/50 hover:bg-primary hover:text-primary-foreground'
            }`}
          >
            {pin.index}
          </button>
        );
      })}

      {/* Balão Explicativo ancorado ao controle selecionado */}
      {selectedPin && (
        <div
          role="dialog"
          aria-label={`Balão explicativo: ${selectedPin.anchor.label}`}
          style={{ top: cardTop, left: cardLeft, width: cardWidth }}
          className="fixed z-[69] rounded-xl border border-border bg-card text-card-foreground shadow-2xl p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-primary tabular-nums">
                Controle {selectedPin.index} de {pins.length}
              </p>
              <h4 className="font-headline text-sm font-semibold text-foreground leading-snug">
                {selectedPin.anchor.label}
              </h4>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                title={isSpeakingSelected ? 'Parar leitura' : 'Ouvir explicação'}
                aria-label={isSpeakingSelected ? 'Parar leitura' : 'Ouvir explicação'}
                onClick={() => {
                  const fullSpoken = `${selectedPin.anchor.label}. ${selectedPin.anchor.description}${
                    selectedPin.anchor.howToCalibrate
                      ? ` Dica de calibração: ${selectedPin.anchor.howToCalibrate}`
                      : ''
                  }`;
                  onSpeakText(fullSpoken, balloonSpeechId);
                }}
              >
                {isSpeakingSelected ? (
                  <VolumeX className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                onClick={onClose}
                aria-label="Fechar balão explicativo"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            {selectedPin.anchor.description}
          </p>

          {selectedPin.anchor.howToCalibrate && (
            <div className="rounded-lg border border-border/80 bg-muted/40 px-2.5 py-2 space-y-0.5">
              <p className="text-[11px] font-medium text-foreground flex items-center gap-1.5">
                <SlidersHorizontal className="h-3 w-3 text-primary shrink-0" />
                Como calibrar melhor
              </p>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                {selectedPin.anchor.howToCalibrate}
              </p>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/70">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant="outline"
                disabled={pins.length <= 1}
                onClick={() => {
                  const prev = (selectedIdx - 1 + pins.length) % pins.length;
                  setSelectedId(pins[prev].id);
                }}
                className="h-7 w-7"
                aria-label="Controle anterior"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="outline"
                disabled={pins.length <= 1}
                onClick={() => {
                  const next = (selectedIdx + 1) % pins.length;
                  setSelectedId(pins[next].id);
                }}
                className="h-7 w-7"
                aria-label="Próximo controle"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>

            <Button
              type="button"
              size="sm"
              onClick={() => {
                onClose();
                onAskClaritas(
                  `Explique em detalhes o controle "${selectedPin.anchor.label}" (${selectedPin.id}) aqui na tela ${screenTitle} e me dê a calibração ideal considerando o mercado atual da Deriv.`
                );
              }}
              className="h-7 px-2.5 text-[11px] whitespace-nowrap"
            >
              <MessageSquare className="h-3 w-3 mr-1" />
              Perguntar à Claritas
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
