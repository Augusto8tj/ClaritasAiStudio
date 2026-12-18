// src/app/status/page.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useDerivApiV2, DerivApiProviderV2, type ConnectionEvent } from '@/features/trading/hooks/use-deriv-api-v2';
import { 
    Activity, ShieldCheck, ShieldAlert, Cpu, Database, 
    Network, Server, Clock, ChevronDown, ChevronUp, 
    Terminal, Lock, Key, Globe, Search, Play, CheckCircle2,
    XCircle, Info, Loader2, AlertCircle, RefreshCw, Laptop
} from "lucide-react";
import { checkGeminiConnection, checkDerivConnection, checkOllamaConnection } from "@/app/actions";
import { checkNvidiaConnection } from "@/app/actions/nvidia-actions";
import { isGasConfigured, pingGas, getGasUrl } from "@/services/gasApi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import type { OllamaConfig } from '@/lib/types';
import Link from "next/link";
import { LAB_READINESS_MATRIX } from "@/features/trading/services/execution-safety-guard";

type ServiceStatus = 'operational' | 'degraded' | 'critical' | 'loading';

interface ServiceItemProps {
    id: string;
    name: string;
    status: ServiceStatus;
    icon: React.ReactNode;
    children: React.ReactNode;
    isOpen: boolean;
    onToggle: () => void;
}

const ServiceItem = ({ name, status, icon, children, isOpen, onToggle }: ServiceItemProps) => {
    const statusColors = {
        operational: 'text-[#3FB950] border-[#3FB950]/20',
        degraded: 'text-[#F0B429] border-[#F0B429]/20',
        critical: 'text-[#F85149] border-[#F85149]/20',
        loading: 'text-muted-foreground border-border/50'
    };

    const statusLabels = {
        operational: 'Operacional',
        degraded: 'Degradado',
        critical: 'Crítico',
        loading: 'Verificando...'
    };

    return (
        <div className="border border-[#30363D] bg-[#161B22] rounded-lg overflow-hidden mb-4 transition-all hover:border-[#8B949E]">
            <button 
                onClick={onToggle}
                className="w-full flex items-center justify-between p-4 text-left focus:outline-none"
            >
                <div className="flex items-center gap-4">
                    <div className={cn("p-2 rounded-md bg-[#0D1117]", statusColors[status])}>
                        {icon}
                    </div>
                    <div>
                        <h3 className="text-[#E6EDF3] font-semibold">{name}</h3>
                        <div className="flex items-center gap-2 mt-1">
                            <div className={cn("h-2 w-2 rounded-full animate-pulse", 
                                status === 'operational' ? 'bg-[#3FB950]' : 
                                status === 'degraded' ? 'bg-[#F0B429]' : 
                                status === 'critical' ? 'bg-[#F85149]' : 'bg-gray-500'
                            )} />
                            <span className={cn("text-[11px] font-bold uppercase tracking-wider", statusColors[status])}>
                                {statusLabels[status]}
                            </span>
                        </div>
                    </div>
                </div>
                {isOpen ? <ChevronUp className="text-[#8B949E]" /> : <ChevronDown className="text-[#8B949E]" />}
            </button>
            {isOpen && (
                <div className="p-4 pt-0 border-t border-[#30363D] bg-[#0D1117]/50">
                    <div className="mt-4 font-mono text-[13px] text-[#8B949E] leading-relaxed">
                        {children}
                    </div>
                </div>
            )}
        </div>
    );
};

