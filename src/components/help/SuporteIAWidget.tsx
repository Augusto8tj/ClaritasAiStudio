// /src/components/help/SuporteIAWidget.tsx
// Copiloto Flutuante e Contextual do Claritas alimentado via backend NVIDIA NIM (/api/ajuda-ia).
// Botão e janela livremente arrastáveis (mouse e toque via Pointer Events, clamp na viewport,
// persistência em localStorage, diagnóstico da tela ao vivo, Ctrl+V de prints e Tour Guiado).
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  Compass,
  Copy,
  GripHorizontal,
  ImagePlus,
  Loader2,
  MapPin,
  RotateCcw,
  ScanSearch,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  findScreenCatalogItem,
  type HelpQuickSuggestion,
  type SuggestionTheme,
} from '@/lib/claritasHelpCatalog';
import { collectLiveScreenContext } from '@/lib/claritasLiveContext';
import { redactSensitiveText } from '@/lib/privacyRedactor';
import {
  parseAjudaIaLlmOutput,
  type AjudaIaHistoryItem,
  type AjudaIaResponsePayload,
  type AjudaIaStatusPayload,
  type GuidedTourStep,
} from '@/lib/ajudaIaTypes';
import { HelpMarkdown } from './HelpMarkdown';
import { FloatingTips } from './FloatingTips';

interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  route?: string;
  hasImage?: boolean;
  passosGuiados?: GuidedTourStep[];
  visionNotice?: string;
  redactedCount?: number;
  model?: string;
}

interface Point {
  x: number;
  y: number;
}

const STORAGE_KEY_HISTORY = 'claritas_help_history_v1';
const STORAGE_KEY_BTN_POS = 'claritas_help_btn_pos_v1';
const STORAGE_KEY_WIN_POS = 'claritas_help_win_pos_v1';

const MAX_STORED_MESSAGES = 30;
const DRAG_THRESHOLD_PX = 5;
const VIEWPORT_MARGIN = 12;
const BTN_EST_WIDTH = 132;
const BTN_EST_HEIGHT = 44;

const THEME_TABS: Array<{ id: SuggestionTheme; label: string }> = [
  { id: 'uso', label: 'Uso' },
  { id: 'metricas', label: 'Métricas' },
  { id: 'estrategias', label: 'Estratégias' },
  { id: 'risco', label: 'Risco' },
];

const GLOBAL_FALLBACK_SUGGESTIONS: Record<SuggestionTheme, HelpQuickSuggestion[]> = {
  uso: [
    {
      theme: 'uso',
      label: 'Como navegar entre os laboratórios?',
      prompt: 'Qual a ordem recomendada para usar os laboratórios do Claritas (Forex Lab, Backtesting, Crypto Lab V4 e Deriv)?',
    },
  ],
  metricas: [
    {
      theme: 'metricas',
      label: 'Explicar Holm, IC Wilson e EV',
      prompt: 'Como interpretar p_adj (Holm), IC Wilson 95%, Walk-Forward e Expectativa Matemática (EV) no Claritas?',
    },
  ],
  estrategias: [
    {
      theme: 'estrategias',
      label: 'Qual laboratório combina com meu perfil?',
      prompt: 'Me ajude a escolher e comparar as estratégias disponíveis entre Backtesting, Forex Lab, Crypto V4 e Deriv Multipliers/Accumulators.',
    },
  ],
  risco: [
    {
      theme: 'risco',
      label: 'Dimensionar banca com segurança',
      prompt: 'Como definir stake, stop-loss diário e Kelly Fracionado sem comprometer minhas metas financeiras no Claritas?',
    },
  ],
};

function getBottomReserve(vw: number): number {
  return vw < 768 ? 78 : VIEWPORT_MARGIN;
}

function clampPoint(
  x: number,
  y: number,
  elWidth: number,
  elHeight: number,
  vw: number,
  vh: number
): Point {
  const bottomReserve = getBottomReserve(vw);
  const maxX = Math.max(VIEWPORT_MARGIN, vw - elWidth - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, vh - elHeight - bottomReserve);
  return {
    x: Math.round(Math.min(maxX, Math.max(VIEWPORT_MARGIN, x))),
    y: Math.round(Math.min(maxY, Math.max(VIEWPORT_MARGIN, y))),
  };
}

