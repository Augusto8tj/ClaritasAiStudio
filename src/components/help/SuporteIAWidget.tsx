// /src/components/help/SuporteIAWidget.tsx
// Ajuda IA Claritas Evoluída:
//  - Voz & Áudio bidirecionais (Microfone + Gemini Transcribe/Web Speech + Gemini TTS/Web Speech + Auto-Voz)
//  - Pulso de Mercado AO VIVO da corretora Deriv (preço, 15m/1h, vol, ATR, VR4, rollover NY 17h)
//  - Conhecimento pleno de todas as páginas, botões, funções e calibrações do Claritas
//  - Balões Explicativos interativos diretamente sobre os botões da tela + Passo a Passo Roteirizado narrado
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  GripHorizontal,
  ImagePlus,
  Loader2,
  MapPin,
  Maximize2,
  Mic,
  Minimize2,
  MousePointerClick,
  PiggyBank,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/hooks/use-auth';
import {
  addTransaction,
  deleteBudgetCategory,
  deleteGoal,
  deleteTransaction,
  getBudgetData,
  getFinancialSummary,
  getGoals,
  getLastFinancialSyncOutcome,
  getTradeDecisionLogs,
  getTransactions,
  renameBudgetCategory,
  saveGoal,
  updateBudgetLimit,
  updateGoal,
  updateTransaction,
  type FinancialSyncOutcome,
} from '@/services/financial-data-service';
import {
  dispatchQuantCommand,
  isQuantBridgeMounted,
  waitForQuantBridge,
} from '@/lib/quantCommandBridge';
import {
  findScreenCatalogItem,
  getScriptedToursForRoute,
  type HelpQuickSuggestion,
  type SuggestionTheme,
} from '@/lib/claritasHelpCatalog';
import { collectLiveScreenContext, detectFocusedSymbolInDom } from '@/lib/claritasLiveContext';
import { applyScreenFieldChange, clickScreenControl } from '@/lib/claritasScreenController';
import { redactSensitiveText } from '@/lib/privacyRedactor';
import {
  AJUDA_IA_OPEN_EVENT,
  subscribeFinancialDataUpdates,
  type AjudaIaWidgetTab,
  type OpenAjudaIaOptions,
} from '@/lib/ajudaIaEvents';
import {
  parseAjudaIaLlmOutput,
  type AjudaIaAction,
  type AjudaIaFinancialSnapshot,
  type AjudaIaHistoryItem,
  type AjudaIaResponsePayload,
  type AjudaIaStatusPayload,
  type GuidedTourStep,
  type ScriptedTourDefinition,
} from '@/lib/ajudaIaTypes';
import type { DerivMarketPulse } from '@/lib/derivMarketSnapshot';
import { HelpMarkdown } from './HelpMarkdown';
import { FloatingTips } from './FloatingTips';
import { ScreenExplainBalloons } from './ScreenExplainBalloons';
import {
  CLARITAS_VOICE_OPTIONS,
  getClaritasVoiceShortLabel,
  useClaritasVoice,
  type ClaritasVoiceOption,
} from './useClaritasVoice';

interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  route?: string;
  hasImage?: boolean;
  fromVoice?: boolean;
  passosGuiados?: GuidedTourStep[];
  acoes?: AjudaIaAction[];
  executedActionKeys?: string[];
  visionNotice?: string;
  redactedCount?: number;
  model?: string;
  provider?: 'gemini' | 'nvidia-nim';
  marketSnapshotUsed?: boolean;
  financialSnapshotUsed?: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

type WidgetTab = AjudaIaWidgetTab;

const STORAGE_KEY_HISTORY = 'claritas_help_history_v1';
const STORAGE_KEY_BTN_POS = 'claritas_help_btn_pos_v1';
const STORAGE_KEY_WIN_POS = 'claritas_help_win_pos_v1';
const STORAGE_KEY_WIN_SIZE = 'claritas_help_win_size_v1';
const STORAGE_KEY_AUTO_EXEC = 'claritas_help_auto_exec_v1';

const MAX_STORED_MESSAGES = 30;
const DRAG_THRESHOLD_PX = 5;
const VIEWPORT_MARGIN = 12;
const BTN_EST_WIDTH = 148;
const BTN_EST_HEIGHT = 44;
const MIN_WIN_WIDTH = 320;
const MIN_WIN_HEIGHT = 360;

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
      label: 'Como calibrar melhor esta página?',
      prompt:
        'Explique todos os botões principais desta tela atual e me passe a calibração ideal passo a passo considerando os dados ao vivo da corretora Deriv agora.',
    },
  ],
  metricas: [
    {
      theme: 'metricas',
      label: 'Como está o mercado agora na Deriv?',
      prompt:
        'Analise os preços, volatilidade e regimes VR(4) ao vivo da corretora Deriv agora e diga quais ativos e laboratórios fazem mais sentido hoje.',
    },
  ],
  estrategias: [
    {
      theme: 'estrategias',
      label: 'Qual laboratório usar hoje?',
      prompt:
        'Com base nas condições atuais de mercado na Deriv, compare Apex HFT Desk v8.2, Forex Lab, Crypto Lab V4 e Deriv Multipliers/Accumulators e recomende o melhor agora.',
    },
  ],
  risco: [
    {
      theme: 'risco',
      label: 'Dimensionar banca com segurança',
      prompt:
        'Como definir stake, stop-loss diário, HWM 50% e Kelly Fracionado sem comprometer minhas metas financeiras no Claritas?',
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

function getWindowDimensions(vw: number, vh: number): Size {
  const isMobile = vw < 768;
  const width = isMobile
    ? Math.max(300, vw - 16)
    : Math.min(460, Math.max(MIN_WIN_WIDTH, vw - 24));
  const maxHeight = isMobile ? vh - 96 : vh - 28;
  const height = Math.min(680, Math.max(MIN_WIN_HEIGHT, maxHeight));
  return { width, height };
}

function clampSize(width: number, height: number, vw: number, vh: number): Size {
  const bottomReserve = getBottomReserve(vw);
  const maxW = Math.max(300, vw - VIEWPORT_MARGIN * 2);
  const maxH = Math.max(MIN_WIN_HEIGHT, vh - VIEWPORT_MARGIN - bottomReserve);
  const minW = Math.min(MIN_WIN_WIDTH, maxW);
  const minH = Math.min(MIN_WIN_HEIGHT, maxH);
  return {
    width: Math.round(Math.min(maxW, Math.max(minW, width))),
    height: Math.round(Math.min(maxH, Math.max(minH, height))),
  };
}

function readStoredSize(key: string): Size | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Size>;
    if (
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      Number.isFinite(parsed.width) &&
      Number.isFinite(parsed.height)
    ) {
      return { width: parsed.width, height: parsed.height };
    }
  } catch {
    // ignore
  }
  return null;
}

function writeStoredSize(key: string, size: Size | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!size) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(size));
  } catch {
    // ignore
  }
}

function readStoredPoint(key: string): Point | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Point>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y)
    ) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    // ignore
  }
  return null;
}

function writeStoredPoint(key: string, pt: Point | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!pt) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(pt));
  } catch {
    // ignore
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

function formatRecordingTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function normalizeRoutePath(route: string): string {
  const clean = (route || '/').split('#')[0].split('?')[0].trim();
  if (!clean || clean === '/') return '/';
  return clean.endsWith('/') ? clean.slice(0, -1) : clean;
}

async function waitForRoute(targetRoute: string, timeoutMs = 6500): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const expected = normalizeRoutePath(targetRoute);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (normalizeRoutePath(window.location.pathname) === expected) {
      return true;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 120));
  }
  return normalizeRoutePath(window.location.pathname) === expected;
}