function StatusPageContent() {
    const { 
        isConnected, isConnecting, activeToken, connectionError,
        connectionEvents, rawErrorCode, tokenSource, maskedToken, 
        appId, hookVersion, accountType, setTokens, disconnect
    } = useDerivApiV2();
    
    const { toast } = useToast();
    const [openServices, setOpenServices] = useState<Record<string, boolean>>({ deriv: true, ollama: true, gemini: true, nvidia: true });
    const [statuses, setStatuses] = useState<Record<string, ServiceStatus>>({
        deriv: 'loading',
        gemini: 'loading',
        nvidia: 'loading',
        sheets: 'loading',
        ollama: 'loading'
    });
    const [sheetsMessage, setSheetsMessage] = useState<string>('Verificando...');
    const [nvidiaInfo, setNvidiaInfo] = useState<{ configured: boolean; model: string; latencyMs?: number; error?: string } | null>(null);
    
    const [testToken, setTestToken] = useState('');
    const [isTestingToken, setIsTestingToken] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; msg: string; assets?: number } | null>(null);

    const [ollamaInfo, setOllamaInfo] = useState<{ modelCount: number; url: string } | null>(null);

    const checkAll = useCallback(async () => {
        setStatuses(prev => ({ ...prev, gemini: 'loading', nvidia: 'loading', sheets: 'loading', ollama: 'loading' }));
        
        const ollamaConfigRaw = localStorage.getItem('ollamaConfig');
        let ollamaRes: { success: boolean; modelCount: number } = { success: false, modelCount: 0 };
        let ollamaUrl = 'N/D';

        let parsedOllamaConfig: Partial<OllamaConfig> | undefined;
        if (ollamaConfigRaw) {
            try {
                parsedOllamaConfig = JSON.parse(ollamaConfigRaw) as OllamaConfig;
            } catch {
                parsedOllamaConfig = undefined;
            }
        }
        const res = await checkOllamaConnection(parsedOllamaConfig);
        ollamaRes = {
            success: res.success,
            modelCount: res.modelCount ?? 0
        };
        ollamaUrl = parsedOllamaConfig?.baseUrl || (res.success ? 'Secrets (Servidor)' : 'N/D');

        const savedGeminiKey = localStorage.getItem('geminiApiKey');
        const [gemini, nvidia] = await Promise.all([
            checkGeminiConnection(savedGeminiKey || undefined),
            checkNvidiaConnection(),
        ]);

        setNvidiaInfo({
            configured: nvidia.configured,
            model: nvidia.model,
            latencyMs: nvidia.latencyMs,
            error: nvidia.error,
        });

        let sheetsStatus: ServiceStatus = 'degraded';
        if (isGasConfigured()) {
            const ping = await pingGas();
            if (ping.success) {
                sheetsStatus = 'operational';
                setSheetsMessage(`Conectado ao Apps Script (${String(ping.serverTime || 'OK')}).`);
            } else {
                sheetsStatus = 'critical';
                setSheetsMessage(ping.error || 'Falha ao conectar com a URL do Apps Script.');
            }
        } else {
            sheetsStatus = 'degraded';
            setSheetsMessage('Modo Local / Demonstração ativo. Configure a URL da Planilha Google em Configurações.');
        }

        setOllamaInfo({ modelCount: ollamaRes.modelCount, url: ollamaUrl });

        setStatuses({
            deriv: isConnecting ? 'loading' : isConnected ? 'operational' : 'critical',
            gemini: gemini.success ? 'operational' : 'critical',
            nvidia: nvidia.success ? 'operational' : nvidia.configured ? 'critical' : 'degraded',
            sheets: sheetsStatus,
            ollama: ollamaRes.success ? 'operational' : 'critical'
        });
    }, [isConnected, isConnecting]);

    useEffect(() => {
        checkAll();
    }, [checkAll]);

    const handleTestToken = async () => {
        if (!testToken.trim()) {
            setTestResult({ success: false, msg: 'Insira um token para validar.' });
            return;
        }
        setIsTestingToken(true);
        const accountId = accountType === 'demo' ? 'DOT93059550' : 'ROT91769363';
        const res = await checkDerivConnection(testToken.trim(), accountId, accountType);
        setIsTestingToken(false);
        const okLabel = res.resolvedAccountId
            ? `Conexão OK (${res.resolvedAccountId})`
            : 'Handshake OTP e WebSocket OK!';
        setTestResult({ success: res.success, msg: res.error || okLabel, assets: res.assetCount });
    };

    const applyTestedToken = () => {
        if (accountType === 'demo') setTokens({ demo: testToken.trim() });
        else setTokens({ real: testToken.trim() });
        setTestToken('');
        setTestResult(null);
        toast({ title: "Token Aplicado" });
    };

    const toggleService = (id: string) => {
        setOpenServices(prev => ({ ...prev, [id]: !prev[id] }));
    };

    return (
        <div className="min-h-[100dvh] bg-[#0E1116] text-[#E6EDF3] px-3.5 sm:px-8 py-5 sm:py-8 font-body">
            <div className="max-w-4xl mx-auto space-y-6 sm:space-y-8">
                
                <div className="flex items-center justify-between border-b border-[#30363D] pb-4 sm:pb-6">
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                        <div className="bg-[#238636]/10 p-2.5 sm:p-3 rounded-xl shrink-0">
                            <Activity className="h-6 w-6 sm:h-8 sm:w-8 text-[#3FB950]" />
                        </div>
                        <div className="min-w-0">
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">System Operational Status</h1>
                            <p className="text-[#8B949E] text-xs sm:text-sm font-mono mt-0.5 truncate">Ref: {hookVersion}</p>
                        </div>
                    </div>
                </div>

                <div data-tip="status-services" className="space-y-2">
                    <ServiceItem 
                        id="deriv"
                        name="API Deriv (Options OTP Engine)" 
                        status={statuses.deriv} 
                        icon={<Globe className="h-5 w-5" />}
                        isOpen={openServices.deriv}
                        onToggle={() => toggleService('deriv')}
                    >
                        <div className="space-y-6">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="bg-[#161B22] p-3 rounded-md border border-[#30363D]">
                                    <div className="flex items-center gap-2 mb-2 text-[#E6EDF3]">
                                        <Lock className="h-3 w-3" /> <span className="text-xs font-bold uppercase">Active Token</span>
                                    </div>
                                    <p className="font-mono text-[#3FB950] break-all">{maskedToken || 'Nenhum token configurado'}</p>
                                    <div className="flex items-center justify-between mt-2">
                                        <span className="text-[10px] text-[#8B949E]">Source: {tokenSource.toUpperCase()}</span>
                                        <span className="text-[10px] text-[#8B949E]">AppID: {appId}</span>
                                    </div>
                                    {activeToken && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="mt-2 h-7 text-[11px] border-[#30363D] hover:bg-[#21262d]"
                                            onClick={() => {
                                                disconnect(accountType);
                                                toast({ title: "Token local removido", description: "Reconectando via Secrets do servidor (DERIV_API_KEY)." });
                                            }}
                                        >
                                            Limpar Token Local (Usar Secrets)
                                        </Button>
                                    )}
                                </div>
                                <div className="bg-[#161B22] p-3 rounded-md border border-[#30363D]">
                                    <div className="flex items-center gap-2 mb-2 text-[#E6EDF3]">
                                        <Terminal className="h-3 w-3" /> <span className="text-xs font-bold uppercase">Network Diagnostics</span>
                                    </div>
                                    <div className="space-y-1 text-xs">
                                        <div className="flex justify-between">
                                            <span>Estado:</span>
                                            <span className={isConnected ? "text-[#3FB950]" : "text-[#F85149]"}>{isConnected ? 'ESTABLISHED' : isConnecting ? 'CONNECTING...' : 'DISCONNECTED'}</span>
                                        </div>
                                        {rawErrorCode && (
                                            <div className="flex justify-between text-[#F85149]">
                                                <span>Erro Bruto:</span>
                                                <span className="font-bold">{rawErrorCode}</span>
                                            </div>
                                        )}
                                        {connectionError && (
                                            <p className="text-[#F85149] text-[11px] mt-1 break-words">{connectionError}</p>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <span className="text-xs font-bold uppercase text-[#E6EDF3] flex items-center gap-2">
                                    <Clock className="h-3 w-3" /> Linha do Tempo da Conexão
                                </span>
                                <div className="bg-[#0D1117] border border-[#30363D] rounded-md p-3 max-h-48 overflow-y-auto">
                                    {connectionEvents && connectionEvents.length > 0 ? (
                                        connectionEvents.map((ev: ConnectionEvent, i: number) => (
                                            <div key={i} className="flex gap-3 mb-2 last:mb-0 border-l border-[#30363D] pl-3 relative">
                                                <div className={cn("absolute -left-[5px] top-1 h-2 w-2 rounded-full", 
                                                    ev.type === 'success' ? 'bg-[#3FB950]' : 
                                                    ev.type === 'error' ? 'bg-[#F85149]' : 
                                                    ev.type === 'warning' ? 'bg-[#F0B429]' : 'bg-[#21262d]'
                                                )} />
                                                <span className="text-[#8B949E] whitespace-nowrap text-[10px]">{ev.timestamp}</span>
                                                <span className={cn("text-[11px]",
                                                    ev.type === 'error' ? 'text-[#F85149]' : 
                                                    ev.type === 'success' ? 'text-[#3FB950]' : 'text-[#E6EDF3]'
                                                )}>{ev.message}</span>
                                            </div>
                                        ))
                                    ) : (
                                        <p className="text-center italic opacity-50 py-4 text-xs">Nenhum evento registado.</p>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-3 bg-[#161B22]/50 p-4 rounded-lg border border-dashed border-[#30363D]">
                                <span className="text-xs font-bold uppercase text-[#E6EDF3] flex items-center gap-2">
                                    <Search className="h-3 w-3" /> Sandbox: Testar novo fluxo OTP
                                </span>
                                <div className="flex flex-col sm:flex-row gap-2">
                                    <Input 
                                        type="password"
                                        placeholder="Seu token de API..."
                                        className="font-mono bg-[#0D1117] border-[#30363D] text-[#3FB950] h-10 sm:h-9"
                                        value={testToken}
                                        onChange={(e) => setTestToken(e.target.value)}
                                    />
                                    <Button 
                                        size="sm" 
                                        variant="outline" 
                                        className="h-10 sm:h-9 w-full sm:w-auto border-[#30363D] hover:bg-[#21262d]"
                                        onClick={handleTestToken}
                                        disabled={isTestingToken}
                                    >
                                        {isTestingToken ? <Loader2 className="h-4 w-4 animate-spin" /> : "Validar"}
                                    </Button>
                                </div>
                                {testResult && (
                                    <div className={cn("mt-2 p-3 rounded-md text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2", 
                                        testResult.success ? "bg-[#238636]/10 border border-[#238636]/30 text-[#3FB950]" : "bg-[#f85149]/10 border border-[#f85149]/30 text-[#F85149]"
                                    )}>
                                        <div className="flex items-center gap-2 min-w-0">
                                            {testResult.success ? <ShieldCheck className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
                                            <span className="break-words">{testResult.msg} {testResult.assets ? `(${testResult.assets} ativos)` : ''}</span>
                                        </div>
                                        {testResult.success && (
                                            <Button size="sm" className="bg-[#238636] hover:bg-[#2ea043] text-white h-8 sm:h-7 w-full sm:w-auto" onClick={applyTestedToken}>
                                                APLICAR
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </ServiceItem>
                    
                    <ServiceItem 
                        id="ollama"
                        name="IA Local (Ollama Studio)" 
                        status={statuses.ollama} 
                        icon={<Laptop className="h-5 w-5" />}
                        isOpen={openServices.ollama}
                        onToggle={() => toggleService('ollama')}
                    >
                        <div className="space-y-2">
                            <p>Handshake com Gateway Local: <strong>{ollamaInfo?.url}</strong></p>
                            <p>Modelos Sincronizados na VRAM: <strong>{ollamaInfo?.modelCount}</strong></p>
                            <p className="text-[11px] opacity-70">O sistema utiliza o endpoint /api/chat para processamento local.</p>
                        </div>
                    </ServiceItem>

                    <ServiceItem 
                        id="gemini"
                        name="Google Gemini IA" 
                        status={statuses.gemini} 
                        icon={<Cpu className="h-5 w-5" />}
                        isOpen={openServices.gemini}
                        onToggle={() => toggleService('gemini')}
                    >
                        <div className="space-y-2">
                            <p>Neuro-motor gemini-2.5-flash operacional.</p>
                            <div className="flex items-center gap-2 mt-2">
                                <Badge variant="outline" className={cn(localStorage.getItem('geminiApiKey') ? "border-green-500 text-green-500" : "border-amber-500 text-amber-500")}>
                                    {localStorage.getItem('geminiApiKey') ? "Chave Personalizada Ativa" : "Usando Chave do Servidor"}
                                </Badge>
                            </div>
                        </div>
                    </ServiceItem>

                    <ServiceItem 
                        id="nvidia"
                        name="NVIDIA NIM IA (Fallback Automático)" 
                        status={statuses.nvidia} 
                        icon={<Server className="h-5 w-5" />}
                        isOpen={openServices.nvidia}
                        onToggle={() => toggleService('nvidia')}
                    >
                        <div className="space-y-2">
                            <p>Modelo de Fallback: <strong>{nvidiaInfo?.model || 'nvidia/nemotron-3.5-lightning-30b-a3b'}</strong></p>
                            {nvidiaInfo?.latencyMs !== undefined && (
                                <p>Latência do endpoint: <strong>{nvidiaInfo.latencyMs}ms</strong></p>
                            )}
                            {nvidiaInfo?.error && (
                                <p className="text-[#F0B429] text-xs">{nvidiaInfo.error}</p>
                            )}
                            <p className="text-[11px] opacity-70">
                                Acionado automaticamente no servidor via NVIDIA_API_KEY quando Ollama local ou Gemini estiverem indisponíveis.
                            </p>
                        </div>
                    </ServiceItem>

                    <ServiceItem 
                        id="sheets"
                        name="Planilha Google (Google Apps Script)" 
                        status={statuses.sheets} 
                        icon={<Database className="h-5 w-5" />}
                        isOpen={openServices.sheets}
                        onToggle={() => toggleService('sheets')}
                    >
                        <div className="space-y-1">
                            <p>{sheetsMessage}</p>
                            {getGasUrl() && <p className="text-[11px] opacity-70 break-all">Endpoint: {getGasUrl()}</p>}
                        </div>
                    </ServiceItem>
                </div>

                {/* Matriz Auditada de Prontidão dos Laboratórios */}
                <section data-tip="status-lab-readiness" className="border border-[#30363D] bg-[#161B22] rounded-lg p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#30363D] pb-3">
                        <div className="flex items-center gap-2.5">
                            <ShieldCheck className="h-5 w-5 text-[#3FB950]" />
                            <div>
                                <h2 className="text-base font-semibold text-[#E6EDF3]">
                                    Auditoria de Prontidão dos Laboratórios
                                </h2>
                                <p className="text-xs text-[#8B949E]">
                                    Classificação técnica por camada de risco (Pesquisa → Demo Validado → Pré-requisitos antes de capital real).
                                </p>
                            </div>
                        </div>
                        <Badge variant="outline" className="border-[#30363D] text-[#8B949E] font-mono text-[11px] w-fit">
                            {LAB_READINESS_MATRIX.length} laboratórios auditados
                        </Badge>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {LAB_READINESS_MATRIX.map((lab) => {
                            const badgeStyle =
                                lab.tier === 'PRODUCTION_RESEARCH'
                                    ? 'border-[#3FB950]/40 text-[#3FB950] bg-[#3FB950]/10'
                                    : lab.tier === 'DEMO_READY'
                                      ? 'border-[#58A6FF]/40 text-[#58A6FF] bg-[#58A6FF]/10'
                                      : 'border-[#F0B429]/40 text-[#F0B429] bg-[#F0B429]/10';
                            return (
                                <Link
                                    key={lab.route}
                                    href={lab.route}
                                    className="block rounded-md border border-[#30363D] bg-[#0D1117]/70 p-3.5 hover:border-[#8B949E] transition-colors space-y-1.5"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <p className="text-sm font-semibold text-[#E6EDF3]">{lab.name}</p>
                                            <p className="text-[11px] font-mono text-[#8B949E]">{lab.category} · {lab.route}</p>
                                        </div>
                                        <span className={cn("text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border whitespace-nowrap", badgeStyle)}>
                                            {lab.tierLabel}
                                        </span>
                                    </div>
                                    <p className="text-xs text-[#C9D1D9] leading-relaxed">{lab.summary}</p>
                                    <p className="text-[11px] text-[#8B949E] leading-relaxed">
                                        <span className="text-[#E6EDF3]/90 font-medium">Pré-requisito:</span> {lab.prerequisites}
                                    </p>
                                </Link>
                            );
                        })}
                    </div>
                </section>
            </div>
        </div>
    );
}

export default function StatusPage() {
  return (
    <DerivApiProviderV2>
      <StatusPageContent />
    </DerivApiProviderV2>
  );
}

