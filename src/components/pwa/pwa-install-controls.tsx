// /src/components/pwa/pwa-install-controls.tsx
'use client';

import React, { useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useOnlineStatus, usePWAInstall } from '@/hooks/use-pwa-install';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, browserKind, isInIframe, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [justInstalled, setJustInstalled] = useState(false);

  // Suprime o botão automaticamente quando já está rodando como aplicativo instalado (standalone)
  if (isInstalled || justInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      setInstalling(true);
      try {
        const result = await install();
        if (result === 'accepted') {
          setJustInstalled(true);
        }
      } finally {
        setInstalling(false);
      }
      return;
    }
    setGuideOpen(true);
  };

  const buttonLabel = installing
    ? 'Instalando...'
    : isInstallable
      ? 'Instalar App'
      : 'Instalar';

  return (
    <>
      <Button
        type="button"
        variant={isInstallable ? 'default' : 'outline'}
        size="sm"
        onClick={handleClick}
        disabled={installing}
        data-tip="header-pwa-install"
        className="h-8 px-2.5 text-xs gap-1.5 whitespace-nowrap shrink-0"
        title="Instalar o Claritas como aplicativo no dispositivo"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">{buttonLabel}</span>
      </Button>

      <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-headline">
              <Smartphone className="h-5 w-5 text-primary shrink-0" />
              Instalar Claritas no seu dispositivo
            </DialogTitle>
            <DialogDescription>
              O Claritas é um aplicativo Web Progressivo (PWA) compatível com desktop e celular, abrindo em janela própria sem barra do navegador.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-sm text-foreground">
            {isInIframe && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                <strong>Dica de pré-visualização:</strong> navegadores não exibem o instalador automático dentro de um painel incorporado (iframe). Abra o endereço do Claritas diretamente em uma aba própria do navegador para liberar a instalação em 1 clique.
              </div>
            )}

            {browserKind === 'ios-safari' ? (
              <ol className="space-y-2.5 text-sm leading-relaxed list-decimal list-inside">
                <li>
                  Toque no botão <strong className="inline-flex items-center gap-1"><Share className="h-3.5 w-3.5 inline" /> Compartilhar</strong> na barra do Safari.
                </li>
                <li>
                  Role as opções para baixo e toque em <strong>Adicionar à Tela de Início</strong>.
                </li>
                <li>
                  Confirme tocando em <strong>Adicionar</strong> no canto superior direito.
                </li>
              </ol>
            ) : browserKind === 'macos-safari' ? (
              <ol className="space-y-2.5 text-sm leading-relaxed list-decimal list-inside">
                <li>
                  No menu superior do Safari, clique em <strong>Arquivo</strong> (ou no botão Compartilhar).
                </li>
                <li>
                  Selecione <strong>Adicionar ao Dock</strong> e confirme o nome <strong>Claritas</strong>.
                </li>
              </ol>
            ) : browserKind === 'firefox' ? (
              <ol className="space-y-2.5 text-sm leading-relaxed list-decimal list-inside">
                <li>
                  No <strong>Firefox Android</strong>, toque no menu (⋮) e selecione <strong>Instalar</strong> ou <strong>Adicionar à tela inicial</strong>.
                </li>
                <li>
                  No <strong>Firefox Desktop</strong>, use o ícone de instalação na barra de endereços (quando disponível) ou abra no Chrome/Edge para instalação nativa em 1 clique.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-sm leading-relaxed list-decimal list-inside">
                <li>
                  Clique no ícone de <strong>Instalar aplicativo</strong> na barra de endereços do navegador (Chrome, Edge, Brave ou Opera).
                </li>
                <li>
                  Ou abra o menu do navegador (⋮) e escolha <strong>Instalar Claritas</strong> / <strong>Adicionar à tela inicial</strong>.
                </li>
              </ol>
            )}

            <div className="flex items-center gap-2 pt-2 text-xs text-muted-foreground border-t border-border">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Ícone na tela inicial, tela cheia (standalone) e suporte a reconexão offline inclusos.</span>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setGuideOpen(false)}>
              Entendi
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-4 left-3 right-3 sm:right-auto sm:left-4 z-40 flex items-center gap-2 rounded-xl border border-amber-600/40 bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">Modo Offline — dados em cache ativos até reconectar.</span>
    </div>
  );
}
