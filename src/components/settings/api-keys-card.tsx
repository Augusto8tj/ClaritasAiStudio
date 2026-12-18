
"use client";

import { useState, useEffect, useRef } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, CheckCircle, Globe, RefreshCw, Info, Key, Zap, Laptop, ShieldCheck, BarChart3, Medal, BrainCircuit, History, Target, FileText, PlayCircle, MessageSquare, Send, User, Bot as BotIcon, Cpu, AlertCircle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDerivApiV2 as useDerivApi, type AccountType } from "@/features/trading/hooks/use-deriv-api-v2";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { checkOllamaConnection, checkGeminiConnection, checkDerivConnection, runOllamaBenchmark, getOllamaResponse, fetchOllamaModelsServer, getOllamaServerEnvStatus, getDerivServerEnvStatus } from "@/app/actions";
import { checkNvidiaConnection, testNvidiaFallbackPrompt } from "@/app/actions/nvidia-actions";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { saveOllamaBenchmark, getOllamaBenchmarkHistory } from "@/services/financial-data-service";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

const derivSchema = z.object({
  demoToken: z.string().optional(),
  realToken: z.string().optional(),
});

const ollamaSchema = z.object({
  baseUrl: z
    .string()
    .trim()
    .refine((v) => !v || /^https?:\/\/.+/i.test(v), "URL inválida (inclua https://)"),
  apiKey: z.string().optional(),
  model: z.string().min(1, "Selecione um modelo"),
  temperature: z.coerce.number().min(0).max(1),
  keepAlive: z.string(),
});

const geminiSchema = z.object({
  apiKey: z.string().min(10, "A chave de API parece muito curta."),
});

type DerivFormValues = z.infer<typeof derivSchema>;
type OllamaFormValues = z.infer<typeof ollamaSchema>;
type GeminiFormValues = z.infer<typeof geminiSchema>;

interface BenchmarkResult {
    model: string;
    tps: number;
    totalTime: number;
    intelligenceScore: number;
    contextScore: number;
    powerScore: number;
    status: 'pending' | 'success' | 'error';
}

interface ChatMessage {
    role: 'user' | 'assistant';
    content: string;
    timestamp: string;
}

const classifyDerivToken = (token: string): 'pat' | 'classic' | 'invalid' => {
    const trimmed = token.trim();
    if (/^pat_[A-Za-z0-9_-]{20,}$/.test(trimmed)) return 'pat';
    if (/^[A-Za-z0-9_-]{10,40}$/.test(trimmed)) return 'classic';
    return 'invalid';
};

