
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import { Button } from '@/components/ui/button';
import { ShieldCheck, ShieldX, Loader2, RefreshCw, Laptop, Cloud } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { OllamaConfig } from '@/lib/types';

type Status = 'loading' | 'success' | 'error';

const StatusIcon = ({ status, serviceName, errorMsg, icon: CustomIcon }: { status: Status; serviceName: string; errorMsg?: string | null; icon?: React.ReactNode }) => {
  let icon;
  let tooltipMessage = '';
  let colorClass = '';

  switch (status) {
    case 'loading':
      icon = <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
      tooltipMessage = `A verificar status de: ${serviceName}...`;
      break;
    case 'success':
      icon = CustomIcon || <ShieldCheck className="h-4 w-4 text-green-500" />;
      tooltipMessage = `${serviceName}: Conexão bem-sucedida.`;
      colorClass = 'text-green-500';
      break;
    case 'error':
      icon = <ShieldX className="h-4 w-4 text-destructive" />;
      tooltipMessage = `${serviceName}: Falha na conexão.`;
      colorClass = 'text-destructive';
      break;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className={cn("inline-flex items-center gap-1.5 whitespace-nowrap shrink-0", colorClass)}>
          {icon}
          <span className="text-xs font-medium leading-none">{serviceName}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <p className="font-bold">{serviceName}</p>
        <p>{tooltipMessage}</p>
        {status === 'error' && errorMsg && <p className="text-xs mt-1 border-t pt-1">{errorMsg}</p>}
      </TooltipContent>
    </Tooltip>
  );
};

export function ApiStatusIndicatorV2() {
  const { isConnected, isConnecting, connectionError, reconnect } = useDerivApiV2();
  const [iaCloudStatus, setIaCloudStatus] = useState<Status>('loading');
  const [iaLocalStatus, setIaLocalStatus] = useState<Status>('loading');
  const [isChecking, setIsChecking] = useState(false);

  const checkIAs = useCallback(async () => {
    setIaCloudStatus('loading');
    setIaLocalStatus('loading');
    
    // 1. Check Gemini (Cloud)
    try {
      const savedGeminiKey = localStorage.getItem('geminiApiKey');
      const geminiResp = await fetch('/api/health/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'gemini', geminiKey: savedGeminiKey || undefined }),
        cache: 'no-store',
      });
      const geminiRes = await geminiResp.json();
      setIaCloudStatus(geminiRes?.success ? 'success' : 'error');
    } catch {
      setIaCloudStatus('error');
    }

    // 2. Check Ollama (Local)
    const ollamaConfigRaw = localStorage.getItem('ollamaConfig');
    try {
      let config: Partial<OllamaConfig>;
      if (ollamaConfigRaw) {
        config = JSON.parse(ollamaConfigRaw) as OllamaConfig;
      } else {
        config = {
          baseUrl: process.env.NEXT_PUBLIC_OLLAMA_BASE_URL || '',
          apiKey: '',
          model: 'llama3',
          temperature: 0.2,
          keepAlive: '5m',
        };
      }
      const ollamaResp = await fetch('/api/health/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'ollama', ollamaConfig: config }),
        cache: 'no-store',
      });
      const ollamaRes = await ollamaResp.json();
      setIaLocalStatus(ollamaRes?.success ? 'success' : 'error');
    } catch (e) {
      console.error('[ApiStatusIndicatorV2] Erro ao verificar Ollama:', e);
      setIaLocalStatus('error');
    }
  }, []);

  const runAllChecks = useCallback(async () => {
    setIsChecking(true);
    await Promise.all([
      reconnect(),
      checkIAs()
    ]);
    setIsChecking(false);
  }, [reconnect, checkIAs]);

  useEffect(() => {
    checkIAs();
  }, [checkIAs]);

  const derivStatus: Status = isConnecting ? 'loading' : isConnected ? 'success' : 'error';

  return (
    <TooltipProvider>
      <div className="inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-lg border border-border/80 bg-background px-3 py-1.5 min-h-[36px]">
        <StatusIcon 
            status={derivStatus} 
            serviceName="Corretora" 
            errorMsg={connectionError} 
        />
        
        {/* Mostra a saúde da IA Local (Ollama) que é usada no terminal */}
        <StatusIcon 
            status={iaLocalStatus} 
            serviceName="IA Local" 
            icon={<Laptop className="h-3.5 w-3.5 shrink-0" />}
        />

        {/* Mostra a saúde da IA Cloud (Gemini) que é usada nos chats e insights */}
        <StatusIcon 
            status={iaCloudStatus} 
            serviceName="IA Cloud" 
            icon={<Cloud className="h-3.5 w-3.5 shrink-0" />}
        />

        <Tooltip>
            <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={runAllChecks}>
                    <RefreshCw className={cn("h-3.5 w-3.5", isChecking && "animate-spin")} />
                </Button>
            </TooltipTrigger>
            <TooltipContent>
                <p>Verificar Conexões</p>
            </TooltipContent>
        </Tooltip>
      </div>
    </TooltipProvider>
  );
}