function normalizeLookupText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function SuporteIAWidget() {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { user } = useAuth();
  const catalog = useMemo(() => findScreenCatalogItem(pathname), [pathname]);
  const { screenTours, globalJourneys } = useMemo(
    () => getScriptedToursForRoute(pathname),
    [pathname]
  );

  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<WidgetTab>('chat');
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  // Posições e dimensões persistidas e sempre limitadas à viewport
  const [btnPos, setBtnPos] = useState<Point>({ x: 1100, y: 730 });
  const [winPos, setWinPos] = useState<Point>({ x: 800, y: 110 });
  const [winSize, setWinSize] = useState<Size>({ width: 460, height: 680 });
  const winSizeRef = useRef<Size>({ width: 460, height: 680 });
  const winPosRef = useRef<Point>({ x: 800, y: 110 });

  useEffect(() => {
    winSizeRef.current = winSize;
  }, [winSize]);

  useEffect(() => {
    winPosRef.current = winPos;
  }, [winPos]);

  // Estado do servidor IA (Gemini / NVIDIA NIM + Áudio + Mercado)
  const [status, setStatus] = useState<AjudaIaStatusPayload | null>(null);

  // Pulso ao vivo do mercado Deriv
  const [marketPulse, setMarketPulse] = useState<DerivMarketPulse | null>(null);
  const [isLoadingMarket, setIsLoadingMarket] = useState(false);

  // Snapshot financeiro & operacional real do usuário (unificação Chat Claritas + AI Copilot)
  const [financialSnapshot, setFinancialSnapshot] = useState<AjudaIaFinancialSnapshot | null>(null);
  const [isLoadingFinancial, setIsLoadingFinancial] = useState(false);
  const [autoExecuteActions, setAutoExecuteActions] = useState(true);
  const autoExecuteActionsRef = useRef(true);
  useEffect(() => {
    autoExecuteActionsRef.current = autoExecuteActions;
  }, [autoExecuteActions]);
  const activeUserId = user?.uid || user?.id || '';
  const [actionFeedback, setActionFeedback] = useState<
    Record<string, { status: 'running' | 'done' | 'error'; message: string }>
  >({});
  const runningActionsRef = useRef<Set<string>>(new Set());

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
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);

  // Estado do Tour Guiado (FloatingTips) e Balões Explicativos (ScreenExplainBalloons)
  const [tourSteps, setTourSteps] = useState<GuidedTourStep[]>([]);
  const [tourTitle, setTourTitle] = useState<string | undefined>(undefined);
  const [tourIndex, setTourIndex] = useState<number>(-1);
  const [balloonsActive, setBalloonsActive] = useState(false);

  const voice = useClaritasVoice({
    preferGeminiAudio: status?.supportsGeminiAudio !== false,
  });

  // Sessão ativa de conversa natural sem mãos (liga ao clicar; pausa de 2s envia e volta a ouvir após resposta)
  const [handsFreeSessionActive, setHandsFreeSessionActive] = useState(false);
  const handsFreeSessionRef = useRef(false);
  const isOpenRef = useRef(false);
  const handsFreeRelistenTimerRef = useRef<number | null>(null);
  const emptyVoiceTurnsRef = useRef(0);
  const startVoiceTurnRef = useRef<(() => void) | null>(null);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    handsFreeSessionRef.current = handsFreeSessionActive;
  }, [handsFreeSessionActive]);

  const clearHandsFreeTimer = useCallback(() => {
    if (handsFreeRelistenTimerRef.current !== null) {
      window.clearTimeout(handsFreeRelistenTimerRef.current);
      handsFreeRelistenTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHandsFreeTimer();
    };
  }, [clearHandsFreeTimer]);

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

  const winResizeRef = useRef<{
    pointerId: number;
    dir: ResizeDir;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    lastX: number;
    lastY: number;
    lastW: number;
    lastH: number;
  } | null>(null);

  // Busca pulso de mercado ao vivo da Deriv
  const fetchMarketPulse = useCallback(
    async (forceRefresh = false) => {
      setIsLoadingMarket(true);
      try {
        const focusSym = detectFocusedSymbolInDom();
        const params = new URLSearchParams();
        if (focusSym) params.set('symbol', focusSym);
        if (forceRefresh) params.set('refresh', '1');
        const qs = params.toString();
        const res = await fetch(`/api/ajuda-ia/market-snapshot${qs ? `?${qs}` : ''}`, {
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as DerivMarketPulse | null;
        if (data) setMarketPulse(data);
      } catch {
        // mantém snapshot anterior se rede oscilar
      } finally {
        setIsLoadingMarket(false);
      }
    },
    []
  );

  // Carrega snapshot real de finanças + logs de trading do usuário logado
  const fetchFinancialSnapshot = useCallback(async (): Promise<AjudaIaFinancialSnapshot> => {
    const todayIso = new Date().toISOString().slice(0, 10);
    if (!activeUserId) {
      const empty: AjudaIaFinancialSnapshot = {
        authenticated: false,
        todayIso,
        summary: { income: 0, expenses: 0, balance: 0 },
        budgets: [],
        goals: [],
        recentTransactions: [],
      };
      setFinancialSnapshot(empty);
      return empty;
    }

    setIsLoadingFinancial(true);
    try {
      const [summaryRes, budgetsRes, goalsRes, txRes, logsRes] = await Promise.allSettled([
        getFinancialSummary(activeUserId),
        getBudgetData(activeUserId),
        getGoals(activeUserId),
        getTransactions(activeUserId),
        getTradeDecisionLogs(activeUserId, 'v2'),
      ]);

      const summary =
        summaryRes.status === 'fulfilled'
          ? summaryRes.value
          : { income: 0, expenses: 0, balance: 0 };
      const budgets = budgetsRes.status === 'fulfilled' ? budgetsRes.value.slice(0, 12) : [];
      const goals =
        goalsRes.status === 'fulfilled'
          ? goalsRes.value.slice(0, 15).map((g) => ({
              id: g.id,
              name: g.name,
              currentAmount: g.currentAmount,
              targetAmount: g.targetAmount,
              ...(g.deadline ? { deadline: g.deadline } : {}),
            }))
          : [];
      const recentTransactions =
        txRes.status === 'fulfilled'
          ? [...txRes.value]
              .sort((a, b) => String(b.date).localeCompare(String(a.date)))
              .slice(0, 25)
              .map((t) => ({
                id: t.id,
                date: t.date,
                type: t.type,
                category: t.category,
                description: t.description,
                amount: t.amount,
              }))
          : [];

      let tradingSummary: AjudaIaFinancialSnapshot['tradingSummary'];
      if (logsRes.status === 'fulfilled' && logsRes.value.length > 0) {
        const logs = logsRes.value.slice(0, 50) as Array<Record<string, unknown>>;
        let wins = 0;
        let losses = 0;
        let netProfitUsd = 0;
        const symbols = new Set<string>();
        for (const item of logs) {
          const outcome = String(item.outcome || item.result || '').toLowerCase();
          const pnl = Number(item.profit ?? item.pnl ?? 0);
          if (Number.isFinite(pnl)) netProfitUsd += pnl;
          if (outcome === 'win' || outcome === 'won' || pnl > 0) wins += 1;
          else if (outcome === 'loss' || outcome === 'lost' || pnl < 0) losses += 1;
          const sym = typeof item.symbol === 'string' ? item.symbol : typeof item.asset === 'string' ? item.asset : '';
          if (sym) symbols.add(sym);
        }
        tradingSummary = {
          totalLogs: logs.length,
          wins,
          losses,
          netProfitUsd: Math.round(netProfitUsd * 100) / 100,
          recentSymbols: Array.from(symbols).slice(0, 6),
        };
      }

      const snap: AjudaIaFinancialSnapshot = {
        authenticated: true,
        todayIso,
        summary,
        budgets,
        goals,
        recentTransactions,
        ...(tradingSummary ? { tradingSummary } : {}),
      };
      setFinancialSnapshot(snap);
      return snap;
    } catch {
      const fallback: AjudaIaFinancialSnapshot = {
        authenticated: true,
        todayIso,
        summary: { income: 0, expenses: 0, balance: 0 },
        budgets: [],
        goals: [],
        recentTransactions: [],
      };
      setFinancialSnapshot(fallback);
      return fallback;
    } finally {
      setIsLoadingFinancial(false);
    }
  }, [activeUserId]);

  // Executa ações estruturadas retornadas pela Ajuda IA (navegação, edição de variáveis na tela, cliques, lançamentos, metas e orçamento)
  const executeAjudaAction = useCallback(
    async (msgId: string, actionIdx: number, action: AjudaIaAction) => {
      const actionKey = `${msgId}:${actionIdx}`;
      if (runningActionsRef.current.has(actionKey)) return;
      runningActionsRef.current.add(actionKey);

      const markExecuted = (message: string) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId
              ? {
                  ...m,
                  executedActionKeys: Array.from(new Set([...(m.executedActionKeys || []), actionKey])),
                }
              : m
          )
        );
        setActionFeedback((prev) => ({
          ...prev,
          [actionKey]: { status: 'done', message },
        }));
      };

      try {
        if (action.type === 'navigate') {
          if (action.route.startsWith('/') && !action.route.startsWith('//')) {
            setActionFeedback((prev) => ({
              ...prev,
              [actionKey]: { status: 'running', message: `Abrindo ${action.label || action.route}…` },
            }));
            router.push(action.route);
            const arrived = await waitForRoute(action.route, 5500);
            markExecuted(
              arrived
                ? `Tela aberta: ${action.label || action.route}.`
                : `Navegando para ${action.label || action.route}…`
            );
          }
          return;
        }

        if (action.type === 'quant_command') {
          setActionFeedback((prev) => ({
            ...prev,
            [actionKey]: { status: 'running', message: 'Conectando à Quant Strike Suite…' },
          }));
          if (!isQuantBridgeMounted()) {
            router.push('/quant-strike-suite');
            await waitForRoute('/quant-strike-suite', 6000);
            const ready = await waitForQuantBridge(6000);
            if (!ready) {
              setActionFeedback((prev) => ({
                ...prev,
                [actionKey]: {
                  status: 'error',
                  message: 'A Quant Strike Suite não carregou a tempo para receber o comando.',
                },
              }));
              return;
            }
          }
          const res = await dispatchQuantCommand({
            op: action.op,
            ...(action.params ? { params: action.params } : {}),
          });
          if (res.ok) {
            markExecuted(res.message);
          } else {
            setActionFeedback((prev) => ({
              ...prev,
              [actionKey]: { status: 'error', message: res.message },
            }));
          }
          return;
        }

        if (action.type === 'set_screen_field') {
          setActionFeedback((prev) => ({
            ...prev,
            [actionKey]: { status: 'running', message: `Ajustando "${action.field}"…` },
          }));
          const res = await applyScreenFieldChange({
            field: action.field,
            value: action.value,
            fieldId: action.fieldId,
            kind: action.kind,
          });
          if (res.ok) {
            markExecuted(res.message);
          } else {
            setActionFeedback((prev) => ({
              ...prev,
              [actionKey]: { status: 'error', message: res.message },
            }));
          }
          return;
        }

        if (action.type === 'click_screen_control') {
          setActionFeedback((prev) => ({
            ...prev,
            [actionKey]: { status: 'running', message: `Acionando "${action.target}"…` },
          }));
          const res = await clickScreenControl({
            target: action.target,
            controlKind: action.controlKind,
          });
          if (res.ok) {
            markExecuted(res.message);
          } else {
            setActionFeedback((prev) => ({
              ...prev,
              [actionKey]: { status: 'error', message: res.message },
            }));
          }
          return;
        }

        if (!activeUserId) {
          setActionFeedback((prev) => ({
            ...prev,
            [actionKey]: {
              status: 'error',
              message: 'Faça login na sua conta Claritas para salvar este lançamento ou categoria.',
            },
          }));
          return;
        }

        setActionFeedback((prev) => ({
          ...prev,
          [actionKey]: { status: 'running', message: 'Salvando…' },
        }));

        const formatSyncSuffix = (outcome: FinancialSyncOutcome | null): string => {
          if (!outcome) return ' (salvo localmente)';
          switch (outcome.cloudState) {
            case 'synced':
              return ' · Salvo localmente e sincronizado na nuvem.';
            case 'sync_pending':
            case 'syncing':
              return ' · Salvo localmente (sincronização com a nuvem em andamento…).';
            case 'sync_failed':
              return ` · Salvo localmente (falha ao sincronizar na nuvem: ${outcome.error || 'erro de conexão'} — na fila automática para reenvio).`;
            case 'saved_local':
            default:
              return ' · Salvo localmente.';
          }
        };

        let baseConfirmation = 'Ação executada';
        let readyForCloudUpdate = false;
        let deferredOutcome: FinancialSyncOutcome | null = null;
        const onCloudSettled = (outcome: FinancialSyncOutcome) => {
          if (!readyForCloudUpdate) {
            deferredOutcome = outcome;
            return;
          }
          const nextMsg = `${baseConfirmation}${formatSyncSuffix(outcome)}`;
          setActionFeedback((prev) => ({
            ...prev,
            [actionKey]: {
              status: 'done',
              message: nextMsg,
            },
          }));
        };

        const writeOpts = { onCloudSettled };

        if (action.type === 'add_transaction') {
          baseConfirmation = (
            await addTransaction(
              activeUserId,
              {
                description: action.description,
                amount: action.amount,
                type: action.transactionType,
                category: action.category,
                date: action.date,
              },
              writeOpts
            )
          ).replace(/\.$/, '');
        } else if (action.type === 'update_transaction') {
          const allTx = await getTransactions(activeUserId);
          const matchNeedle = normalizeLookupText(action.matchDescription || action.description || '');
          const targetTx =
            (action.transactionId ? allTx.find((t) => t.id === action.transactionId) : undefined) ||
            (matchNeedle
              ? allTx.find((t) => normalizeLookupText(t.description) === matchNeedle) ||
                allTx.find((t) => normalizeLookupText(t.description).includes(matchNeedle))
              : undefined);
          if (!targetTx) {
            throw new Error(
              `Não encontrei o lançamento "${action.matchDescription || action.description || action.transactionId}" para editar.`
            );
          }
          const updated = await updateTransaction(
            activeUserId,
            targetTx.id,
            {
              ...(action.description !== undefined ? { description: action.description } : {}),
              ...(action.amount !== undefined ? { amount: action.amount } : {}),
              ...(action.transactionType !== undefined ? { type: action.transactionType } : {}),
              ...(action.category !== undefined ? { category: action.category } : {}),
              ...(action.date !== undefined ? { date: action.date } : {}),
            },
            writeOpts
          );
          if (!updated) throw new Error('Não foi possível atualizar o lançamento.');
          baseConfirmation = `Lançamento "${updated.description}" atualizado (R$ ${updated.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · ${updated.category})`;
        } else if (action.type === 'delete_transaction') {
          const allTx = await getTransactions(activeUserId);
          const matchNeedle = normalizeLookupText(action.matchDescription || '');
          const targetTx =
            (action.transactionId ? allTx.find((t) => t.id === action.transactionId) : undefined) ||
            (matchNeedle
              ? allTx.find((t) => normalizeLookupText(t.description) === matchNeedle) ||
                allTx.find((t) => normalizeLookupText(t.description).includes(matchNeedle))
              : undefined);
          if (!targetTx) {
            throw new Error(
              `Não encontrei o lançamento "${action.matchDescription || action.transactionId}" para excluir.`
            );
          }
          await deleteTransaction(activeUserId, targetTx.id, writeOpts);
          baseConfirmation = `Lançamento "${targetTx.description}" removido`;
        } else if (action.type === 'add_goal') {
          await saveGoal(
            activeUserId,
            {
              name: action.name,
              targetAmount: action.targetAmount,
              currentAmount: action.currentAmount,
              ...(action.deadline ? { deadline: action.deadline } : {}),
              imageUrl: 'https://placehold.co/600x400.png',
              imageHint: 'financial goal',
            },
            writeOpts
          );
          baseConfirmation = `Meta "${action.name}" (R$ ${action.targetAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}) criada`;
        } else if (action.type === 'update_goal') {
          const allGoals = await getGoals(activeUserId);
          const matchNeedle = normalizeLookupText(action.matchName || action.name || '');
          const targetGoal =
            (action.goalId ? allGoals.find((g) => g.id === action.goalId) : undefined) ||
            (matchNeedle
              ? allGoals.find((g) => normalizeLookupText(g.name) === matchNeedle) ||
                allGoals.find((g) => normalizeLookupText(g.name).includes(matchNeedle))
              : undefined);
          if (!targetGoal) {
            throw new Error(
              `Não encontrei a meta "${action.matchName || action.name || action.goalId}" para editar.`
            );
          }
          const updatedGoal = await updateGoal(
            activeUserId,
            targetGoal.id,
            {
              ...(action.name !== undefined ? { name: action.name } : {}),
              ...(action.targetAmount !== undefined ? { targetAmount: action.targetAmount } : {}),
              ...(action.currentAmount !== undefined ? { currentAmount: action.currentAmount } : {}),
              ...(action.deadline !== undefined ? { deadline: action.deadline } : {}),
            },
            writeOpts
          );
          if (!updatedGoal) throw new Error('Não foi possível atualizar a meta.');
          baseConfirmation = `Meta "${updatedGoal.name}" atualizada (R$ ${updatedGoal.currentAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} / R$ ${updatedGoal.targetAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`;
        } else if (action.type === 'delete_goal') {
          const allGoals = await getGoals(activeUserId);
          const matchNeedle = normalizeLookupText(action.matchName || '');
          const targetGoal =
            (action.goalId ? allGoals.find((g) => g.id === action.goalId) : undefined) ||
            (matchNeedle
              ? allGoals.find((g) => normalizeLookupText(g.name) === matchNeedle) ||
                allGoals.find((g) => normalizeLookupText(g.name).includes(matchNeedle))
              : undefined);
          if (!targetGoal) {
            throw new Error(
              `Não encontrei a meta "${action.matchName || action.goalId}" para excluir.`
            );
          }
          await deleteGoal(activeUserId, targetGoal.id, writeOpts);
          baseConfirmation = `Meta "${targetGoal.name}" removida`;
        } else if (action.type === 'update_budget_limit') {
          const saved = await updateBudgetLimit(
            activeUserId,
            action.category,
            action.newLimit,
            writeOpts
          );
          const resolvedName = saved?.name || action.category;
          baseConfirmation = `Categoria "${resolvedName}" salva com limite de R$ ${action.newLimit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
        } else if (action.type === 'rename_budget_category') {
          const renamed = await renameBudgetCategory(
            activeUserId,
            action.oldCategory,
            action.newCategory,
            action.newLimit,
            writeOpts
          );
          const limitInfo = renamed
            ? ` (limite R$ ${renamed.budgeted.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`
            : '';
          baseConfirmation = `Categoria "${action.oldCategory}" renomeada para "${action.newCategory}"${limitInfo}`;
        } else if (action.type === 'delete_budget_category') {
          await deleteBudgetCategory(activeUserId, action.category, writeOpts);
          baseConfirmation = `Categoria "${action.category}" removida do orçamento mensal`;
        }

        readyForCloudUpdate = true;
        const initialOutcome = deferredOutcome || getLastFinancialSyncOutcome();
        const confirmationText = `${baseConfirmation}${formatSyncSuffix(initialOutcome)}`;
        markExecuted(confirmationText);
        void fetchFinancialSnapshot();
      } catch (err) {
        setActionFeedback((prev) => ({
          ...prev,
          [actionKey]: {
            status: 'error',
            message: err instanceof Error ? err.message : 'Falha ao salvar alteração.',
          },
        }));
      } finally {
        runningActionsRef.current.delete(actionKey);
      }
    },
    [activeUserId, fetchFinancialSnapshot, router]
  );

  // Inicializa posições, histórico e status do backend
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setViewport({ width: vw, height: vh });

    const bottomPad = vw < 768 ? 82 : 20;
    const defaultBtn = clampPoint(
      vw - BTN_EST_WIDTH - 16,
      vh - BTN_EST_HEIGHT - bottomPad,
      BTN_EST_WIDTH,
      BTN_EST_HEIGHT,
      vw,
      vh
    );
    const savedBtn = readStoredPoint(STORAGE_KEY_BTN_POS);
    setBtnPos(
      savedBtn
        ? clampPoint(savedBtn.x, savedBtn.y, BTN_EST_WIDTH, BTN_EST_HEIGHT, vw, vh)
        : defaultBtn
    );

    const savedSize = readStoredSize(STORAGE_KEY_WIN_SIZE);
    const defaultDims = getWindowDimensions(vw, vh);
    const initialSize = savedSize
      ? clampSize(savedSize.width, savedSize.height, vw, vh)
      : defaultDims;
    setWinSize(initialSize);
    winSizeRef.current = initialSize;

    const defaultWin = clampPoint(
      vw - initialSize.width - (vw < 768 ? 8 : 20),
      vh - initialSize.height - bottomPad,
      initialSize.width,
      initialSize.height,
      vw,
      vh
    );
    const savedWin = readStoredPoint(STORAGE_KEY_WIN_POS);
    const initialWinPos = savedWin
      ? clampPoint(savedWin.x, savedWin.y, initialSize.width, initialSize.height, vw, vh)
      : defaultWin;
    setWinPos(initialWinPos);
    winPosRef.current = initialWinPos;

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
      // ignore
    }

    setMounted(true);

    fetch('/api/ajuda-ia/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AjudaIaStatusPayload | null) => {
        if (data && typeof data.configured === 'boolean') {
          setStatus(data);
        }
      })
      .catch(() => undefined);

    try {
      const savedAutoExec = window.localStorage.getItem(STORAGE_KEY_AUTO_EXEC);
      if (savedAutoExec === '0') setAutoExecuteActions(false);
      else if (savedAutoExec === '1') setAutoExecuteActions(true);
    } catch {
      // ignore
    }
  }, []);

  // Carrega pulso Deriv ao vivo e snapshot financeiro real ao abrir o widget
  useEffect(() => {
    if (!isOpen) return;
    if (!marketPulse || activeTab === 'mercado') {
      void fetchMarketPulse(false);
    }
    if (!financialSnapshot || activeTab === 'copiloto') {
      void fetchFinancialSnapshot();
    }
  }, [isOpen, activeTab, marketPulse, fetchMarketPulse, financialSnapshot, fetchFinancialSnapshot]);

  // Mantém snapshot sincronizado quando há atualizações financeiras nesta ou em outras abas
  useEffect(() => {
    return subscribeFinancialDataUpdates(
      () => {
        void fetchFinancialSnapshot();
      },
      { userId: activeUserId || undefined, revalidateOnFocus: true }
    );
  }, [activeUserId, fetchFinancialSnapshot]);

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

      const nextSize = clampSize(winSizeRef.current.width, winSizeRef.current.height, vw, vh);
      winSizeRef.current = nextSize;
      setWinSize(nextSize);
      setWinPos((prev) => clampPoint(prev.x, prev.y, nextSize.width, nextSize.height, vw, vh));
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [mounted]);

  // Persiste histórico
  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY_HISTORY,
        JSON.stringify(messages.slice(-MAX_STORED_MESSAGES))
      );
    } catch {
      // ignore
    }
  }, [messages, mounted]);

  // Auto-scroll
  useEffect(() => {
    if (isOpen && activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, isSending, isOpen, activeTab]);

  // Sugestões contextuais agrupadas por tema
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

  const handleResetPositions = useCallback(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : viewport.width;
    const vh = typeof window !== 'undefined' ? window.innerHeight : viewport.height;
    const btnW = btnRef.current?.offsetWidth || BTN_EST_WIDTH;
    const btnH = btnRef.current?.offsetHeight || BTN_EST_HEIGHT;
    const dims = getWindowDimensions(vw, vh);

    const bottomPad = vw < 768 ? 82 : 20;
    const defBtn = clampPoint(vw - btnW - 16, vh - btnH - bottomPad, btnW, btnH, vw, vh);
    const defWin = clampPoint(
      vw - dims.width - (vw < 768 ? 8 : 20),
      vh - dims.height - bottomPad,
      dims.width,
      dims.height,
      vw,
      vh
    );

    setBtnPos(defBtn);
    setWinSize(dims);
    winSizeRef.current = dims;
    setWinPos(defWin);
    winPosRef.current = defWin;
    writeStoredPoint(STORAGE_KEY_BTN_POS, null);
    writeStoredPoint(STORAGE_KEY_WIN_POS, null);
    writeStoredSize(STORAGE_KEY_WIN_SIZE, null);
  }, [viewport.width, viewport.height]);

  const handleCycleWindowSize = useCallback(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : viewport.width;
    const vh = typeof window !== 'undefined' ? window.innerHeight : viewport.height;
    const bottomReserve = getBottomReserve(vw);
    const def = getWindowDimensions(vw, vh);
    const wide = clampSize(Math.min(720, vw - 28), Math.min(780, vh - bottomReserve - 20), vw, vh);
    const expanded = clampSize(Math.min(1040, vw - 24), vh - bottomReserve - 20, vw, vh);

    const curr = winSizeRef.current;
    let target: Size;
    if (curr.width < wide.width - 30 || curr.height < wide.height - 30) {
      target = wide;
    } else if (curr.width < expanded.width - 30 || curr.height < expanded.height - 30) {
      target = expanded;
    } else {
      target = def;
    }

    const nextPos = clampPoint(winPosRef.current.x, winPosRef.current.y, target.width, target.height, vw, vh);
    setWinSize(target);
    winSizeRef.current = target;
    setWinPos(nextPos);
    winPosRef.current = nextPos;
    writeStoredSize(STORAGE_KEY_WIN_SIZE, target);
    writeStoredPoint(STORAGE_KEY_WIN_POS, nextPos);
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
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) drag.moved = true;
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
      const dims = clampSize(
        winSizeRef.current.width,
        winSizeRef.current.height,
        window.innerWidth,
        window.innerHeight
      );
      setWinSize(dims);
      winSizeRef.current = dims;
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
    if (target?.closest('[data-drag-ignore="true"], button, a, input, textarea, select')) return;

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
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) drag.moved = true;
    if (drag.moved) {
      const dims = winSizeRef.current;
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

  // --- Pointer Events: Redimensionamento em 8 direções (Largura e Altura livres) ---
  const onWinResizePointerDown = (dir: ResizeDir) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const curSize = winSizeRef.current;
    const curPos = winPosRef.current;
    winResizeRef.current = {
      pointerId: e.pointerId,
      dir,
      startX: e.clientX,
      startY: e.clientY,
      origX: curPos.x,
      origY: curPos.y,
      origW: curSize.width,
      origH: curSize.height,
      lastX: curPos.x,
      lastY: curPos.y,
      lastW: curSize.width,
      lastH: curSize.height,
    };
  };

  const onWinResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rz = winResizeRef.current;
    if (!rz || rz.pointerId !== e.pointerId) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const bottomReserve = getBottomReserve(vw);
    const minW = Math.min(MIN_WIN_WIDTH, Math.max(300, vw - VIEWPORT_MARGIN * 2));
    const minH = Math.min(MIN_WIN_HEIGHT, Math.max(300, vh - VIEWPORT_MARGIN - bottomReserve));

    const dx = e.clientX - rz.startX;
    const dy = e.clientY - rz.startY;

    let nextX = rz.origX;
    let nextY = rz.origY;
    let nextW = rz.origW;
    let nextH = rz.origH;

    if (rz.dir.includes('e')) {
      const maxW = Math.max(minW, vw - rz.origX - VIEWPORT_MARGIN);
      nextW = Math.round(Math.min(maxW, Math.max(minW, rz.origW + dx)));
    }
    if (rz.dir.includes('w')) {
      const maxExpandLeft = Math.max(0, rz.origX - VIEWPORT_MARGIN);
      const maxShrink = Math.max(0, rz.origW - minW);
      const deltaW = Math.min(maxExpandLeft, Math.max(-maxShrink, -dx));
      nextW = Math.round(rz.origW + deltaW);
      nextX = Math.round(rz.origX - deltaW);
    }
    if (rz.dir.includes('s')) {
      const maxH = Math.max(minH, vh - rz.origY - bottomReserve);
      nextH = Math.round(Math.min(maxH, Math.max(minH, rz.origH + dy)));
    }
    if (rz.dir.includes('n')) {
      const maxExpandTop = Math.max(0, rz.origY - VIEWPORT_MARGIN);
      const maxShrink = Math.max(0, rz.origH - minH);
      const deltaH = Math.min(maxExpandTop, Math.max(-maxShrink, -dy));
      nextH = Math.round(rz.origH + deltaH);
      nextY = Math.round(rz.origY - deltaH);
    }

    rz.lastX = nextX;
    rz.lastY = nextY;
    rz.lastW = nextW;
    rz.lastH = nextH;

    const nextSize = { width: nextW, height: nextH };
    const nextPos = { x: nextX, y: nextY };
    winSizeRef.current = nextSize;
    winPosRef.current = nextPos;
    setWinSize(nextSize);
    setWinPos(nextPos);
  };

  const onWinResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const rz = winResizeRef.current;
    if (!rz || rz.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    winResizeRef.current = null;
    writeStoredSize(STORAGE_KEY_WIN_SIZE, { width: rz.lastW, height: rz.lastH });
    writeStoredPoint(STORAGE_KEY_WIN_POS, { x: rz.lastX, y: rz.lastY });
  };

  // --- Imagem / Print ---
  const handleImageBlob = useCallback(async (blob: Blob) => {
    setErrorBanner(null);
    try {
      const jpegDataUrl = await compressImageFileToJpeg(blob);
      setAttachedImage(jpegDataUrl);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Não foi possível processar a imagem.');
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
    async (
      rawPrompt: string,
      options?: { includeAttachedImage?: boolean; fromVoice?: boolean; speakReply?: boolean }
    ) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed || isSending) return;

      setIsOpen(true);
      setActiveTab('chat');
      setErrorBanner(null);
      setShowSuggestions(false);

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
        fromVoice: Boolean(options?.fromVoice),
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
        const latestFinancial =
          financialSnapshot && financialSnapshot.authenticated === Boolean(activeUserId)
            ? financialSnapshot
            : await fetchFinancialSnapshot();
        const response = await fetch('/api/ajuda-ia', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: safeText,
            history: historyPayload,
            screenContext: liveContext,
            financialSnapshot: latestFinancial,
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
                ? 'Chave de IA não configurada no servidor.'
                : response.status === 429
                  ? 'Limite de requisições atingido. Aguarde alguns segundos.'
                  : `Erro ao consultar a Ajuda IA (HTTP ${response.status}).`)
          );
        }

        const assistantId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const replyText = data.resposta || 'Não recebi conteúdo útil agora. Tente novamente.';
        const returnedActions = Array.isArray(data.acoes) ? data.acoes : [];

        const assistantMsg: StoredChatMessage = {
          id: assistantId,
          role: 'assistant',
          content: replyText,
          createdAt: new Date().toISOString(),
          route: pathname,
          passosGuiados: Array.isArray(data.passosGuiados) ? data.passosGuiados : [],
          acoes: returnedActions,
          executedActionKeys: [],
          visionNotice: data.visionNotice,
          redactedCount: (data.redactedCount || 0) + clientRedaction.redactedCount,
          model: data.model,
          provider: data.provider,
          marketSnapshotUsed: data.marketSnapshotUsed,
          financialSnapshotUsed: data.financialSnapshotUsed,
        };

        setMessages((prev) => [...prev, assistantMsg].slice(-MAX_STORED_MESSAGES));
        if (data.model && typeof data.supportsVision === 'boolean') {
          setStatus((prev) => ({
            ...prev,
            configured: true,
            model: data.model!,
            provider: data.provider,
            supportsVision: data.supportsVision!,
          }));
        }

        // Execução sequencial automática de navegação, comandos Quant, alterações na tela e lançamentos/categorias
        if (returnedActions.length > 0) {
          void (async () => {
            for (let idx = 0; idx < returnedActions.length; idx += 1) {
              const act = returnedActions[idx];
              const shouldAutoRun = autoExecuteActionsRef.current || Boolean(options?.fromVoice);

              if (!shouldAutoRun) continue;

              await executeAjudaAction(assistantId, idx, act);

              // Aguarda rota/DOM estabilizarem antes da próxima ação encadeada
              if (idx < returnedActions.length - 1) {
                if (act.type === 'navigate') {
                  await waitForRoute(act.route, 6000);
                  await new Promise((r) => window.setTimeout(r, 280));
                } else if (act.type === 'click_screen_control') {
                  await new Promise((r) => window.setTimeout(r, 320));
                } else if (act.type === 'set_screen_field' || act.type === 'quant_command') {
                  await new Promise((r) => window.setTimeout(r, 150));
                }
              }
            }
          })();
        }

        // Auto-fala resposta se o usuário enviou por voz, ativou Auto-Voz ou está em conversa sem mãos
        if (options?.speakReply || options?.fromVoice || voice.autoSpeak || handsFreeSessionRef.current) {
          void voice.speak(replyText, assistantId, undefined, undefined, {
            onEnded: () => {
              if (!handsFreeSessionRef.current || !isOpenRef.current) return;
              clearHandsFreeTimer();
              handsFreeRelistenTimerRef.current = window.setTimeout(() => {
                if (!handsFreeSessionRef.current || !isOpenRef.current) return;
                startVoiceTurnRef.current?.();
              }, 450);
            },
          });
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
    [
      attachedImage,
      autoExecuteActions,
      clearHandsFreeTimer,
      executeAjudaAction,
      fetchFinancialSnapshot,
      financialSnapshot,
      isSending,
      messages,
      pathname,
      activeUserId,
      voice,
    ]
  );

  const handleDiagnoseCurrentScreen = () => {
    const prompt = `Faça um diagnóstico objetivo da tela atual (${catalog.title} em ${catalog.route}): explique os botões e métricas visíveis agora, cruze com o mercado ao vivo da corretora Deriv, indique exatamente como calibrar esta tela e gere passos guiados práticos.`;
    void sendQuery(prompt, { includeAttachedImage: true });
  };

  const handleCalibrateCurrentPage = () => {
    const prompt = `Quero a melhor calibração possível para a página ${catalog.title} (${catalog.route}) hoje: diga quais valores colocar em cada parâmetro, quais botões ligar ou desligar considerando o mercado atual da Deriv, e monte um passo a passo guiado na tela.`;
    void sendQuery(prompt, { includeAttachedImage: false });
  };

  const handleClearHistory = () => {
    voice.stopSpeaking();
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

  const handleLaunchTour = useCallback(
    (steps: GuidedTourStep[], startIdx = 0, title?: string) => {
      if (!steps || steps.length === 0) return;
      setBalloonsActive(false);
      setTourSteps(steps);
      setTourTitle(title);
      setTourIndex(Math.max(0, Math.min(steps.length - 1, startIdx)));
      // Recolhe a janela em telas estreitas ou quando inicia um roteiro para dar visibilidade total ao spotlight
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setIsOpen(false);
      }
    },
    []
  );

  const handleLaunchScriptedTour = useCallback(
    (tour: ScriptedTourDefinition) => {
      handleLaunchTour(tour.steps, 0, tour.title);
    },
    [handleLaunchTour]
  );

  const handleToggleBalloons = () => {
    const next = !balloonsActive;
    if (next) {
      setTourSteps([]);
      setTourIndex(-1);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setIsOpen(false);
      }
    }
    setBalloonsActive(next);
  };

  const stopHandsFreeSession = useCallback(() => {
    clearHandsFreeTimer();
    handsFreeSessionRef.current = false;
    emptyVoiceTurnsRef.current = 0;
    setHandsFreeSessionActive(false);
    voice.cancelRecording();
    voice.stopSpeaking();
  }, [clearHandsFreeTimer, voice]);

  const startVoiceTurn = useCallback(() => {
    clearHandsFreeTimer();
    void voice.startRecording(
      (transcribedText) => {
        emptyVoiceTurnsRef.current = 0;
        if (transcribedText.trim()) {
          void sendQuery(transcribedText, {
            includeAttachedImage: true,
            fromVoice: true,
            speakReply: true,
          });
        }
      },
      {
        autoStopOnSilenceMs: 2000,
        onEmpty: () => {
          if (!handsFreeSessionRef.current || !isOpenRef.current) return;
          emptyVoiceTurnsRef.current += 1;
          if (emptyVoiceTurnsRef.current <= 3) {
            voice.setVoiceError(null);
            clearHandsFreeTimer();
            handsFreeRelistenTimerRef.current = window.setTimeout(() => {
              if (!handsFreeSessionRef.current || !isOpenRef.current) return;
              startVoiceTurnRef.current?.();
            }, 650);
          } else {
            handsFreeSessionRef.current = false;
            setHandsFreeSessionActive(false);
            voice.setVoiceError(
              'Modo sem mãos pausado após silêncio prolongado. Clique no ícone de ondas para retomar.'
            );
          }
        },
      }
    );
  }, [clearHandsFreeTimer, sendQuery, voice]);

  useEffect(() => {
    startVoiceTurnRef.current = startVoiceTurn;
  }, [startVoiceTurn]);

  const handleToggleHandsFree = useCallback(() => {
    if (handsFreeSessionRef.current) {
      stopHandsFreeSession();
      return;
    }
    setIsOpen(true);
    setActiveTab('chat');
    voice.setHandsFreeMode(true);
    voice.setAutoSpeak(true);
    voice.setVoiceError(null);
    emptyVoiceTurnsRef.current = 0;
    handsFreeSessionRef.current = true;
    setHandsFreeSessionActive(true);
    startVoiceTurn();
  }, [startVoiceTurn, stopHandsFreeSession, voice]);

  const handleMicToggle = useCallback(() => {
    if (voice.isRecording) {
      voice.stopRecording();
    } else {
      startVoiceTurn();
    }
  }, [startVoiceTurn, voice]);

  // Escuta evento global `claritas:open-ajuda-ia` para abrir o copiloto de qualquer página/botão
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOpenEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenAjudaIaOptions>).detail || {};
      setIsOpen(true);
      setActiveTab(detail.tab || 'chat');
      if (typeof detail.prefill === 'string') {
        setInputText(detail.prefill);
      }
      if (detail.autoSend && detail.prefill?.trim()) {
        void sendQuery(detail.prefill, { includeAttachedImage: false });
      } else if (detail.startVoice) {
        setActiveTab('chat');
        window.setTimeout(() => {
          handleMicToggle();
        }, 120);
      }
    };
    window.addEventListener(AJUDA_IA_OPEN_EVENT, handleOpenEvent);
    return () => window.removeEventListener(AJUDA_IA_OPEN_EVENT, handleOpenEvent);
  }, [handleMicToggle, sendQuery]);

  const toggleAutoExecuteActions = () => {
    setAutoExecuteActions((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY_AUTO_EXEC, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  if (!mounted) return null;

  const winDims = clampSize(winSize.width, winSize.height, viewport.width, viewport.height);
  const isExpandedWindow =
    winDims.width >= Math.min(680, viewport.width - 40) ||
    winDims.height >= viewport.height - getBottomReserve(viewport.width) - 48;
  const topMarketOpenCount = marketPulse
    ? marketPulse.openMarketsSummary.openForex +
      marketPulse.openMarketsSummary.openCommodities +
      marketPulse.openMarketsSummary.openCrypto
    : 0;

  return (
    <div data-claritas-help-root="true">
      {/* Modo Balões Explicativos diretamente sobre os botões/controles da tela */}
      <ScreenExplainBalloons
        active={balloonsActive}
        pathname={pathname}
        screenTitle={catalog.title}
        onClose={() => setBalloonsActive(false)}
        onAskClaritas={(prompt) => {
          setIsOpen(true);
          setActiveTab('chat');
          void sendQuery(prompt, { includeAttachedImage: false });
        }}
        onStartFullTour={() => {
          if (screenTours[0]) {
            handleLaunchScriptedTour(screenTours[0]);
          } else if (globalJourneys[0]) {
            handleLaunchScriptedTour(globalJourneys[0]);
          }
        }}
        onSpeakText={(text, id) => {
          void voice.speak(text, id);
        }}
        speakingId={voice.speakingId}
      />

      {/* Overlay do Tour Guiado Roteirizado com Narração em Áudio */}
      <FloatingTips
        steps={tourSteps}
        activeIndex={tourIndex}
        tourTitle={tourTitle}
        onStepChange={setTourIndex}
        onClose={() => {
          voice.stopSpeaking();
          setTourSteps([]);
          setTourTitle(undefined);
          setTourIndex(-1);
        }}
        autoSpeak={voice.autoSpeak}
        onToggleAutoSpeak={() => voice.setAutoSpeak(!voice.autoSpeak)}
        onSpeakStep={(text, key) => {
          void voice.speak(text, key);
        }}
        speakingId={voice.speakingId}
        onAskAboutStep={(step) => {
          setTourSteps([]);
          setTourIndex(-1);
          setIsOpen(true);
          setActiveTab('chat');
          void sendQuery(
            `Sobre o passo "${step.titulo}" na tela ${step.rotaOuAba} (alvo ${step.alvoId}): me explique com mais detalhes práticos como calibrar e usar este recurso.`,
            { includeAttachedImage: false }
          );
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
          aria-label="Abrir Ajuda IA Claritas com Voz, Mercado ao Vivo e Guia Interativo"
          title="Ajuda IA Claritas — clique para abrir ou arraste para mover"
          className="fixed z-[70] pointer-events-auto h-11 px-4 rounded-full bg-primary text-primary-foreground border border-primary/20 shadow-lg hover:shadow-xl hover:bg-primary/95 active:scale-[0.98] transition-shadow flex items-center gap-2 select-none touch-none cursor-grab active:cursor-grabbing"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="font-headline text-[13.5px] font-semibold tracking-tight whitespace-nowrap">
            Ajuda IA
          </span>
          {(voice.speakingId || voice.isRecording) && (
            <Volume2 className="h-3.5 w-3.5 shrink-0 opacity-90" />
          )}
        </button>
      )}

      {/* Janela Flutuante Arrastável da Ajuda IA Claritas */}
      {isOpen && (
        <section
          role="dialog"
          aria-label="Ajuda IA Claritas"
          style={{
            left: winPos.x,
            top: winPos.y,
            width: winDims.width,
            height: winDims.height,
          }}
          className="fixed z-[70] pointer-events-auto flex flex-col rounded-2xl border border-border bg-card text-card-foreground shadow-2xl overflow-hidden"
        >
          {/* Cabeçalho Arrastável */}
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
                variant={balloonsActive ? 'secondary' : 'ghost'}
                size="icon"
                onClick={handleToggleBalloons}
                className={`h-8 w-8 sm:h-7 sm:w-7 ${
                  balloonsActive ? 'text-primary bg-primary/12' : 'text-muted-foreground hover:text-foreground'
                }`}
                title="Ativar Balões Explicativos sobre os botões desta tela"
                aria-label="Ativar Balões Explicativos na tela"
              >
                <MousePointerClick className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant={handsFreeSessionActive ? 'secondary' : 'ghost'}
                size="icon"
                onClick={handleToggleHandsFree}
                className={`h-8 w-8 sm:h-7 sm:w-7 ${
                  handsFreeSessionActive
                    ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 ring-1 ring-emerald-500/40'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                title={
                  handsFreeSessionActive
                    ? 'Conversa natural sem mãos ativa (clique para encerrar)'
                    : 'Ativar conversa natural sem mãos (pausa de 2s envia e volta a ouvir)'
                }
                aria-label={
                  handsFreeSessionActive
                    ? 'Encerrar conversa natural sem mãos'
                    : 'Iniciar conversa natural sem mãos'
                }
              >
                <AudioLines className={`h-3.5 w-3.5 ${handsFreeSessionActive ? 'animate-pulse' : ''}`} />
              </Button>
              <Button
                type="button"
                variant={voice.autoSpeak ? 'secondary' : 'ghost'}
                size="icon"
                onClick={() => {
                  if (voice.speakingId) voice.stopSpeaking();
                  voice.setAutoSpeak(!voice.autoSpeak);
                }}
                className={`h-8 w-8 sm:h-7 sm:w-7 ${
                  voice.autoSpeak ? 'text-primary bg-primary/12' : 'text-muted-foreground hover:text-foreground'
                }`}
                title={voice.autoSpeak ? 'Auto-voz ligada (clique para silenciar)' : 'Ativar resposta falada automática'}
                aria-label={voice.autoSpeak ? 'Desativar auto-voz' : 'Ativar auto-voz'}
              >
                {voice.autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleCycleWindowSize}
                className="h-8 w-8 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                title={
                  isExpandedWindow
                    ? 'Alternar tamanho da janela (restaurar / expandir)'
                    : 'Ampliar largura e altura da janela de Ajuda IA'
                }
                aria-label="Alternar tamanho da janela de Ajuda IA"
              >
                {isExpandedWindow ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleResetPositions}
                className="h-8 w-8 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                title="Restaurar posição e tamanho padrão"
                aria-label="Restaurar posição e tamanho padrão"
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
                onClick={() => {
                  stopHandsFreeSession();
                  setIsOpen(false);
                }}
                className="h-8 w-8 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                title="Fechar Ajuda IA"
                aria-label="Fechar Ajuda IA"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Barra de Navegação Segmentada: Chat & Voz | Copiloto | Roteiros | Mercado */}
          <div className="px-3 py-2 border-b border-border/70 bg-background/70 flex items-center justify-between gap-1.5 shrink-0">
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-muted/60 border border-border/60 overflow-x-auto">
              {(
                [
                  { id: 'chat', label: 'Chat' },
                  { id: 'copiloto', label: 'Copiloto' },
                  { id: 'roteiros', label: 'Roteiros' },
                  { id: 'mercado', label: 'Mercado' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowVoiceSettings((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-muted/60 transition-colors whitespace-nowrap shrink-0"
              title="Escolher voz neural PT-BR gratuita e velocidade do áudio"
            >
              <Volume2 className="h-3 w-3 text-primary/80" />
              <span>{getClaritasVoiceShortLabel(voice.selectedVoice)}</span>
            </button>
          </div>

          {/* Seletor compacto de Voz Neural PT-BR Gratuita & Velocidade */}
          {showVoiceSettings && (
            <div className="px-3.5 py-2 border-b border-border/70 bg-muted/25 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <label htmlFor="claritas-voice-select" className="text-muted-foreground whitespace-nowrap">
                  Voz:
                </label>
                <select
                  id="claritas-voice-select"
                  value={voice.selectedVoice}
                  onChange={(e) => voice.setSelectedVoice(e.target.value as ClaritasVoiceOption)}
                  className="h-7 rounded-md border border-input bg-background px-2 text-[11px] text-foreground max-w-[195px]"
                >
                  {CLARITAS_VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    void voice.speak(
                      'Olá! Eu sou a Claritas com voz neural brasileira gratuita, pronta para te guiar e calibrar suas telas.',
                      'claritas-voice-preview'
                    )
                  }
                  className={`h-7 px-2 rounded-md border text-[11px] whitespace-nowrap transition-colors ${
                    voice.speakingId === 'claritas-voice-preview'
                      ? 'bg-primary text-primary-foreground border-primary font-medium'
                      : 'bg-background border-border/80 text-foreground hover:bg-muted/70'
                  }`}
                  title="Ouvir uma amostra da voz selecionada"
                >
                  {voice.speakingId === 'claritas-voice-preview' ? 'Parar' : 'Testar'}
                </button>
              </div>
              <div className="flex items-center gap-1">
                {[1.0, 1.15, 1.3].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => voice.setPlaybackRate(rate)}
                    className={`px-2 py-0.5 rounded text-[11px] tabular-nums whitespace-nowrap ${
                      voice.playbackRate === rate
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'bg-background border border-border/70 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {rate.toFixed(rate === 1 ? 0 : 2)}x
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Aviso se nenhuma chave de IA estiver configurada */}
          {status && !status.configured && (
            <div className="mx-3.5 mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-300 shrink-0">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Nenhuma chave de IA encontrada no servidor. Configure <strong>GEMINI_API_KEY</strong> ou{' '}
                <strong>NVIDIA_API_KEY</strong> nos Secrets do ambiente.
              </span>
            </div>
          )}

          {/* ================= ABA: COPILOTO FINANCEIRO & LANÇAMENTOS ================= */}
          {activeTab === 'copiloto' && (
            <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
              {/* Cabeçalho + Atualização */}
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="font-headline text-xs font-semibold text-foreground flex items-center gap-1.5">
                    <Wallet className="h-3.5 w-3.5 text-primary" />
                    Copiloto Financeiro & Radar Real
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Lance receitas, despesas, metas e orçamento por voz ou texto.
                  </p>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={isLoadingFinancial}
                  onClick={() => void fetchFinancialSnapshot()}
                  className="h-7 w-7 shrink-0"
                  title="Atualizar dados financeiros"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isLoadingFinancial ? 'animate-spin' : ''}`} />
                </Button>
              </div>

              {/* Ação principal por voz */}
              <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-foreground">
                    Lançamento rápido por voz
                  </span>
                  <button
                    type="button"
                    onClick={toggleAutoExecuteActions}
                    className={`text-[10.5px] px-2 py-0.5 rounded-md border transition-colors whitespace-nowrap ${
                      autoExecuteActions
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-medium'
                        : 'bg-background border-border text-muted-foreground'
                    }`}
                    title="Quando ativo, lançamentos ditados ou digitados são salvos automaticamente"
                  >
                    {autoExecuteActions ? 'Auto-salvar: ON' : 'Confirmar antes: ON'}
                  </button>
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Diga por exemplo: <em>&ldquo;Gastei 85 reais no mercado hoje&rdquo;</em>,{' '}
                  <em>&ldquo;Recebi 5000 de salário&rdquo;</em> ou{' '}
                  <em>&ldquo;Criar meta reserva de 15 mil&rdquo;</em>.
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={handsFreeSessionActive ? 'destructive' : 'default'}
                    onClick={handleToggleHandsFree}
                    className="h-8 text-[11.5px] whitespace-nowrap"
                  >
                    <AudioLines className="h-3.5 w-3.5 mr-1.5" />
                    {handsFreeSessionActive ? 'Encerrar Sem Mãos' : 'Conversa Sem Mãos'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSending}
                    onClick={() =>
                      void sendQuery(
                        'Analise minha situação financeira real agora (saldo, gastos por categoria, metas e eventuais logs de operações) e me dê um diagnóstico estratégico prático com 3 recomendações prioritárias.',
                        { includeAttachedImage: false }
                      )
                    }
                    className="h-8 text-[11.5px] whitespace-nowrap"
                  >
                    <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                    Diagnóstico IA
                  </Button>
                </div>
              </div>

              {/* KPIs Financeiros Reais */}
              {!activeUserId ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                  Faça login na sua conta Claritas para visualizar seu saldo real, orçamento, metas e salvar lançamentos pelo Copiloto.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-border/80 bg-background p-2">
                      <span className="text-[10px] text-muted-foreground block">Saldo</span>
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          (financialSnapshot?.summary.balance ?? 0) < 0
                            ? 'text-destructive'
                            : 'text-foreground'
                        }`}
                      >
                        R$ {(financialSnapshot?.summary.balance ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="rounded-lg border border-border/80 bg-background p-2">
                      <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                        <TrendingUp className="h-2.5 w-2.5 text-emerald-500" /> Receitas
                      </span>
                      <span className="text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        R$ {(financialSnapshot?.summary.income ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="rounded-lg border border-border/80 bg-background p-2">
                      <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                        <TrendingDown className="h-2.5 w-2.5 text-rose-500" /> Despesas
                      </span>
                      <span className="text-xs font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        R$ {(financialSnapshot?.summary.expenses ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                  {/* Radar Real de Orçamento, Metas e Trading */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Radar Estratégico (dados reais)
                    </p>
                    {(() => {
                      const items: Array<{ key: string; tone: 'risk' | 'ok' | 'info'; title: string; detail: string }> = [];
                      const budgets = financialSnapshot?.budgets || [];
                      for (const b of budgets) {
                        if (b.budgeted > 0) {
                          const pct = (b.spent / b.budgeted) * 100;
                          if (pct >= 80) {
                            items.push({
                              key: `budget-${b.name}`,
                              tone: pct >= 100 ? 'risk' : 'info',
                              title: `Orçamento ${b.name}: ${pct.toFixed(0)}% usado`,
                              detail: `R$ ${b.spent.toFixed(2)} de R$ ${b.budgeted.toFixed(2)}.`,
                            });
                          }
                        }
                      }
                      const goals = financialSnapshot?.goals || [];
                      if (goals.length > 0) {
                        const topGoal = goals[0];
                        const pct = topGoal.targetAmount > 0 ? Math.min(100, (topGoal.currentAmount / topGoal.targetAmount) * 100) : 0;
                        items.push({
                          key: 'goal-0',
                          tone: 'ok',
                          title: `Meta: ${topGoal.name} (${pct.toFixed(0)}%)`,
                          detail: `R$ ${topGoal.currentAmount.toFixed(2)} / R$ ${topGoal.targetAmount.toFixed(2)} (${goals.length} ativa${goals.length > 1 ? 's' : ''}).`,
                        });
                      } else {
                        items.push({
                          key: 'no-goals',
                          tone: 'info',
                          title: 'Nenhuma meta cadastrada',
                          detail: 'Peça por voz ou texto: "Criar meta reserva de emergência de 10000".',
                        });
                      }
                      if (financialSnapshot?.tradingSummary) {
                        const ts = financialSnapshot.tradingSummary;
                        const wr = ts.totalLogs > 0 ? ((ts.wins / ts.totalLogs) * 100).toFixed(0) : '0';
                        items.push({
                          key: 'trading-logs',
                          tone: ts.netProfitUsd >= 0 ? 'ok' : 'risk',
                          title: `Operações registradas: ${ts.totalLogs} (${wr}% acerto)`,
                          detail: `Resultado acumulado: $${ts.netProfitUsd.toFixed(2)} USD.`,
                        });
                      }
                      if (items.length === 0) {
                        items.push({
                          key: 'clean',
                          tone: 'ok',
                          title: 'Orçamento sob controle',
                          detail: 'Nenhuma categoria ultrapassou 80% do limite definido.',
                        });
                      }
                      return items.slice(0, 4).map((it) => (
                        <div
                          key={it.key}
                          className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                            it.tone === 'risk'
                              ? 'border-destructive/35 bg-destructive/5'
                              : it.tone === 'ok'
                                ? 'border-emerald-500/30 bg-emerald-500/5'
                                : 'border-border/80 bg-muted/25'
                          }`}
                        >
                          <p className="font-medium text-foreground">{it.title}</p>
                          <p className="text-muted-foreground">{it.detail}</p>
                        </div>
                      ));
                    })()}
                  </div>
                </>
              )}

              {/* Atalhos de preenchimento rápido */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Atalhos rápidos de comando
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setActiveTab('chat');
                      setInputText('Lançar despesa de R$ ');
                    }}
                    className="h-8 text-[11px] justify-start whitespace-nowrap"
                  >
                    <PlusCircle className="h-3.5 w-3.5 mr-1.5 text-rose-500" />
                    Nova despesa
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setActiveTab('chat');
                      setInputText('Lançar receita de R$ ');
                    }}
                    className="h-8 text-[11px] justify-start whitespace-nowrap"
                  >
                    <PlusCircle className="h-3.5 w-3.5 mr-1.5 text-emerald-500" />
                    Nova receita
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setActiveTab('chat');
                      setInputText('Criar meta financeira ');
                    }}
                    className="h-8 text-[11px] justify-start whitespace-nowrap"
                  >
                    <Target className="h-3.5 w-3.5 mr-1.5 text-primary" />
                    Criar meta
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setActiveTab('chat');
                      setInputText('Ajustar orçamento de Alimentação para R$ ');
                    }}
                    className="h-8 text-[11px] justify-start whitespace-nowrap"
                  >
                    <PiggyBank className="h-3.5 w-3.5 mr-1.5 text-amber-500" />
                    Ajustar limite
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ================= ABA: ROTEIROS & BALÕES EXPLICATIVOS ================= */}
          {activeTab === 'roteiros' && (
            <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5">
              {/* Cartão Balões Explicativos */}
              <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-headline text-xs font-semibold text-foreground">
                      Balões Explicativos na Tela
                    </h4>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
                      Marca cada botão e painel de <strong>{catalog.title}</strong> com um número clicável, explicação, dica de calibração e narração em voz.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleToggleBalloons}
                  className="w-full h-8 text-xs whitespace-nowrap"
                >
                  <MousePointerClick className="h-3.5 w-3.5 mr-1.5" />
                  {balloonsActive ? 'Desativar Balões na Tela' : 'Ativar Balões Explicativos Aqui'}
                </Button>
              </div>

              {/* Roteiros da Tela Atual */}
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Passo a passo roteirizado · {catalog.title}
                </p>
                {screenTours.length > 0 ? (
                  <div className="space-y-2">
                    {screenTours.map((tour) => (
                      <div
                        key={tour.id}
                        className="rounded-xl border border-border/80 bg-background p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h5 className="text-xs font-semibold text-foreground leading-snug">
                              {tour.title}
                            </h5>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {tour.level} · {tour.steps.length} passos · ~{tour.estimatedMinutes} min
                            </p>
                          </div>
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                          {tour.subtitle}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => handleLaunchScriptedTour(tour)}
                          className="w-full h-8 text-xs whitespace-nowrap"
                        >
                          <Compass className="h-3.5 w-3.5 mr-1.5" />
                          Iniciar Roteiro Passo a Passo
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Use os Balões Explicativos acima ou peça à Claritas no Chat um roteiro personalizado para esta tela.
                  </p>
                )}
              </div>

              {/* Jornadas Multi-Página */}
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Jornadas completas entre páginas
                </p>
                <div className="space-y-2">
                  {globalJourneys.map((journey) => (
                    <div
                      key={journey.id}
                      className="rounded-xl border border-border/70 bg-muted/20 p-3 space-y-2"
                    >
                      <div>
                        <h5 className="text-xs font-semibold text-foreground leading-snug">
                          {journey.title}
                        </h5>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {journey.level} · {journey.steps.length} passos · ~{journey.estimatedMinutes} min
                        </p>
                      </div>
                      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                        {journey.subtitle}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleLaunchScriptedTour(journey)}
                        className="w-full h-8 text-xs whitespace-nowrap"
                      >
                        <Compass className="h-3.5 w-3.5 mr-1.5" />
                        Seguir Jornada Guiada
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Receita rápida de calibração desta tela */}
              {catalog.calibrationPlaybook && (
                <div className="rounded-xl border border-border/80 bg-background p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
                      Resumo de calibração · {catalog.title}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void voice.speak(
                          `Resumo de calibração para ${catalog.title}. ${catalog.calibrationPlaybook}`,
                          `playbook-${catalog.route}`
                        )
                      }
                      className="text-muted-foreground hover:text-primary p-1 rounded"
                      title="Ouvir resumo de calibração"
                    >
                      {voice.speakingId === `playbook-${catalog.route}` ? (
                        <VolumeX className="h-3.5 w-3.5 text-primary" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    {catalog.calibrationPlaybook}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ================= ABA: MERCADO AO VIVO DERIV ================= */}
          {activeTab === 'mercado' && (
            <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="font-headline text-xs font-semibold text-foreground">
                    Pulso ao Vivo · Corretora Deriv
                  </h4>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {marketPulse?.ok
                      ? `Forex: ${marketPulse.openMarketsSummary.openForex} · Ouro/Comm: ${marketPulse.openMarketsSummary.openCommodities} · Cripto: ${marketPulse.openMarketsSummary.openCrypto} abertos`
                      : 'Consultando feed público da Deriv...'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isLoadingMarket}
                  onClick={() => void fetchMarketPulse(true)}
                  className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                >
                  <RefreshCw className={`h-3 w-3 mr-1 ${isLoadingMarket ? 'animate-spin' : ''}`} />
                  Atualizar
                </Button>
              </div>

              {marketPulse?.nyRolloverWarning.active && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{marketPulse.nyRolloverWarning.message}</span>
                </div>
              )}

              {isLoadingMarket && !marketPulse && (
                <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/25 p-3 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <span>Baixando velas 1m e regimes VR(4) ao vivo da Deriv...</span>
                </div>
              )}

              {marketPulse && !marketPulse.ok && (
                <div className="rounded-lg border border-destructive/35 bg-destructive/10 p-3 text-xs text-destructive">
                  {marketPulse.error || 'Não foi possível obter os preços da Deriv neste momento.'}
                </div>
              )}

              {marketPulse && marketPulse.assets.length > 0 && (
                <div className="rounded-xl border border-border overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                        <th className="py-1.5 px-2.5 text-left font-medium">Ativo</th>
                        <th className="py-1.5 px-2 text-right font-medium">Preço</th>
                        <th className="py-1.5 px-2 text-right font-medium">1h</th>
                        <th className="py-1.5 px-2.5 text-right font-medium">VR4 / Regime</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {marketPulse.assets.map((asset) => {
                        const up = (asset.change60mPct ?? 0) >= 0;
                        const regimeLabel =
                          asset.regime === 'PERSISTENTE'
                            ? 'Tendência'
                            : asset.regime === 'REVERSIVO'
                              ? 'Reversão'
                              : asset.regime === 'ALEATORIO'
                                ? 'Ruído'
                                : 'n/d';
                        return (
                          <tr
                            key={asset.symbol}
                            onClick={() =>
                              void sendQuery(
                                `Analise ${asset.label} (${asset.symbol}) com os dados ao vivo da Deriv agora e diga qual laboratório e calibração devo usar nele.`,
                                { includeAttachedImage: false }
                              )
                            }
                            className="hover:bg-muted/35 cursor-pointer transition-colors"
                            title={`Clique para perguntar à Claritas sobre ${asset.label}`}
                          >
                            <td className="py-2 px-2.5">
                              <div className="font-medium text-foreground truncate max-w-[125px]">
                                {asset.label}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {asset.isOpen ? 'Aberto' : 'Fechado'} · ATR{' '}
                                {asset.atr14Bps !== null ? `${asset.atr14Bps}bps` : 'n/d'}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums text-foreground">
                              {asset.spot !== null ? asset.spot : '—'}
                            </td>
                            <td
                              className={`py-2 px-2 text-right font-mono tabular-nums ${
                                asset.change60mPct === null
                                  ? 'text-muted-foreground'
                                  : up
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {asset.change60mPct !== null
                                ? `${up ? '+' : ''}${asset.change60mPct.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              <div className="text-foreground">
                                {asset.vr4 !== null ? asset.vr4.toFixed(2) : '—'}
                              </div>
                              <div className="text-[10px] font-sans text-muted-foreground">
                                {regimeLabel}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={isSending}
                  onClick={() =>
                    void sendQuery(
                      'Faça um briefing completo em áudio/texto do mercado atual na Deriv (Forex, Ouro, Cripto e Sintéticos), indicando quais ativos têm melhor regime VR(4) agora e qual laboratório devo abrir.',
                      { includeAttachedImage: false }
                    )
                  }
                  className="h-8 text-[11.5px] whitespace-nowrap"
                >
                  <Activity className="h-3.5 w-3.5 mr-1.5" />
                  Briefing do Mercado
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSending}
                  onClick={handleCalibrateCurrentPage}
                  className="h-8 text-[11.5px] whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
                  Calibrar esta Tela
                </Button>
              </div>
            </div>
          )}

          {/* ================= ABA: CHAT & VOZ ================= */}
          {activeTab === 'chat' && (
            <>
              {/* Barra contextual rápida */}
              <div className="px-3.5 py-2 border-b border-border/70 bg-background/60 flex items-center justify-between gap-1.5 shrink-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isSending}
                    onClick={handleDiagnoseCurrentScreen}
                    className="h-7 px-2.5 text-[11.5px] font-medium bg-primary/10 text-primary hover:bg-primary/15 border border-primary/20 whitespace-nowrap"
                  >
                    <ScanSearch className="h-3.5 w-3.5 mr-1" />
                    Diagnosticar
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isSending}
                    onClick={handleCalibrateCurrentPage}
                    className="h-7 px-2.5 text-[11.5px] font-medium whitespace-nowrap"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 mr-1" />
                    Calibrar
                  </Button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={toggleAutoExecuteActions}
                    className={`text-[10.5px] px-2 py-1 rounded-md border transition-colors whitespace-nowrap ${
                      autoExecuteActions
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-medium'
                        : 'bg-background border-border text-muted-foreground hover:text-foreground'
                    }`}
                    title="Quando ativo, a Claritas abre telas, edita variáveis, salva lançamentos e executa comandos Demo automaticamente"
                  >
                    {autoExecuteActions ? 'Auto: ON' : 'Auto: OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSuggestions((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground px-1.5 py-1 rounded-md hover:bg-muted/60 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Sugestões</span>
                    {showSuggestions ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Sugestões Contextuais */}
              {showSuggestions && (
                <div className="px-3.5 py-2 border-b border-border/70 bg-muted/20 shrink-0 space-y-2">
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
                  <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 space-y-2.5">
                    <p className="font-headline text-[13px] font-semibold text-foreground">
                      Claritas pronta em {catalog.title}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {catalog.purpose}
                    </p>
                    <p className="text-[11.5px] text-muted-foreground">
                      Converse por <strong className="text-foreground">voz ou texto</strong> para{' '}
                      <strong className="text-foreground">lançar despesas, receitas, metas e orçamento</strong>, consulte o{' '}
                      <strong className="text-foreground">mercado ao vivo da Deriv</strong>
                      {topMarketOpenCount > 0 ? ` (${topMarketOpenCount} mercados reais abertos agora)` : ''}, ative os{' '}
                      <strong className="text-foreground">Balões Explicativos</strong> ou siga um{' '}
                      <strong className="text-foreground">Roteiro Passo a Passo</strong>.
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setActiveTab('copiloto')}
                        className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                      >
                        <Wallet className="h-3 w-3 mr-1" />
                        Copiloto & Finanças
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleToggleBalloons}
                        className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                      >
                        <MousePointerClick className="h-3 w-3 mr-1" />
                        Balões Explicativos
                      </Button>
                      {screenTours[0] && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleLaunchScriptedTour(screenTours[0])}
                          className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                        >
                          <Compass className="h-3 w-3 mr-1" />
                          Tour desta Tela
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const isSpeakingThis = voice.speakingId === msg.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[94%] rounded-xl px-3 py-2.5 ${
                            isUser
                              ? 'bg-primary text-primary-foreground text-[13px] leading-relaxed'
                              : 'bg-muted/45 border border-border/80 text-foreground w-full'
                          }`}
                        >
                          {isUser ? (
                            <div>
                              <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                              <div className="mt-1 flex items-center gap-2 text-[10.5px] opacity-85">
                                {msg.fromVoice && (
                                  <span className="inline-flex items-center gap-1">
                                    <Mic className="h-3 w-3" />
                                    Voz
                                  </span>
                                )}
                                {msg.hasImage && (
                                  <span className="inline-flex items-center gap-1">
                                    <ImagePlus className="h-3 w-3" />
                                    Print anexado
                                  </span>
                                )}
                              </div>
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
                                    Privacidade: {msg.redactedCount} dado(s) sensível(is) mascarado(s).
                                  </span>
                                </div>
                              )}

                              {/* Ações Executáveis (Lançamentos, Metas, Orçamento e Navegação) */}
                              {msg.acoes && msg.acoes.length > 0 && (
                                <div className="pt-2 border-t border-border/70 space-y-1.5">
                                  {msg.acoes.map((act, aIdx) => {
                                    const actKey = `${msg.id}:${aIdx}`;
                                    const fb = actionFeedback[actKey];
                                    const alreadyDone =
                                      fb?.status === 'done' ||
                                      Boolean(msg.executedActionKeys?.includes(actKey));
                                    const isRunning = fb?.status === 'running';

                                    let title = '';
                                    let subtitle = '';
                                    let ctaLabel = 'Salvar';
                                    let doneLabel = 'Salvo';
                                    if (act.type === 'add_transaction') {
                                      const prefix = act.transactionType === 'income' ? '+' : '-';
                                      title = `${act.transactionType === 'income' ? 'Receita' : 'Despesa'}: ${act.description}`;
                                      subtitle = `${prefix}R$ ${act.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · ${act.category} · ${act.date}`;
                                    } else if (act.type === 'update_transaction') {
                                      title = `Editar lançamento: ${act.description || act.matchDescription || act.transactionId || ''}`;
                                      const parts: string[] = [];
                                      if (typeof act.amount === 'number') {
                                        parts.push(`R$ ${act.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
                                      }
                                      if (act.category) parts.push(act.category);
                                      if (act.date) parts.push(act.date);
                                      subtitle = parts.join(' · ') || 'Atualizar registro existente';
                                      ctaLabel = 'Atualizar';
                                      doneLabel = 'Atualizado';
                                    } else if (act.type === 'delete_transaction') {
                                      title = `Excluir lançamento: ${act.matchDescription || act.transactionId || ''}`;
                                      subtitle = 'Remover registro existente';
                                      ctaLabel = 'Excluir';
                                      doneLabel = 'Excluído';
                                    } else if (act.type === 'add_goal') {
                                      title = `Meta: ${act.name}`;
                                      subtitle = `Alvo R$ ${act.targetAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}${act.deadline ? ` · Prazo ${act.deadline}` : ''}`;
                                    } else if (act.type === 'update_goal') {
                                      title = `Editar meta: ${act.name || act.matchName || act.goalId || ''}`;
                                      const parts: string[] = [];
                                      if (typeof act.currentAmount === 'number') {
                                        parts.push(`Atual R$ ${act.currentAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
                                      }
                                      if (typeof act.targetAmount === 'number') {
                                        parts.push(`Alvo R$ ${act.targetAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
                                      }
                                      if (act.deadline) parts.push(`Prazo ${act.deadline}`);
                                      subtitle = parts.join(' · ') || 'Atualizar meta existente';
                                      ctaLabel = 'Atualizar';
                                      doneLabel = 'Atualizada';
                                    } else if (act.type === 'delete_goal') {
                                      title = `Excluir meta: ${act.matchName || act.goalId || ''}`;
                                      subtitle = 'Remover meta existente';
                                      ctaLabel = 'Excluir';
                                      doneLabel = 'Excluída';
                                    } else if (act.type === 'update_budget_limit') {
                                      title = `Orçamento: ${act.category}`;
                                      subtitle = `Limite R$ ${act.newLimit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
                                    } else if (act.type === 'rename_budget_category') {
                                      title = `Renomear: ${act.oldCategory} → ${act.newCategory}`;
                                      subtitle =
                                        typeof act.newLimit === 'number'
                                          ? `Novo limite R$ ${act.newLimit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                                          : 'Atualizar nome da categoria no orçamento';
                                      ctaLabel = 'Renomear';
                                      doneLabel = 'Renomeada';
                                    } else if (act.type === 'delete_budget_category') {
                                      title = `Remover categoria: ${act.category}`;
                                      subtitle = 'Excluir categoria do orçamento mensal';
                                      ctaLabel = 'Remover';
                                      doneLabel = 'Removida';
                                    } else if (act.type === 'quant_command') {
                                      const opLabels: Record<string, string> = {
                                        set_params: 'Ajustar Quant Strike Suite',
                                        execute_order: 'Executar ordem na Quant Suite',
                                        start_auto_arena: 'Iniciar Auto-Arena Quant',
                                        stop_auto_arena: 'Pausar Auto-Arena Quant',
                                        start_autopilot: 'Iniciar Piloto Automático',
                                        stop_autopilot: 'Pausar Piloto Automático',
                                        close_open_positions: 'Fechar posições (Scalp)',
                                        run_radar_scan: 'Varredura do Radar Quant',
                                        run_backtest: 'Rodar Backtest Quant',
                                      };
                                      title = opLabels[act.op] || `Quant Suite: ${act.op}`;
                                      const paramSummary: string[] = [];
                                      if (act.params?.symbol) paramSummary.push(act.params.symbol);
                                      if (act.params?.accountType) paramSummary.push(act.params.accountType.toUpperCase());
                                      if (act.params?.commandMode) paramSummary.push(`Modo ${act.params.commandMode}`);
                                      if (act.params?.direction) paramSummary.push(act.params.direction.toUpperCase());
                                      if (typeof act.params?.stakeUsd === 'number') paramSummary.push(`$${act.params.stakeUsd}`);
                                      if (typeof act.params?.maxDailyLossUsd === 'number') paramSummary.push(`Stop $${act.params.maxDailyLossUsd}`);
                                      if (typeof act.params?.maxConsecutiveLosses === 'number') {
                                        paramSummary.push(
                                          act.params.maxConsecutiveLosses === 0
                                            ? 'Perdas seg. OFF'
                                            : `Máx ${act.params.maxConsecutiveLosses} perdas seg.`
                                        );
                                      }
                                      if (act.params?.martingaleEnabled) {
                                        paramSummary.push(
                                          `Martingale ${act.params.martingaleMode || 'soros_gale'}${act.params.martingaleMaxSteps ? ` (${act.params.martingaleMaxSteps}g)` : ''}`
                                        );
                                      } else if (act.params?.martingaleEnabled === false) {
                                        paramSummary.push('Martingale OFF');
                                      }
                                      subtitle = paramSummary.join(' · ') || 'Comando direto na Quant Strike Suite';
                                      ctaLabel = act.op === 'execute_order' ? 'Executar' : 'Aplicar';
                                      doneLabel = 'Executado';
                                    } else if (act.type === 'navigate') {
                                      title = act.label || `Abrir ${act.route}`;
                                      subtitle = act.route;
                                    } else if (act.type === 'set_screen_field') {
                                      title = `Variável: ${act.field}`;
                                      subtitle = `Novo valor: ${act.value}`;
                                      ctaLabel = 'Aplicar';
                                      doneLabel = 'Aplicado';
                                    } else if (act.type === 'click_screen_control') {
                                      title = `${act.controlKind === 'tab' ? 'Aba' : 'Controle'}: ${act.target}`;
                                      subtitle =
                                        act.controlKind === 'tab'
                                          ? 'Alternar aba na tela'
                                          : 'Acionar controle na tela';
                                      ctaLabel = 'Acionar';
                                      doneLabel = 'Executado';
                                    }

                                    return (
                                      <div
                                        key={actKey}
                                        className="rounded-lg border border-border/80 bg-background/90 p-2.5 space-y-1.5"
                                      >
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="min-w-0">
                                            <p className="text-[11.5px] font-semibold text-foreground truncate">
                                              {title}
                                            </p>
                                            <p className="text-[10.5px] text-muted-foreground truncate">
                                              {subtitle}
                                            </p>
                                          </div>
                                          {act.type === 'navigate' ? (
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="secondary"
                                              onClick={() => void executeAjudaAction(msg.id, aIdx, act)}
                                              className="h-7 px-2 text-[11px] shrink-0 whitespace-nowrap"
                                            >
                                              Abrir
                                              <ArrowUpRight className="h-3 w-3 ml-1" />
                                            </Button>
                                          ) : alreadyDone ? (
                                            <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                                              <CheckCircle2 className="h-3.5 w-3.5" />
                                              {doneLabel}
                                            </span>
                                          ) : (
                                            <Button
                                              type="button"
                                              size="sm"
                                              disabled={isRunning}
                                              onClick={() => void executeAjudaAction(msg.id, aIdx, act)}
                                              className="h-7 px-2.5 text-[11px] shrink-0 whitespace-nowrap"
                                            >
                                              {isRunning ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : (
                                                ctaLabel
                                              )}
                                            </Button>
                                          )}
                                        </div>
                                        {fb?.status === 'done' && fb.message && (
                                          <p className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                                            {fb.message}
                                          </p>
                                        )}
                                        {fb?.status === 'error' && (
                                          <p className="text-[10.5px] text-destructive">{fb.message}</p>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Passos Guiados Interativos */}
                              {msg.passosGuiados && msg.passosGuiados.length > 0 && (
                                <div className="pt-2 border-t border-border/70 space-y-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => handleLaunchTour(msg.passosGuiados || [], 0)}
                                    className="w-full h-8 text-xs font-medium justify-center whitespace-nowrap"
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
                                            {step.dicaCalibracao ? ` · ${step.dicaCalibracao}` : ''}
                                          </p>
                                        </div>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Ações da resposta (Ouvir + Copiar) */}
                              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/50">
                                <span className="text-[10px] text-muted-foreground/80 truncate">
                                  {msg.financialSnapshotUsed ? 'Finanças reais · ' : ''}
                                  {msg.marketSnapshotUsed ? 'Deriv ao vivo · ' : ''}
                                  {msg.provider === 'gemini' ? 'Gemini' : 'Claritas IA'}
                                </span>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => void voice.speak(msg.content, msg.id)}
                                    className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded transition-colors whitespace-nowrap ${
                                      isSpeakingThis
                                        ? 'bg-primary/12 text-primary font-medium'
                                        : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                                    }`}
                                  >
                                    {voice.isGeneratingAudio && isSpeakingThis ? (
                                      <>
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                        <span>Gerando…</span>
                                      </>
                                    ) : isSpeakingThis ? (
                                      <>
                                        <VolumeX className="h-3 w-3" />
                                        <span>Parar</span>
                                      </>
                                    ) : (
                                      <>
                                        <Volume2 className="h-3 w-3" />
                                        <span>Ouvir</span>
                                      </>
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => void handleCopyMessage(msg)}
                                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground px-1.5 py-0.5 rounded hover:bg-muted transition-colors whitespace-nowrap"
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
                    <span>Cruzando tela {catalog.title} com o mercado ao vivo da Deriv…</span>
                  </div>
                )}

                {(errorBanner || voice.voiceError) && (
                  <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span className="flex-1 leading-relaxed">{errorBanner || voice.voiceError}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorBanner(null);
                        voice.setVoiceError(null);
                      }}
                      aria-label="Fechar aviso"
                      className="opacity-70 hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Rodapé: Gravação de Voz + Print + Campo de Mensagem */}
              <div className="border-t border-border/80 bg-background/85 p-3 space-y-2 shrink-0">
                {/* Barra ativa de Conversa Sem Mãos quando Claritas está pensando ou falando */}
                {handsFreeSessionActive && !voice.isRecording && !voice.isTranscribing && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <AudioLines className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground truncate">
                          {isSending
                            ? 'Sem mãos · Pensando na resposta…'
                            : voice.isGeneratingAudio
                              ? 'Sem mãos · Preparando voz…'
                              : voice.speakingId
                                ? 'Sem mãos · Claritas falando…'
                                : 'Sem mãos · Retomando escuta…'}
                        </p>
                        <p className="text-[10.5px] text-muted-foreground truncate">
                          {voice.speakingId
                            ? 'O microfone reabre automaticamente ao terminar'
                            : 'Pausa de 2s envia sua fala automaticamente'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {voice.speakingId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={startVoiceTurn}
                          className="h-7 px-2 text-[11px] whitespace-nowrap"
                          title="Interromper a fala da Claritas e falar agora"
                        >
                          Falar agora
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={stopHandsFreeSession}
                        className="h-7 px-2 text-[11px] text-destructive hover:text-destructive whitespace-nowrap"
                      >
                        Encerrar
                      </Button>
                    </div>
                  </div>
                )}

                {/* Barra ativa de gravação ou transcrição de voz (com detecção de pausa de 2s) */}
                {(voice.isRecording || voice.isTranscribing) && (
                  <div className="rounded-lg border border-primary/35 bg-primary/8 px-2.5 py-2 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {voice.isTranscribing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                        ) : (
                          <span
                            className={`inline-flex h-2.5 w-2.5 rounded-full animate-pulse shrink-0 ${
                              handsFreeSessionActive ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="font-medium text-foreground tabular-nums">
                            {voice.isTranscribing
                              ? 'Transcrevendo sua fala…'
                              : voice.silenceCountdownMs !== null
                                ? `Respondendo em ${(voice.silenceCountdownMs / 1000).toFixed(1)}s…`
                                : handsFreeSessionActive
                                  ? voice.hasDetectedSpeech
                                    ? `Sem mãos · Ouvindo · ${formatRecordingTimer(voice.recordingSeconds)}`
                                    : `Sem mãos · Pode falar · ${formatRecordingTimer(voice.recordingSeconds)}`
                                  : `Ouvindo você · ${formatRecordingTimer(voice.recordingSeconds)}`}
                          </p>
                          {voice.interimTranscript ? (
                            <p className="text-[11px] text-muted-foreground truncate">
                              “{voice.interimTranscript}”
                            </p>
                          ) : (
                            !voice.isTranscribing && (
                              <p className="text-[10.5px] text-muted-foreground truncate">
                                Pausa de 2s envia automaticamente
                              </p>
                            )
                          )}
                        </div>
                      </div>

                      {voice.isRecording && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* Medidor real de nível de entrada do microfone */}
                          <div className="flex items-end gap-0.5 h-4 w-7" aria-hidden="true">
                            {[0.25, 0.5, 0.75, 1].map((threshold, idx) => (
                              <span
                                key={idx}
                                className="w-1 rounded-full bg-primary transition-transform"
                                style={{
                                  height: `${Math.max(25, Math.min(100, Math.round(voice.micLevel * 100 * (idx % 2 === 0 ? 1 : 0.85))))}%`,
                                  opacity: voice.micLevel >= threshold * 0.2 ? 1 : 0.25,
                                }}
                              />
                            ))}
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (handsFreeSessionActive) {
                                stopHandsFreeSession();
                              } else {
                                voice.cancelRecording();
                              }
                            }}
                            className="h-7 px-2 text-[11px]"
                          >
                            {handsFreeSessionActive ? 'Encerrar' : 'Cancelar'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={voice.stopRecording}
                            className="h-7 px-2.5 text-[11px]"
                          >
                            Enviar
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Barra visual da contagem regressiva de 2 segundos de pausa */}
                    {voice.isRecording && voice.silenceCountdownMs !== null && (
                      <div className="h-1 w-full rounded-full bg-primary/15 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-[width] duration-100 ease-linear"
                          style={{
                            width: `${Math.max(0, Math.min(100, Math.round(((2000 - voice.silenceCountdownMs) / 2000) * 100)))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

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
                            : 'Será analisado junto com sua pergunta.'}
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

                  <Button
                    type="button"
                    variant={handsFreeSessionActive ? 'default' : 'outline'}
                    size="icon"
                    disabled={isSending && !handsFreeSessionActive}
                    onClick={handleToggleHandsFree}
                    className={`h-9 w-9 shrink-0 ${
                      handsFreeSessionActive
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                        : ''
                    }`}
                    title={
                      handsFreeSessionActive
                        ? 'Encerrar conversa natural sem mãos'
                        : 'Conversa natural sem mãos (pausa de 2s envia e volta a ouvir)'
                    }
                    aria-label={
                      handsFreeSessionActive
                        ? 'Encerrar conversa natural sem mãos'
                        : 'Iniciar conversa natural sem mãos'
                    }
                  >
                    <AudioLines className={`h-4 w-4 ${handsFreeSessionActive ? 'animate-pulse' : ''}`} />
                  </Button>

                  <Button
                    type="button"
                    variant={voice.isRecording ? 'destructive' : 'outline'}
                    size="icon"
                    disabled={isSending || voice.isTranscribing}
                    onClick={handleMicToggle}
                    className="h-9 w-9 shrink-0"
                    title={
                      voice.isRecording
                        ? 'Enviar fala agora (ou aguarde 2s de pausa)'
                        : 'Falar pergunta com a Claritas por voz (pausa de 2s envia)'
                    }
                    aria-label={voice.isRecording ? 'Enviar gravação de voz' : 'Falar com a Claritas'}
                  >
                    {voice.isTranscribing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : voice.isRecording ? (
                      <Square className="h-3.5 w-3.5" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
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
                    placeholder="Pergunte, fale no microfone ou cole um print…"
                    disabled={isSending || voice.isRecording}
                    className="flex-1 min-h-[36px] max-h-24 resize-none rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />

                  <Button
                    type="button"
                    size="icon"
                    disabled={isSending || !inputText.trim() || voice.isRecording}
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
            </>
          )}

          {/* Alças de Redimensionamento Livre (Largura e Altura — 4 bordas + 4 cantos) */}
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste para ajustar altura"
            onPointerDown={onWinResizePointerDown('n')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute top-0 left-3 right-3 h-1.5 cursor-ns-resize touch-none z-20 hover:bg-primary/25 transition-colors"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste para ajustar altura"
            onPointerDown={onWinResizePointerDown('s')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute bottom-0 left-3 right-3 h-1.5 cursor-ns-resize touch-none z-20 hover:bg-primary/25 transition-colors"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste para ajustar largura"
            onPointerDown={onWinResizePointerDown('w')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute left-0 top-3 bottom-3 w-1.5 cursor-ew-resize touch-none z-20 hover:bg-primary/25 transition-colors"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste para ajustar largura"
            onPointerDown={onWinResizePointerDown('e')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute right-0 top-3 bottom-3 w-1.5 cursor-ew-resize touch-none z-20 hover:bg-primary/25 transition-colors"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste o canto para ajustar largura e altura"
            onPointerDown={onWinResizePointerDown('nw')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute top-0 left-0 h-3.5 w-3.5 cursor-nwse-resize touch-none z-30"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste o canto para ajustar largura e altura"
            onPointerDown={onWinResizePointerDown('ne')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute top-0 right-0 h-3.5 w-3.5 cursor-nesw-resize touch-none z-30"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste o canto para ajustar largura e altura"
            onPointerDown={onWinResizePointerDown('sw')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute bottom-0 left-0 h-3.5 w-3.5 cursor-nesw-resize touch-none z-30"
          />
          <div
            role="presentation"
            aria-hidden="true"
            title="Arraste o canto para ajustar largura e altura"
            onPointerDown={onWinResizePointerDown('se')}
            onPointerMove={onWinResizePointerMove}
            onPointerUp={onWinResizePointerUp}
            onPointerCancel={onWinResizePointerUp}
            className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize touch-none z-30 flex items-end justify-end p-0.5 text-muted-foreground/55 hover:text-primary transition-colors"
          >
            <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" aria-hidden="true">
              <path
                d="M11 3L3 11M11 7L7 11"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </section>
      )}
    </div>
  );
}