export function ApiKeysCard() {
  const { user } = useAuth();
  const {
    demoToken,
    realToken,
    setTokens,
    disconnect: disconnectDeriv,
    isConnected: derivConnected,
    isConnecting: derivConnecting,
    connectionError: derivConnectionError,
    tokenSource: derivTokenSource,
    accountType: derivAccountType,
  } = useDerivApi();
  const [loading, setLoading] = useState<AccountType | 'deriv_test' | 'ollama' | 'fetching_models' | 'gemini' | 'nvidia_ping' | 'nvidia_prompt' | 'benchmark' | 'chat' | null>(null);
  const [availableModels, setAvailableModels] = useState<Array<{ name: string; size: number; details: any }>>([]);
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [ollamaEnvStatus, setOllamaEnvStatus] = useState<{ hasApiKey: boolean; hasBaseUrl: boolean; hasAllowedHosts: boolean } | null>(null);
  const [derivEnvStatus, setDerivEnvStatus] = useState<{ hasApiKey: boolean; hasDemoToken: boolean; hasRealToken: boolean } | null>(null);
  const [benchmarks, setBenchmarks] = useState<Record<string, BenchmarkResult>>({});
  const [benchHistory, setBenchHistory] = useState<any[]>([]);
  const { toast } = useToast();

  // NVIDIA NIM Fallback Test State
  const [nvidiaHealth, setNvidiaHealth] = useState<{
    success: boolean;
    configured: boolean;
    model: string;
    latencyMs?: number;
    error?: string;
  } | null>(null);
  const [nvidiaPrompt, setNvidiaPrompt] = useState(
    "Escreva um limerick curto sobre o poder da computação em GPU."
  );
  const [nvidiaThinking, setNvidiaThinking] = useState(true);
  const [nvidiaTestOutput, setNvidiaTestOutput] = useState<{
    success: boolean;
    content?: string;
    reasoning?: string;
    model?: string;
    latencyMs?: number;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    error?: string;
  } | null>(null);

  // Chat Local State
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);

  const derivForm = useForm<DerivFormValues>({
    resolver: zodResolver(derivSchema),
    defaultValues: {
      demoToken: demoToken || "",
      realToken: realToken || "",
    },
  });

  const ollamaForm = useForm<OllamaFormValues>({
    resolver: zodResolver(ollamaSchema),
    defaultValues: {
      baseUrl: "",
      apiKey: "",
      model: "",
      temperature: 0.1,
      keepAlive: "5m",
    },
  });

  const geminiForm = useForm<GeminiFormValues>({
    resolver: zodResolver(geminiSchema),
    defaultValues: {
      apiKey: localStorage.getItem('geminiApiKey') || "",
    },
  });

  useEffect(() => {
    const savedOllama = localStorage.getItem('ollamaConfig');
    if (savedOllama) {
      try {
        const parsed = JSON.parse(savedOllama);
        ollamaForm.reset(parsed);
      } catch (e) {
        console.error('[ApiKeysCard] Erro ao ler configuração do Ollama do localStorage:', e);
      }
    }
    
    getOllamaServerEnvStatus()
      .then(setOllamaEnvStatus)
      .catch(() => undefined);

    getDerivServerEnvStatus()
      .then(setDerivEnvStatus)
      .catch(() => undefined);

    if (user) {
        getOllamaBenchmarkHistory(user.uid)
          .then(setBenchHistory)
          .catch((err) => console.error('[ApiKeysCard] Erro ao carregar histórico de benchmarks:', err));
    }
  }, [ollamaForm, user]);

  useEffect(() => {
    derivForm.reset({
      demoToken: demoToken || "",
      realToken: realToken || "",
    });
  }, [demoToken, realToken, derivForm]);

  const handleTestDerivSecret = async () => {
    setLoading('deriv_test');
    try {
      const res = await checkDerivConnection('', '', derivAccountType);
      if (res.success) {
        toast({
          title: "Deriv Conectada via Secrets!",
          description: `Handshake OTP OK${res.resolvedAccountId ? ` (${res.resolvedAccountId})` : ''} · ${res.assetCount ?? 0} ativos carregados.`,
        });
      } else {
        toast({
          variant: "destructive",
          title: "Falha ao testar DERIV_API_KEY",
          description: res.error || "Não foi possível autenticar na Deriv.",
        });
      }
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "Erro no Teste Deriv",
        description: e?.message || "Erro inesperado ao testar Deriv.",
      });
    } finally {
      setLoading(null);
    }
  };

  const handleClearLocalDerivToken = (type: AccountType) => {
    disconnectDeriv(type);
    derivForm.setValue(type === 'demo' ? 'demoToken' : 'realToken', '');
    toast({
      title: `Token local (${type.toUpperCase()}) removido`,
      description: "O aplicativo voltará a usar DERIV_API_KEY configurada nos Secrets do servidor.",
    });
  };

  const handleDerivSubmit = async (type: AccountType) => {
    setLoading(type);
    const rawToken = derivForm.getValues(type === 'demo' ? 'demoToken' : 'realToken') || '';
    const token = rawToken.trim();
    if (!token) {
      handleClearLocalDerivToken(type);
      setLoading(null);
      return;
    }

    const tokenKind = classifyDerivToken(token);
    if (tokenKind === 'invalid') {
      toast({
        variant: "destructive",
        title: "Formato de Token Inválido",
        description: "Informe um Personal Access Token (pat_...) ou um API Token clássico da Deriv.com (sem espaços extras).",
      });
      setLoading(null);
      return;
    }

    try {
      if (tokenKind === 'pat') {
        const check = await checkDerivConnection(token, '', type);
        if (!check.success) {
          toast({
            variant: "destructive",
            title: "Falha ao validar Token PAT",
            description: check.error || "A Deriv recusou este token PAT.",
          });
          setLoading(null);
          return;
        }
        if (type === 'demo') setTokens({ demo: token });
        else setTokens({ real: token });
        toast({
          title: "Token PAT Validado e Salvo!",
          description: `Conta ${check.resolvedAccountId || type.toUpperCase()} conectada (${check.assetCount ?? 0} ativos disponíveis).`,
        });
      } else {
        // Token clássico (app.deriv.com/account/api-token): conecta direto pelo navegador via ws.derivws.com/v3
        if (type === 'demo') setTokens({ demo: token });
        else setTokens({ real: token });
        toast({
          title: "Token Clássico Deriv Salvo!",
          description: "A conexão será autenticada diretamente pelo navegador via WebSocket v3 (ws.derivws.com).",
        });
      }
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "Erro ao validar token Deriv",
        description: e?.message || "Erro inesperado de rede.",
      });
    } finally {
      setLoading(null);
    }
  };

  const fetchOllamaModels = async () => {
    setLoading('fetching_models');
    setOllamaError(null);
    const config = ollamaForm.getValues();
    try {
      const res = await fetchOllamaModelsServer({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
      });
      if (!res.success) {
        const msg = res.error || "Falha ao buscar modelos no Ollama.";
        setOllamaError(msg);
        toast({ variant: "destructive", title: "Erro de Conexão Ollama", description: msg });
        return;
      }
      const models = res.models || [];
      setAvailableModels(models);
      if (models.length > 0 && !ollamaForm.getValues('model')) ollamaForm.setValue('model', models[0].name);
      toast({ title: "Modelos Sincronizados", description: `${models.length} modelos encontrados no Ollama.` });
    } catch (e: any) {
      const msg = e?.message || "Falha inesperada ao consultar modelos do Ollama.";
      setOllamaError(msg);
      toast({ variant: "destructive", title: "Erro de Conexão Ollama", description: msg });
    } finally {
      setLoading(null);
    }
  };

  const handleStartBenchmark = async () => {
      if (availableModels.length === 0) {
          toast({ title: "Nenhum modelo", description: "Sincronize os modelos primeiro.", variant: "destructive" });
          return;
      }

      setLoading('benchmark');
      const configBase = ollamaForm.getValues();
      const newBenchmarks: Record<string, BenchmarkResult> = {};
      
      availableModels.forEach(m => {
          newBenchmarks[m.name] = { model: m.name, tps: 0, totalTime: 0, intelligenceScore: 0, contextScore: 0, powerScore: 0, status: 'pending' };
      });
      setBenchmarks(newBenchmarks);

      for (const model of availableModels) {
          try {
              const speedRes = await runOllamaBenchmark({ ...configBase, model: model.name }, 'speed');
              const intelRes = await runOllamaBenchmark({ ...configBase, model: model.name }, 'intelligence');
              const contextRes = await runOllamaBenchmark({ ...configBase, model: model.name }, 'context');

              const tps = speedRes.metrics?.tokensPerSecond || 0;
              const iq = intelRes.metrics?.score || 0;
              const ctx = contextRes.metrics?.score || 0;
              
              const normalizedSpeed = Math.min(100, (tps / 50) * 100);
              const powerScore = (iq * 0.4) + (ctx * 0.3) + (normalizedSpeed * 0.3);

              const result: BenchmarkResult = {
                  model: model.name,
                  tps,
                  totalTime: speedRes.metrics?.totalTimeMs || 0,
                  intelligenceScore: iq,
                  contextScore: ctx,
                  powerScore,
                  status: 'success'
              };

              setBenchmarks(prev => ({ ...prev, [model.name]: result }));
              
              if (user) {
                  await saveOllamaBenchmark(user.uid, result);
              }
          } catch (e) {
              console.error(`[ApiKeysCard] Erro no benchmark do modelo ${model.name}:`, e);
              setBenchmarks(prev => ({
                  ...prev,
                  [model.name]: { ...prev[model.name], status: 'error' }
              }));
          }
      }
      setLoading(null);
      if (user) {
        getOllamaBenchmarkHistory(user.uid)
          .then(setBenchHistory)
          .catch((err) => console.error('[ApiKeysCard] Erro ao atualizar histórico de benchmarks:', err));
      }
      toast({ title: "Auditoria Concluída", description: "O Power Ranking foi atualizado." });
  };

  const handleOllamaSubmit: SubmitHandler<OllamaFormValues> = async (data) => {
    setLoading('ollama');
    localStorage.setItem('ollamaConfig', JSON.stringify(data));
    const res = await checkOllamaConnection(data);
    setLoading(null);
    if (res.success) {
      toast({ title: "Ollama Configurado!", description: "Conexão estabelecida com sucesso." });
    } else {
      toast({ variant: "destructive", title: "Falha na Validação", description: res.error });
    }
  };

  const handleOllamaChat = async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!chatInput.trim() || loading === 'chat') return;

      const config = ollamaForm.getValues();
      if (!config.model) {
          toast({ title: "Erro no Chat", description: "Selecione um modelo primeiro.", variant: "destructive" });
          return;
      }

      const userMsg: ChatMessage = { role: 'user', content: chatInput, timestamp: new Date().toLocaleTimeString() };
      setChatMessages(prev => [...prev, userMsg]);
      setChatInput("");
      setLoading('chat');

      try {
          const history = chatMessages.map(m => ({ role: m.role, content: m.content }));
          const response = await getOllamaResponse(config, chatInput, history);
          
          if (response.success) {
              const assistantMsg: ChatMessage = { role: 'assistant', content: response.success, timestamp: new Date().toLocaleTimeString() };
              setChatMessages(prev => [...prev, assistantMsg]);
          } else {
              throw new Error(response.error || "Falha na resposta do Ollama.");
          }
      } catch (err: any) {
          console.error('[ApiKeysCard] Erro no chat Ollama:', err);
          toast({ variant: "destructive", title: "Erro no Chat", description: err.message });
      } finally {
          setLoading(null);
      }
  };

  const handleGeminiSubmit: SubmitHandler<GeminiFormValues> = async (data) => {
    setLoading('gemini');
    try {
      const res = await checkGeminiConnection(data.apiKey);
      if (res.success) {
        localStorage.setItem('geminiApiKey', data.apiKey);
        toast({ title: "Gemini Configurado!", description: "Chave de API validada e salva no navegador." });
      } else {
        throw new Error(res.error || "Erro ao validar chave.");
      }
    } catch (e: any) {
      console.error('[ApiKeysCard] Erro ao validar chave Gemini:', e);
      toast({ variant: "destructive", title: "Erro de Validação", description: e.message });
    } finally {
      setLoading(null);
    }
  };

  const handleCheckNvidia = async () => {
    setLoading('nvidia_ping');
    try {
      const res = await checkNvidiaConnection();
      setNvidiaHealth(res);
      if (res.success) {
        toast({
          title: "NVIDIA NIM Conectada!",
          description: `Modelo ${res.model} pronto (${res.latencyMs ?? 0}ms).`,
        });
      } else {
        toast({
          variant: "destructive",
          title: res.configured ? "Falha na Conexão NVIDIA" : "NVIDIA_API_KEY Ausente",
          description: res.error || "Não foi possível validar a chave no servidor.",
        });
      }
    } catch (e: any) {
      toast({ variant: "destructive", title: "Erro no Teste NVIDIA", description: e?.message || "Erro inesperado." });
    } finally {
      setLoading(null);
    }
  };

  const handleRunNvidiaTestPrompt = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!nvidiaPrompt.trim() || loading === 'nvidia_prompt') return;
    setLoading('nvidia_prompt');
    setNvidiaTestOutput(null);
    try {
      const res = await testNvidiaFallbackPrompt(nvidiaPrompt, nvidiaThinking);
      setNvidiaTestOutput(res);
      if (res.success) {
        toast({
          title: "Inferência NVIDIA OK",
          description: `Resposta recebida em ${res.latencyMs ?? 0}ms.`,
        });
      } else {
        toast({
          variant: "destructive",
          title: "Falha no Teste de Inferência",
          description: res.error || "Não foi possível gerar resposta.",
        });
      }
    } catch (err: any) {
      const msg = err?.message || "Erro ao chamar API NVIDIA NIM.";
      setNvidiaTestOutput({ success: false, error: msg });
      toast({ variant: "destructive", title: "Erro no Teste NVIDIA", description: msg });
    } finally {
      setLoading(null);
    }
  };

  const benchmarkRanking = Object.values(benchmarks)
    .filter(b => b.status === 'success')
    .sort((a, b) => b.powerScore - a.powerScore);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-headline">Conexões de API</CardTitle>
        <CardDescription>Gerencie as suas credenciais para a Corretora Deriv e para as IAs locais ou na nuvem.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="broker">
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto gap-1">
            <TabsTrigger value="broker"><Globe className="w-4 h-4 mr-2"/>Corretora</TabsTrigger>
            <TabsTrigger value="ollama"><Laptop className="w-4 h-4 mr-2"/>IA Local (Ollama)</TabsTrigger>
            <TabsTrigger value="ai"><Key className="w-4 h-4 mr-2"/>IA Cloud (Gemini)</TabsTrigger>
            <TabsTrigger value="nvidia"><Cpu className="w-4 h-4 mr-2"/>NVIDIA NIM</TabsTrigger>
          </TabsList>

          <TabsContent value="broker" className="pt-4 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "h-2.5 w-2.5 rounded-full shrink-0",
                    derivConnected
                      ? "bg-emerald-500"
                      : derivConnecting
                      ? "bg-amber-500 animate-pulse"
                      : "bg-destructive"
                  )}
                />
                <span className="font-medium">
                  {derivConnected
                    ? `Deriv Conectada (${derivAccountType.toUpperCase()})`
                    : derivConnecting
                    ? "Conectando à Deriv..."
                    : "Deriv Desconectada"}
                </span>
                <Badge variant="outline" className="text-[10px]">
                  Origem: {derivTokenSource === 'local' ? 'Navegador (Local)' : 'Secrets (Servidor)'}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(demoToken || realToken) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      if (demoToken) handleClearLocalDerivToken('demo');
                      if (realToken) handleClearLocalDerivToken('real');
                    }}
                  >
                    Limpar Token Local (Usar Secrets)
                  </Button>
                )}
                {derivEnvStatus && (derivEnvStatus.hasApiKey || derivEnvStatus.hasDemoToken || derivEnvStatus.hasRealToken) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={handleTestDerivSecret}
                    disabled={loading === 'deriv_test'}
                  >
                    {loading === 'deriv_test' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />}
                    Testar Deriv (Secrets)
                  </Button>
                )}
              </div>
            </div>

            {derivConnectionError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">Erro na conexão ativa da Deriv</AlertTitle>
                <AlertDescription className="text-xs">{derivConnectionError}</AlertDescription>
              </Alert>
            )}

            {derivEnvStatus && (derivEnvStatus.hasApiKey || derivEnvStatus.hasDemoToken || derivEnvStatus.hasRealToken) && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed bg-muted/20 px-3 py-2 text-xs">
                <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                <span className="text-muted-foreground">Secrets Deriv ativos no servidor:</span>
                {derivEnvStatus.hasApiKey && <Badge variant="secondary" className="text-[10px]">DERIV_API_KEY</Badge>}
                {derivEnvStatus.hasDemoToken && <Badge variant="secondary" className="text-[10px]">DERIV_DEMO_TOKEN</Badge>}
                {derivEnvStatus.hasRealToken && <Badge variant="secondary" className="text-[10px]">DERIV_REAL_TOKEN</Badge>}
                {(demoToken || realToken) && (
                  <span className="text-[11px] text-amber-500">
                    · Um token salvo no navegador está sobrescrevendo os Secrets.
                  </span>
                )}
              </div>
            )}

            <Form {...derivForm}>
               <div className="space-y-4">
                  <FormField
                    control={derivForm.control}
                    name="demoToken"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Token Deriv (Demo) — PAT (pat_...) ou API Token Clássico</FormLabel>
                        <div className="flex gap-2">
                          <FormControl>
                            <Input
                              type="password"
                              placeholder="Deixe vazio para usar DERIV_API_KEY dos Secrets ou cole seu token..."
                              {...field}
                              className="font-mono text-xs"
                            />
                          </FormControl>
                          <Button type="button" size="sm" onClick={() => handleDerivSubmit('demo')} disabled={loading === 'demo'}>
                            {loading === 'demo' ? <Loader2 className="h-4 w-4 animate-spin"/> : 'Validar e Salvar'}
                          </Button>
                        </div>
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={derivForm.control}
                    name="realToken"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Token Deriv (Real) — PAT (pat_...) ou API Token Clássico</FormLabel>
                        <div className="flex gap-2">
                          <FormControl>
                            <Input
                              type="password"
                              placeholder="Deixe vazio para usar DERIV_REAL_TOKEN / DERIV_API_KEY dos Secrets..."
                              {...field}
                              className="font-mono text-xs"
                            />
                          </FormControl>
                          <Button type="button" size="sm" variant="destructive" onClick={() => handleDerivSubmit('real')} disabled={loading === 'real'}>
                            {loading === 'real' ? <Loader2 className="h-4 w-4 animate-spin"/> : 'Validar e Salvar'}
                          </Button>
                        </div>
                        <FormDescription className="text-[11px]">
                          Aceita tanto Personal Access Tokens (<code>pat_...</code>, com descoberta automática de contas Options API) quanto API Tokens clássicos de <code>app.deriv.com/account/api-token</code>.
                        </FormDescription>
                      </FormItem>
                    )}
                  />
               </div>
            </Form>
          </TabsContent>

          <TabsContent value="ollama" className="pt-4 space-y-4">
            <Tabs defaultValue="config">
                <TabsList className="bg-muted/50 p-1 mb-4 h-9">
                    <TabsTrigger value="config" className="text-xs">Configuração</TabsTrigger>
                    <TabsTrigger value="chat" className="text-xs">Chat Interativo</TabsTrigger>
                    <TabsTrigger value="benchmark" className="text-xs">Benchmark Lab</TabsTrigger>
                    <TabsTrigger value="history" className="text-xs">Histórico</TabsTrigger>
                </TabsList>

                <TabsContent value="config" className="space-y-4">
                    {ollamaEnvStatus && (ollamaEnvStatus.hasApiKey || ollamaEnvStatus.hasBaseUrl) && (
                      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
                        <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                        <span className="text-muted-foreground">Secrets ativos no servidor:</span>
                        {ollamaEnvStatus.hasBaseUrl && <Badge variant="secondary" className="text-[10px]">OLLAMA_BASE_URL</Badge>}
                        {ollamaEnvStatus.hasApiKey && <Badge variant="secondary" className="text-[10px]">OLLAMA_API_KEY</Badge>}
                      </div>
                    )}
                    {ollamaError && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertTitle className="text-xs font-semibold">Falha ao conectar no Ollama</AlertTitle>
                        <AlertDescription className="text-xs">{ollamaError}</AlertDescription>
                      </Alert>
                    )}
                    <Form {...ollamaForm}>
                    <form onSubmit={ollamaForm.handleSubmit(handleOllamaSubmit)} className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <FormField
                            control={ollamaForm.control}
                            name="baseUrl"
                            render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Gateway URL (Ngrok — opcional se definido em Secrets)</FormLabel>
                                <FormControl><Input placeholder="Usa OLLAMA_BASE_URL do servidor se vazio (ex.: https://...ngrok-free.dev)" {...field}/></FormControl>
                                <FormMessage />
                            </FormItem>
                            )}
                        />
                        <FormField
                            control={ollamaForm.control}
                            name="apiKey"
                            render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Token Secreto (opcional se definido em Secrets)</FormLabel>
                                <FormControl><Input type="password" placeholder="Usa OLLAMA_API_KEY do servidor se vazio" {...field}/></FormControl>
                                <FormMessage />
                            </FormItem>
                            )}
                        />
                        </div>

                        <div className="flex items-end gap-2">
                        <FormField
                            control={ollamaForm.control}
                            name="model"
                            render={({ field }) => (
                            <FormItem className="flex-1">
                                <FormLabel className="text-xs">Modelo Ativo</FormLabel>
                                <Select onValueChange={field.onChange} value={field.value}>
                                <FormControl>
                                    <SelectTrigger>
                                    <SelectValue placeholder={availableModels.length > 0 ? "Selecione..." : "Clique em Atualizar"} />
                                    </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    {availableModels.map(m => {
                                        const sizeGB = (m.size / (1024 ** 3)).toFixed(1);
                                        return (
                                            <SelectItem key={m.name} value={m.name}>
                                                <div className="flex items-center justify-between w-full gap-4">
                                                    <span>{m.name}</span>
                                                    <Badge variant="outline" className="text-[9px] h-4">{sizeGB} GB</Badge>
                                                </div>
                                            </SelectItem>
                                        )
                                    })}
                                </SelectContent>
                                </Select>
                            </FormItem>
                            )}
                        />
                        <Button type="button" variant="outline" size="icon" onClick={fetchOllamaModels} disabled={loading === 'fetching_models'}>
                            {loading === 'fetching_models' ? <Loader2 className="h-4 w-4 animate-spin"/> : <RefreshCw className="h-4 w-4"/>}
                        </Button>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                            control={ollamaForm.control}
                            name="keepAlive"
                            render={({ field }) => (
                                <FormItem>
                                <FormLabel className="text-xs">Permanência em VRAM</FormLabel>
                                <Select onValueChange={field.onChange} value={field.value}>
                                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                                    <SelectContent>
                                    <SelectItem value="5m">5 Minutos</SelectItem>
                                    <SelectItem value="-1">Indefinido (Sempre Quente)</SelectItem>
                                    <SelectItem value="0">Descarregar Imediatamente</SelectItem>
                                    </SelectContent>
                                </Select>
                                </FormItem>
                            )}
                            />
                            <FormField
                            control={ollamaForm.control}
                            name="temperature"
                            render={({ field }) => (
                                <FormItem>
                                <FormLabel className="text-xs">Temperatura: {field.value}</FormLabel>
                                <FormControl><Input type="range" min="0" max="1" step="0.1" {...field}/></FormControl>
                                </FormItem>
                            )}
                            />
                        </div>

                        <Button type="submit" className="w-full" disabled={loading === 'ollama'}>
                        {loading === 'ollama' ? <Loader2 className="h-4 w-4 animate-spin"/> : 'Salvar Configuração Local'}
                        </Button>
                    </form>
                    </Form>
                </TabsContent>

                <TabsContent value="chat" className="space-y-4">
                    <Card className="border-none shadow-none bg-muted/20">
                        <CardHeader className="py-3 px-4 border-b">
                            <CardTitle className="text-xs font-bold uppercase tracking-wider flex items-center gap-2">
                                <MessageSquare className="h-3.5 w-3.5 text-primary" />
                                Diálogo com {ollamaForm.watch('model') || 'Modelo Local'}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="p-0">
                            <ScrollArea className="h-64 p-4">
                                <div className="space-y-4">
                                    {chatMessages.length === 0 && (
                                        <p className="text-center text-[11px] text-muted-foreground pt-10">
                                            Aguardando sua pergunta estratégica...
                                        </p>
                                    )}
                                    {chatMessages.map((msg, i) => (
                                        <div key={i} className={cn(
                                            "flex items-start gap-2 max-w-[90%]",
                                            msg.role === 'user' ? "ml-auto flex-row-reverse" : ""
                                        )}>
                                            <Avatar className="h-6 w-6 shrink-0 border">
                                                <AvatarFallback className="text-[10px] uppercase">
                                                    {msg.role === 'user' ? <User className="h-3.5 w-3.5"/> : <BotIcon className="h-3.5 w-3.5"/>}
                                                </AvatarFallback>
                                            </Avatar>
                                            <div className={cn(
                                                "p-2 rounded-lg text-xs",
                                                msg.role === 'user' ? "bg-primary text-primary-foreground" : "bg-card border"
                                            )}>
                                                {msg.content}
                                                <div className="text-[9px] opacity-50 mt-1 text-right">{msg.timestamp}</div>
                                            </div>
                                        </div>
                                    ))}
                                    {loading === 'chat' && (
                                        <div className="flex items-center gap-2 text-[10px] text-primary animate-pulse">
                                            <Loader2 className="h-3 w-3 animate-spin"/> O modelo está processando...
                                        </div>
                                    )}
                                    <div ref={chatEndRef} />
                                </div>
                            </ScrollArea>
                            <form onSubmit={handleOllamaChat} className="p-3 border-t bg-background flex gap-2">
                                <Input 
                                    placeholder="Pergunte ao modelo..." 
                                    className="h-9 text-xs"
                                    value={chatInput}
                                    onChange={(e) => setChatInput(e.target.value)}
                                    disabled={loading === 'chat'}
                                />
                                <Button type="submit" size="icon" className="h-9 w-9 shrink-0" disabled={loading === 'chat' || !chatInput.trim()}>
                                    <Send className="h-4 w-4" />
                                </Button>
                            </form>
                        </CardContent>
                    </Card>
                </TabsContent>

                <TabsContent value="benchmark" className="space-y-4">
                    <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold flex items-center gap-2">
                            <BrainCircuit className="h-4 w-4 text-primary" />
                            Laboratório de Auditoria Institucional
                        </h4>
                        <Button 
                            size="sm" 
                            variant="secondary" 
                            onClick={handleStartBenchmark} 
                            disabled={loading === 'benchmark' || availableModels.length === 0}
                        >
                            {loading === 'benchmark' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
                            {loading === 'benchmark' ? 'Auditoria em Curso...' : 'Iniciar Bateria Completa'}
                        </Button>
                    </div>

                    {benchmarkRanking.length > 0 && (
                        <div className="rounded-md border bg-muted/20">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="text-[10px] uppercase">Rank</TableHead>
                                        <TableHead className="text-[10px] uppercase">Modelo</TableHead>
                                        <TableHead className="text-center text-[10px] uppercase">QI Financeiro</TableHead>
                                        <TableHead className="text-center text-[10px] uppercase">Contexto</TableHead>
                                        <TableHead className="text-right text-[10px] uppercase">Power Score</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {benchmarkRanking.map((b, idx) => (
                                        <TableRow key={b.model} className={cn(idx === 0 && "bg-primary/5")}>
                                            <TableCell className="text-center">
                                                {idx === 0 ? <Medal className="h-4 w-4 text-amber-500" /> : <span className="text-xs font-bold text-muted-foreground">{idx + 1}º</span>}
                                            </TableCell>
                                            <TableCell className="text-xs font-medium">
                                                {b.model}
                                                <div className="text-[9px] text-muted-foreground">{b.tps.toFixed(1)} tok/s</div>
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <div className="flex flex-col items-center">
                                                    <span className="text-xs font-bold">{b.intelligenceScore.toFixed(0)}</span>
                                                    <Progress value={b.intelligenceScore} className="h-1 w-12 mt-1" />
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <div className="flex flex-col items-center">
                                                    <span className="text-xs font-bold">{b.contextScore.toFixed(0)}</span>
                                                    <Progress value={b.contextScore} className="h-1 w-12 mt-1" />
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right text-xs font-bold text-primary">{b.powerScore.toFixed(1)}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </TabsContent>

                <TabsContent value="history">
                    <ScrollArea className="h-64 border rounded-md p-2 bg-muted/20">
                        {benchHistory.length === 0 ? (
                            <p className="text-center text-xs text-muted-foreground py-8">Nenhuma auditoria realizada ainda.</p>
                        ) : (
                            <div className="space-y-2">
                                {benchHistory.map((h, i) => (
                                    <div key={i} className="flex items-center justify-between p-2 rounded border bg-card text-[11px]">
                                        <div>
                                            <span className="font-bold">{h.model}</span>
                                            <span className="text-muted-foreground ml-2">{new Date(h.timestamp).toLocaleDateString()}</span>
                                        </div>
                                        <div className="flex gap-4">
                                            <span>QI: {h.intelligenceScore}</span>
                                            <span className="font-bold text-primary">Score: {h.powerScore?.toFixed(1)}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </ScrollArea>
                </TabsContent>
            </Tabs>
          </TabsContent>

          <TabsContent value="ai" className="pt-4 space-y-4">
             <Form {...geminiForm}>
                <form onSubmit={geminiForm.handleSubmit(handleGeminiSubmit)} className="space-y-4">
                    <FormField
                      control={geminiForm.control}
                      name="apiKey"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">Gemini API Key</FormLabel>
                          <FormControl><Input type="password" placeholder="Cole sua chave aqui..." {...field}/></FormControl>
                          <FormDescription className="text-[10px]">
                            A chave será salva no navegador e substituirá a do servidor para esta sessão.
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <Button type="submit" className="w-full" disabled={loading === 'gemini'}>
                        {loading === 'gemini' ? <Loader2 className="h-4 w-4 animate-spin"/> : <ShieldCheck className="mr-2 h-4 w-4"/>}
                        Validar e Ativar Chave Cloud
                    </Button>
                </form>
             </Form>

             <Alert className="bg-muted/50 border-dashed mt-4">
                <Info className="h-4 w-4" />
                <AlertDescription className="text-xs">
                  Para configuração permanente, defina <code>GEMINI_API_KEY</code> no arquivo <code>.env</code> do servidor.
                </AlertDescription>
             </Alert>
          </TabsContent>

          <TabsContent value="nvidia" className="pt-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border bg-muted/30 p-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-primary" />
                  <h4 className="text-sm font-semibold">Fallback NVIDIA NIM (Servidor)</h4>
                  {nvidiaHealth && (
                    <Badge
                      variant={nvidiaHealth.success ? "default" : "destructive"}
                      className="text-[10px]"
                    >
                      {nvidiaHealth.success
                        ? `Conectado (${nvidiaHealth.latencyMs ?? 0}ms)`
                        : nvidiaHealth.configured
                        ? "Erro na Chave"
                        : "Não Configurada"}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Modelo padrão: <code>{nvidiaHealth?.model || "nvidia/nemotron-3.5-lightning-30b-a3b"}</code> · Endpoint: <code>integrate.api.nvidia.com/v1</code>
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCheckNvidia}
                disabled={loading === 'nvidia_ping'}
              >
                {loading === 'nvidia_ping' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-2 h-4 w-4" />
                )}
                Testar Conexão NVIDIA
              </Button>
            </div>

            {nvidiaHealth && !nvidiaHealth.success && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">
                  {nvidiaHealth.configured ? "Falha ao autenticar na NVIDIA NIM" : "Variável NVIDIA_API_KEY não detectada"}
                </AlertTitle>
                <AlertDescription className="text-xs">
                  {nvidiaHealth.error}
                </AlertDescription>
              </Alert>
            )}

            <form onSubmit={handleRunNvidiaTestPrompt} className="space-y-3 rounded-lg border p-4">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="nvidia-test-prompt" className="text-xs font-semibold">
                  Teste de Inferência ao Vivo
                </Label>
                <div className="flex items-center gap-2">
                  <Switch
                    id="nvidia-thinking-toggle"
                    checked={nvidiaThinking}
                    onCheckedChange={setNvidiaThinking}
                  />
                  <Label htmlFor="nvidia-thinking-toggle" className="text-xs text-muted-foreground cursor-pointer">
                    Modo Thinking / Reasoning
                  </Label>
                </div>
              </div>

              <Textarea
                id="nvidia-test-prompt"
                value={nvidiaPrompt}
                onChange={(e) => setNvidiaPrompt(e.target.value)}
                rows={3}
                placeholder="Digite um prompt de teste para validar a resposta da NVIDIA NIM..."
                className="text-xs font-mono"
                disabled={loading === 'nvidia_prompt'}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() =>
                      setNvidiaPrompt("Escreva um limerick curto sobre o poder da computação em GPU.")
                    }
                  >
                    Prompt GPU
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() =>
                      setNvidiaPrompt(
                        'Retorne apenas JSON válido: {"action":"CALL","confidence":80,"recommendedContract":"OPTIONS","reasoning":"Teste de agente quantitativo","vetoTriggered":false}'
                      )
                    }
                  >
                    Teste JSON Trading
                  </Button>
                </div>

                <Button
                  type="submit"
                  size="sm"
                  disabled={loading === 'nvidia_prompt' || !nvidiaPrompt.trim()}
                >
                  {loading === 'nvidia_prompt' ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Zap className="mr-2 h-4 w-4" />
                  )}
                  Executar Teste NVIDIA
                </Button>
              </div>
            </form>

            {nvidiaTestOutput && (
              <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                {nvidiaTestOutput.success ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold flex items-center gap-1.5 text-emerald-500">
                        <CheckCircle className="h-4 w-4" />
                        Resposta recebida com sucesso
                      </span>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        {nvidiaTestOutput.latencyMs !== undefined && (
                          <Badge variant="outline">{nvidiaTestOutput.latencyMs}ms</Badge>
                        )}
                        {nvidiaTestOutput.usage && nvidiaTestOutput.usage.totalTokens > 0 && (
                          <Badge variant="outline">{nvidiaTestOutput.usage.totalTokens} tokens</Badge>
                        )}
                        {nvidiaTestOutput.model && (
                          <Badge variant="secondary">{nvidiaTestOutput.model}</Badge>
                        )}
                      </div>
                    </div>

                    {nvidiaTestOutput.reasoning && (
                      <details className="rounded border bg-background/60 p-2.5 text-xs">
                        <summary className="cursor-pointer font-medium text-muted-foreground">
                          Ver raciocínio interno (reasoning_content)
                        </summary>
                        <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground max-h-48 overflow-y-auto">
                          {nvidiaTestOutput.reasoning}
                        </pre>
                      </details>
                    )}

                    <div className="rounded border bg-card p-3 text-xs whitespace-pre-wrap break-words">
                      {nvidiaTestOutput.content}
                    </div>
                  </>
                ) : (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle className="text-xs font-semibold">Erro na Inferência</AlertTitle>
                    <AlertDescription className="text-xs">{nvidiaTestOutput.error}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}

            <Alert className="bg-muted/50 border-dashed">
              <Info className="h-4 w-4" />
              <AlertDescription className="text-xs">
                Por segurança, a chave <code>NVIDIA_API_KEY</code> é lida exclusivamente das variáveis de ambiente do servidor (nunca armazenada no navegador). Ela atua automaticamente como fallback sempre que o Ollama local ou o Gemini falharem.
              </AlertDescription>
            </Alert>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