function getWindowDimensions(vw: number, vh: number) {
  const isMobile = vw < 768;
  const width = isMobile
    ? Math.max(296, vw - 16)
    : Math.min(436, Math.max(296, vw - 16));
  const maxHeight = isMobile ? vh - 96 : vh - 28;
  const height = Math.min(640, Math.max(340, maxHeight));
  return { width, height };
}

function readStoredPoint(key: string): Point | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Point>;
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number' && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStoredPoint(key: string, pt: Point | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!pt) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(pt));
    }
  } catch {
    // ignore storage quota errors
  }
}

async function compressImageFileToJpeg(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagem não suportado.'));
      img.onload = () => {
        const maxSide = 1280;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const scale = maxSide / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao inicializar compressão da imagem.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        if (dataUrl.length > 1_750_000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.58);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function SuporteIAWidget() {
  const pathname = usePathname() || '/';
  const catalog = useMemo(() => findScreenCatalogItem(pathname), [pathname]);

  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  // Posições persistidas e sempre limitadas à viewport
  const [btnPos, setBtnPos] = useState<Point>({ x: 1120, y: 730 });
  const [winPos, setWinPos] = useState<Point>({ x: 820, y: 140 });

  // Estado do servidor NVIDIA NIM
  const [status, setStatus] = useState<AjudaIaStatusPayload | null>(null);

  // Conversa e entrada
  const [messages, setMessages] = useState<StoredChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sugestões contextuais agrupadas por tema
  const [activeTheme, setActiveTheme] = useState<SuggestionTheme>('uso');
  const [showSuggestions, setShowSuggestions] = useState(true);

  // Estado do Tour Guiado (FloatingTips)
  const [tourSteps, setTourSteps] = useState<GuidedTourStep[]>([]);
  const [tourIndex, setTourIndex] = useState<number>(-1);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Refs de controle de arraste (distinguindo clique de drag > 5px)
  const btnDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  const winDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  // Inicializa posições, histórico e status do backend no cliente
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setViewport({ width: vw, height: vh });

    const bottomPad = vw < 768 ? 82 : 20;
    const defaultBtn = clampPoint(vw - BTN_EST_WIDTH - 16, vh - BTN_EST_HEIGHT - bottomPad, BTN_EST_WIDTH, BTN_EST_HEIGHT, vw, vh);
    const savedBtn = readStoredPoint(STORAGE_KEY_BTN_POS);
    setBtnPos(
      savedBtn
        ? clampPoint(savedBtn.x, savedBtn.y, BTN_EST_WIDTH, BTN_EST_HEIGHT, vw, vh)
        : defaultBtn
    );

    const dims = getWindowDimensions(vw, vh);
    const defaultWin = clampPoint(vw - dims.width - (vw < 768 ? 8 : 20), vh - dims.height - bottomPad, dims.width, dims.height, vw, vh);
    const savedWin = readStoredPoint(STORAGE_KEY_WIN_POS);
    setWinPos(
      savedWin
        ? clampPoint(savedWin.x, savedWin.y, dims.width, dims.height, vw, vh)
        : defaultWin
    );

    try {
      const rawHistory = window.localStorage.getItem(STORAGE_KEY_HISTORY);
      if (rawHistory) {
        const parsed = JSON.parse(rawHistory);
        if (Array.isArray(parsed)) {
          const valid = parsed
            .filter(
              (m): m is StoredChatMessage =>
                Boolean(m) &&
                typeof m.id === 'string' &&
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.content === 'string'
            )
            .map((m) => {
              if (m.role === 'assistant' && m.content.includes('"resposta"')) {
                const repaired = parseAjudaIaLlmOutput(m.content);
                return {
                  ...m,
                  content: repaired.resposta,
                  passosGuiados:
                    repaired.passosGuiados.length > 0 ? repaired.passosGuiados : m.passosGuiados,
                };
              }
              return m;
            });
          setMessages(valid.slice(-MAX_STORED_MESSAGES));
          if (valid.length > 0) setShowSuggestions(false);
        }
      }
    } catch {
      // ignore invalid history
    }

    setMounted(true);

    // Consulta status do backend NVIDIA NIM sem expor segredos
    fetch('/api/ajuda-ia/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AjudaIaStatusPayload | null) => {
        if (data && typeof data.configured === 'boolean') {
          setStatus(data);
        }
      })
      .catch(() => {
        // Silencioso no boot; erro será detalhado se o usuário enviar uma pergunta
      });
  }, []);

  // Re-clamp automático ao redimensionar a tela
  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;
    const handleResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ width: vw, height: vh });

      const btnW = btnRef.current?.offsetWidth || BTN_EST_WIDTH;
      const btnH = btnRef.current?.offsetHeight || BTN_EST_HEIGHT;
      setBtnPos((prev) => clampPoint(prev.x, prev.y, btnW, btnH, vw, vh));

      const dims = getWindowDimensions(vw, vh);
      setWinPos((prev) => clampPoint(prev.x, prev.y, dims.width, dims.height, vw, vh));
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mounted]);

  // Persiste histórico no localStorage (somente texto + passos, nunca base64 de imagem)
  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY_HISTORY,
        JSON.stringify(messages.slice(-MAX_STORED_MESSAGES))
      );
    } catch {
      // ignore storage quota errors
    }
  }, [messages, mounted]);

  // Auto-scroll para a mensagem mais recente
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, isSending, isOpen]);

  // Sugestões contextuais agrupadas por tema (tela atual + fallback inteligente)
  const themeSuggestions = useMemo(() => {
    const screenMatches = catalog.quickSuggestions.filter((s) => s.theme === activeTheme);
    const fallbacks = GLOBAL_FALLBACK_SUGGESTIONS[activeTheme] || [];
    const merged = [...screenMatches];
    for (const fb of fallbacks) {
      if (merged.length >= 3) break;
      if (!merged.some((item) => item.label === fb.label)) {
        merged.push(fb);
      }
    }
    return merged;
  }, [catalog, activeTheme]);

  // Restaura posição padrão do botão e da janela
  const handleResetPositions = useCallback(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : viewport.width;
    const vh = typeof window !== 'undefined' ? window.innerHeight : viewport.height;
    const btnW = btnRef.current?.offsetWidth || BTN_EST_WIDTH;
    const btnH = btnRef.current?.offsetHeight || BTN_EST_HEIGHT;
    const dims = getWindowDimensions(vw, vh);

    const bottomPad = vw < 768 ? 82 : 20;
    const defBtn = clampPoint(vw - btnW - 16, vh - btnH - bottomPad, btnW, btnH, vw, vh);
    const defWin = clampPoint(vw - dims.width - (vw < 768 ? 8 : 20), vh - dims.height - bottomPad, dims.width, dims.height, vw, vh);

    setBtnPos(defBtn);
    setWinPos(defWin);
    writeStoredPoint(STORAGE_KEY_BTN_POS, null);
    writeStoredPoint(STORAGE_KEY_WIN_POS, null);
  }, [viewport.width, viewport.height]);

  // --- Pointer Events: Botão Flutuante ---
  const onBtnPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    btnDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: btnPos.x,
      origY: btnPos.y,
      lastX: btnPos.x,
      lastY: btnPos.y,
      moved: false,
    };
  };

  const onBtnPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = btnDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      drag.moved = true;
    }
    if (drag.moved) {
      const btnW = btnRef.current?.offsetWidth || BTN_EST_WIDTH;
      const btnH = btnRef.current?.offsetHeight || BTN_EST_HEIGHT;
      const next = clampPoint(
        drag.origX + dx,
        drag.origY + dy,
        btnW,
        btnH,
        window.innerWidth,
        window.innerHeight
      );
      drag.lastX = next.x;
      drag.lastY = next.y;
      setBtnPos(next);
    }
  };

  const onBtnPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = btnDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    btnDragRef.current = null;
    if (drag.moved) {
      writeStoredPoint(STORAGE_KEY_BTN_POS, { x: drag.lastX, y: drag.lastY });
    } else {
      // Clique limpo (<= 5px): abre janela garantindo clamp na viewport atual
      const dims = getWindowDimensions(window.innerWidth, window.innerHeight);
      setWinPos((prev) =>
        clampPoint(prev.x, prev.y, dims.width, dims.height, window.innerWidth, window.innerHeight)
      );
      setIsOpen(true);
    }
  };

  // --- Pointer Events: Cabeçalho da Janela ---
  const onWinHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-drag-ignore="true"], button, a, input, textarea')) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    winDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: winPos.x,
      origY: winPos.y,
      lastX: winPos.x,
      lastY: winPos.y,
      moved: false,
    };
  };

  const onWinHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = winDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      drag.moved = true;
    }
    if (drag.moved) {
      const dims = getWindowDimensions(window.innerWidth, window.innerHeight);
      const next = clampPoint(
        drag.origX + dx,
        drag.origY + dy,
        dims.width,
        dims.height,
        window.innerWidth,
        window.innerHeight
      );
      drag.lastX = next.x;
      drag.lastY = next.y;
      setWinPos(next);
    }
  };

  const onWinHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = winDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    winDragRef.current = null;
    if (drag.moved) {
      writeStoredPoint(STORAGE_KEY_WIN_POS, { x: drag.lastX, y: drag.lastY });
    }
  };

  // --- Anexar / Colar Print (Ctrl+V) ---
  const handleImageBlob = useCallback(async (blob: Blob) => {
    setErrorBanner(null);
    try {
      const jpegDataUrl = await compressImageFileToJpeg(blob);
      setAttachedImage(jpegDataUrl);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Não foi possível processar a imagem.'
      );
    }
  }, []);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void handleImageBlob(blob);
          }
          break;
        }
      }
    },
    [handleImageBlob]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && file.type.startsWith('image/')) {
      void handleImageBlob(file);
    }
    e.target.value = '';
  };

  // --- Envio para /api/ajuda-ia ---
  const sendQuery = useCallback(
    async (rawPrompt: string, options?: { includeAttachedImage?: boolean }) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed || isSending) return;

      setErrorBanner(null);
      setShowSuggestions(false);

      // Proteção de privacidade client-side (além da redação server-side)
      const clientRedaction = redactSensitiveText(trimmed);
      const safeText = clientRedaction.sanitized;
      const imageToSend = options?.includeAttachedImage !== false ? attachedImage : null;

      const userMsg: StoredChatMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'user',
        content: safeText,
        createdAt: new Date().toISOString(),
        route: pathname,
        hasImage: Boolean(imageToSend),
      };

      const historyPayload: AjudaIaHistoryItem[] = messages
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMsg].slice(-MAX_STORED_MESSAGES));
      setInputText('');
      if (options?.includeAttachedImage !== false) {
        setAttachedImage(null);
      }
      setIsSending(true);

      try {
        const liveContext = collectLiveScreenContext(pathname);
        const response = await fetch('/api/ajuda-ia', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: safeText,
            history: historyPayload,
            screenContext: liveContext,
            imageBase64: imageToSend || undefined,
          }),
        });

        const data = (await response.json().catch(() => ({}))) as Partial<AjudaIaResponsePayload> & {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(
            data.error ||
              (response.status === 503
                ? 'NVIDIA_API_KEY não configurada no servidor.'
                : response.status === 429
                  ? 'Limite de requisições atingido. Aguarde alguns segundos.'
                  : `Erro ao consultar a Ajuda IA (HTTP ${response.status}).`)
          );
        }

        const assistantMsg: StoredChatMessage = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          content: data.resposta || 'Não recebi conteúdo útil agora. Tente novamente.',
          createdAt: new Date().toISOString(),
          route: pathname,
          passosGuiados: Array.isArray(data.passosGuiados) ? data.passosGuiados : [],
          visionNotice: data.visionNotice,
          redactedCount: (data.redactedCount || 0) + clientRedaction.redactedCount,
          model: data.model,
        };

        setMessages((prev) => [...prev, assistantMsg].slice(-MAX_STORED_MESSAGES));
        if (data.model && typeof data.supportsVision === 'boolean') {
          setStatus({ configured: true, model: data.model, supportsVision: data.supportsVision });
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? err.message
            : 'Falha de comunicação com a Ajuda IA. Verifique sua conexão e tente novamente.'
        );
      } finally {
        setIsSending(false);
      }
    },
    [attachedImage, isSending, messages, pathname]
  );

  const handleDiagnoseCurrentScreen = () => {
    const prompt = `Faça um diagnóstico objetivo da tela atual (${catalog.title} em ${catalog.route}): explique o que está sendo exibido agora, aponte parâmetros, alertas ou pendências visíveis, sugira os próximos passos práticos aqui e recomende qual laboratório do Claritas faz mais sentido usar em seguida.`;
    void sendQuery(prompt, { includeAttachedImage: true });
  };

  const handleClearHistory = () => {
    setMessages([]);
    setErrorBanner(null);
    setShowSuggestions(true);
    try {
      window.localStorage.removeItem(STORAGE_KEY_HISTORY);
    } catch {
      // ignore
    }
  };

  const handleCopyMessage = async (msg: StoredChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === msg.id ? null : curr)), 1800);
    } catch {
      setErrorBanner('Não foi possível copiar para a área de transferência neste navegador.');
    }
  };

  const handleLaunchTour = (steps: GuidedTourStep[], startIdx = 0) => {
    if (!steps || steps.length === 0) return;
    setTourSteps(steps);
    setTourIndex(Math.max(0, Math.min(steps.length - 1, startIdx)));
    // Em telas mobile estreitas, recolhe o chat ao iniciar o tour para deixar o spotlight 100% visível
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setIsOpen(false);
    }
  };

  if (!mounted) return null;

  const winDims = getWindowDimensions(viewport.width, viewport.height);

  return (
    <div data-claritas-help-root="true">
      {/* Overlay do Tour Guiado Interativo (FloatingTips) */}
      <FloatingTips
        steps={tourSteps}
        activeIndex={tourIndex}
        onStepChange={setTourIndex}
        onClose={() => {
          setTourSteps([]);
          setTourIndex(-1);
        }}
      />

      {/* Botão Flutuante Arrastável ("Ajuda IA") */}
      {!isOpen && (
        <button
          ref={btnRef}
          type="button"
          onPointerDown={onBtnPointerDown}
          onPointerMove={onBtnPointerMove}
          onPointerUp={onBtnPointerUp}
          onPointerCancel={onBtnPointerUp}
          style={{ left: btnPos.x, top: btnPos.y }}
          aria-label="Abrir Ajuda IA Contextual do Claritas (arraste para reposicionar)"
          title="Ajuda IA Contextual — clique para abrir ou arraste para mover"
          className="fixed z-50 h-11 px-4 rounded-full bg-primary text-primary-foreground border border-primary/20 shadow-lg hover:shadow-xl hover:bg-primary/95 active:scale-[0.98] transition-shadow flex items-center gap-2 select-none touch-none cursor-grab active:cursor-grabbing"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="font-headline text-[13.5px] font-semibold tracking-tight whitespace-nowrap">
            Ajuda IA
          </span>
        </button>
      )}

      {/* Janela Flutuante Arrastável da Ajuda IA */}
      {isOpen && (
        <section
          role="dialog"
          aria-label="Ajuda IA Contextual do Claritas"
          style={{
            left: winPos.x,
            top: winPos.y,
            width: winDims.width,
            height: winDims.height,
          }}
          className="fixed z-50 flex flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-2xl overflow-hidden"
        >
          {/* Cabeçalho Arrastável com contexto da tela atual */}
          <div
            onPointerDown={onWinHeaderPointerDown}
            onPointerMove={onWinHeaderPointerMove}
            onPointerUp={onWinHeaderPointerUp}
            onPointerCancel={onWinHeaderPointerUp}
            className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border/80 bg-muted/35 select-none touch-none cursor-grab active:cursor-grabbing shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="font-headline text-[13.5px] font-semibold text-foreground leading-none truncate">
                    Ajuda IA Claritas
                  </h3>
                  <GripHorizontal className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0" />
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground truncate flex items-center gap-1">
                  <MapPin className="h-3 w-3 text-primary/80 shrink-0" />
                  <span className="font-medium text-foreground/80 truncate">{catalog.title}</span>
                  <span className="opacity-60">·</span>
                  <span className="truncate">{catalog.section}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-0.5 shrink-0" data-drag-ignore="true">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleResetPositions}
                className="h-8 w-8 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                title="Restaurar posição padrão"
                aria-label="Restaurar posição padrão"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleClearHistory}
                disabled={messages.length === 0}
                className="h-8 w-8 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                title="Limpar histórico"
                aria-label="Limpar histórico"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setIsOpen(false)}
                className="h-8 w-8 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                title="Fechar Ajuda IA"
                aria-label="Fechar Ajuda IA"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Barra contextual rápida: Diagnosticar Tela Atual + alternar sugestões */}
          <div className="px-3.5 py-2 border-b border-border/70 bg-background/60 flex items-center justify-between gap-2 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isSending}
              onClick={handleDiagnoseCurrentScreen}
              className="h-8 text-xs font-medium bg-primary/10 text-primary hover:bg-primary/15 border border-primary/20"
            >
              <ScanSearch className="h-3.5 w-3.5 mr-1.5" />
              Diagnosticar Tela Atual
            </Button>

            <button
              type="button"
              onClick={() => setShowSuggestions((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-muted/60 transition-colors"
            >
              <span>Sugestões</span>
              {showSuggestions ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {/* Aviso claro se NVIDIA_API_KEY não estiver configurada */}
          {status && !status.configured && (
            <div className="mx-3.5 mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-300 shrink-0">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                <strong>NVIDIA_API_KEY</strong> não encontrada no servidor. Configure a variável nos Secrets do ambiente para ativar as respostas da Ajuda IA.
              </span>
            </div>
          )}

          {/* Sugestões Contextuais Agrupadas por Tema */}
          {showSuggestions && (
            <div className="px-3.5 py-2.5 border-b border-border/70 bg-muted/20 shrink-0 space-y-2">
              <div className="flex items-center gap-1 overflow-x-auto">
                {THEME_TABS.map((tab) => {
                  const active = activeTheme === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTheme(tab.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-background border border-border/70 text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col gap-1.5">
                {themeSuggestions.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    disabled={isSending}
                    onClick={() => void sendQuery(s.prompt, { includeAttachedImage: false })}
                    className="text-left text-xs px-2.5 py-1.5 rounded-lg border border-border/70 bg-card hover:border-primary/40 hover:bg-primary/5 text-foreground/90 transition-colors line-clamp-2"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Área de Mensagens */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
            {messages.length === 0 ? (
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-2">
                <p className="font-headline text-[13px] font-semibold text-foreground">
                  Copiloto conectado à tela {catalog.title}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {catalog.purpose}
                </p>
                <p className="text-[11.5px] text-muted-foreground/90">
                  Pergunte como configurar parâmetros, interpretar métricas, comparar estratégias ou clique em{' '}
                  <strong className="text-foreground">Diagnosticar Tela Atual</strong>. Você também pode colar um print com{' '}
                  <kbd className="rounded border border-border bg-background px-1 py-0.5 font-mono text-[10px]">
                    Ctrl+V
                  </kbd>
                  .
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-xl px-3 py-2.5 ${
                        isUser
                          ? 'bg-primary text-primary-foreground text-[13px] leading-relaxed'
                          : 'bg-muted/45 border border-border/80 text-foreground w-full'
                      }`}
                    >
                      {isUser ? (
                        <div>
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                          {msg.hasImage && (
                            <p className="mt-1.5 text-[10.5px] opacity-85 flex items-center gap-1">
                              <ImagePlus className="h-3 w-3" />
                              Captura de tela anexada
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <HelpMarkdown content={msg.content} />

                          {msg.visionNotice && (
                            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                              {msg.visionNotice}
                            </div>
                          )}

                          {typeof msg.redactedCount === 'number' && msg.redactedCount > 0 && (
                            <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                Privacidade: {msg.redactedCount} dado(s) sensível(is) mascarado(s) antes do envio.
                              </span>
                            </div>
                          )}

                          {/* Passos Guiados Interativos */}
                          {msg.passosGuiados && msg.passosGuiados.length > 0 && (
                            <div className="pt-2 border-t border-border/70 space-y-2">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => handleLaunchTour(msg.passosGuiados || [], 0)}
                                className="w-full h-8 text-xs font-medium justify-center"
                              >
                                <Compass className="h-3.5 w-3.5 mr-1.5" />
                                Guiar na tela ({msg.passosGuiados.length}{' '}
                                {msg.passosGuiados.length === 1 ? 'passo' : 'passos'})
                              </Button>

                              <div className="space-y-1">
                                {msg.passosGuiados.map((step, sIdx) => (
                                  <button
                                    key={`${msg.id}-step-${sIdx}`}
                                    type="button"
                                    onClick={() => handleLaunchTour(msg.passosGuiados || [], sIdx)}
                                    className="w-full text-left flex items-start gap-2 rounded-lg border border-border/60 bg-background/70 hover:border-primary/45 hover:bg-primary/5 px-2.5 py-1.5 transition-colors"
                                  >
                                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary tabular-nums">
                                      {sIdx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-[11.5px] font-medium text-foreground truncate">
                                        {step.titulo}
                                      </p>
                                      <p className="text-[10.5px] text-muted-foreground truncate">
                                        {step.rotaOuAba}
                                      </p>
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Ações da resposta (Copiar) */}
                          <div className="flex items-center justify-between pt-1 border-t border-border/50">
                            <span className="text-[10px] text-muted-foreground/80 truncate max-w-[210px]">
                              {msg.model ? `NVIDIA NIM · ${msg.model}` : 'NVIDIA NIM'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(msg)}
                              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground px-1.5 py-0.5 rounded hover:bg-muted transition-colors"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-600" />
                                  <span className="text-emerald-600">Copiado</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copiar</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {isSending && (
              <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/35 px-3 py-2.5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                <span>Analisando contexto ao vivo de {catalog.title}…</span>
              </div>
            )}

            {errorBanner && (
              <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span className="flex-1 leading-relaxed">{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  aria-label="Fechar aviso de erro"
                  className="opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Rodapé: Preview de Print + Campo de Mensagem */}
          <div className="border-t border-border/80 bg-background/80 p-3 space-y-2 shrink-0">
            {attachedImage && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={attachedImage}
                    alt="Pré-visualização do print anexado"
                    className="h-10 w-14 rounded object-cover border border-border shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-medium text-foreground truncate">
                      Print pronto (JPEG comprimido)
                    </p>
                    <p className="text-[10.5px] text-muted-foreground truncate">
                      {status && !status.supportsVision
                        ? 'Modelo atual é texto: usará contexto ao vivo da tela.'
                        : 'Será enviado junto com sua pergunta.'}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setAttachedImage(null)}
                  className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label="Remover imagem anexada"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}

            <div className="flex items-end gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
                aria-hidden="true"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={isSending}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 w-9 shrink-0"
                title="Anexar imagem ou cole print com Ctrl+V"
                aria-label="Anexar imagem"
              >
                <ImagePlus className="h-4 w-4" />
              </Button>

              <textarea
                rows={1}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendQuery(inputText);
                  }
                }}
                placeholder="Pergunte sobre esta tela, métricas ou cole um print (Ctrl+V)…"
                disabled={isSending}
                className="flex-1 min-h-[36px] max-h-24 resize-none rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />

              <Button
                type="button"
                size="icon"
                disabled={isSending || !inputText.trim()}
                onClick={() => void sendQuery(inputText)}
                className="h-9 w-9 shrink-0"
                aria-label="Enviar pergunta para Ajuda IA"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
