// /src/components/labs/Mt5PythonBridgeModal.tsx
// Modal "Setup Ponte Windows (Python MT5)" com teste de saúde, configuração de conexão
// e script completo `mt5_bridge_server.py` (FastAPI + WebSockets + MetaTrader5) pronto para copiar ou baixar.
'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  PlugZap,
  Server,
  Terminal,
  Wifi,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { MT5_PYTHON_BRIDGE_SCRIPT } from '@/services/mt5-bridge-adapter';
import type { Mt5BridgeConfig } from '@/types/mt5-omni-desk';

interface Mt5PythonBridgeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bridgeConfig: Mt5BridgeConfig;
  onSaveAndConnect: (nextConfig: Mt5BridgeConfig) => void;
  onTestHealth: (
    httpUrl: string,
    authToken: string
  ) => Promise<{ ok: boolean; latencyMs: number; detail: string; serverName?: string }>;
}

export function Mt5PythonBridgeModal({
  open,
  onOpenChange,
  bridgeConfig,
  onSaveAndConnect,
  onTestHealth,
}: Mt5PythonBridgeModalProps) {
  const [httpUrl, setHttpUrl] = useState(bridgeConfig.httpUrl);
  const [wsUrl, setWsUrl] = useState(bridgeConfig.wsUrl);
  const [authToken, setAuthToken] = useState(bridgeConfig.authToken);
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    detail: string;
  } | null>(null);

  const installCommand = 'pip install MetaTrader5 fastapi uvicorn websockets pydantic';

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(MT5_PYTHON_BRIDGE_SCRIPT);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleCopyInstall = async () => {
    try {
      await navigator.clipboard.writeText(installCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleDownloadPy = () => {
    const blob = new Blob([MT5_PYTHON_BRIDGE_SCRIPT], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mt5_bridge_server.py';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleRunTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    const res = await onTestHealth(httpUrl, authToken);
    setTestResult(res);
    setIsTesting(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col p-0 overflow-hidden bg-card border-border">
        <DialogHeader className="px-6 py-4 border-b border-border shrink-0">
          <DialogTitle className="font-headline text-lg font-semibold flex items-center gap-2">
            <Server className="h-4 w-4 text-primary shrink-0" />
            Setup Ponte Windows (Python MetaTrader 5)
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm text-muted-foreground">
            Conecte o Claritas diretamente ao seu terminal MetaTrader 5 no Windows (Deriv MT5 Conta Micro $10–$100 ou B3 Clear/XP/BTG) com latência sub-15ms e idempotência por Magic Number 900820.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Passo 1: Configuração da Ponte Local */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">
              01. Endereço da Ponte Local e Teste de Latência
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="mt5-http-url" className="text-xs text-muted-foreground">
                  Endpoint REST Local
                </label>
                <input
                  id="mt5-http-url"
                  type="text"
                  value={httpUrl}
                  onChange={(e) => setHttpUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8765"
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 text-xs font-mono text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mt5-ws-url" className="text-xs text-muted-foreground">
                  Stream WebSocket Ticks
                </label>
                <input
                  id="mt5-ws-url"
                  type="text"
                  value={wsUrl}
                  onChange={(e) => setWsUrl(e.target.value)}
                  placeholder="ws://127.0.0.1:8765/ws"
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 text-xs font-mono text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mt5-bridge-token" className="text-xs text-muted-foreground">
                  Token Local (Opcional · OMNI_BRIDGE_TOKEN)
                </label>
                <input
                  id="mt5-bridge-token"
                  type="password"
                  value={authToken}
                  onChange={(e) => setAuthToken(e.target.value)}
                  placeholder="Deixe vazio se não definir no Python"
                  className="w-full h-9 rounded-lg border border-input bg-background px-3 text-xs font-mono text-foreground"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRunTest}
                disabled={isTesting}
                className="h-9 px-3.5 text-xs whitespace-nowrap"
              >
                <Wifi className="h-3.5 w-3.5 mr-1.5" />
                {isTesting ? 'Testando ponte...' : 'Testar Conexão (/health)'}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  onSaveAndConnect({
                    mode: 'BRIDGE_LIVE',
                    httpUrl: httpUrl.trim() || 'http://127.0.0.1:8765',
                    wsUrl: wsUrl.trim() || 'ws://127.0.0.1:8765/ws',
                    authToken,
                  });
                  onOpenChange(false);
                }}
                className="h-9 px-4 text-xs whitespace-nowrap"
              >
                <PlugZap className="h-3.5 w-3.5 mr-1.5" />
                Conectar Ponte MT5 Real
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onSaveAndConnect({
                    mode: 'DERIV_LIVE_PAPER',
                    httpUrl: httpUrl.trim() || 'http://127.0.0.1:8765',
                    wsUrl: wsUrl.trim() || 'ws://127.0.0.1:8765/ws',
                    authToken,
                  });
                  onOpenChange(false);
                }}
                className="h-9 px-3 text-xs whitespace-nowrap"
              >
                Deriv.com Ao Vivo (Paper)
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onSaveAndConnect({
                    mode: 'SIMULATION',
                    httpUrl: httpUrl.trim() || 'http://127.0.0.1:8765',
                    wsUrl: wsUrl.trim() || 'ws://127.0.0.1:8765/ws',
                    authToken,
                  });
                  onOpenChange(false);
                }}
                className="h-9 px-3 text-xs text-muted-foreground whitespace-nowrap"
              >
                Simulador Offline
              </Button>
            </div>

            {testResult && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs font-mono ${
                  testResult.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                }`}
              >
                {testResult.ok ? 'OK · ' : 'Aviso · '}
                {testResult.detail}
              </div>
            )}
          </div>

          {/* Passo 2: Instruções rápidas Windows */}
          <div className="space-y-2.5 border-t border-border/70 pt-5">
            <h3 className="text-sm font-semibold text-foreground">
              02. Preparação em 2 Minutos no Windows
            </h3>
            <ol className="space-y-1.5 text-xs text-muted-foreground list-decimal list-inside leading-relaxed">
              <li>
                Abra o terminal <strong className="text-foreground">MetaTrader 5</strong> logado na sua conta Deriv MT5 ou B3 (Clear, XP, BTG) e habilite o botão <strong className="text-foreground">Negociação Algorítmica</strong> na barra superior.
              </li>
              <li>
                No PowerShell ou Prompt de Comando (Python 3.10+ 64-bit), instale as dependências:
              </li>
            </ol>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs text-foreground">
              <span className="truncate flex items-center gap-2">
                <Terminal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                {installCommand}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCopyInstall}
                className="h-7 px-2 text-xs shrink-0 whitespace-nowrap"
              >
                {copiedCmd ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                <span className="ml-1">{copiedCmd ? 'Copiado' : 'Copiar'}</span>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              3. Salve o arquivo <code className="font-mono text-foreground">mt5_bridge_server.py</code> abaixo e execute{' '}
              <code className="font-mono text-foreground">python mt5_bridge_server.py</code>. Depois clique em <strong className="text-foreground">Conectar Ponte MT5 Real</strong> acima.
            </p>
          </div>

          {/* Passo 3: Código Python completo */}
          <div className="space-y-2 border-t border-border/70 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                03. Código Completo · mt5_bridge_server.py
              </h3>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyScript}
                  className="h-8 px-3 text-xs whitespace-nowrap"
                >
                  {copiedScript ? <Check className="h-3.5 w-3.5 mr-1.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
                  {copiedScript ? 'Código Copiado' : 'Copiar Script'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleDownloadPy}
                  className="h-8 px-3 text-xs whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                  Baixar .py
                </Button>
              </div>
            </div>
            <pre className="rounded-xl border border-border bg-slate-950 text-slate-100 p-4 text-[11.5px] leading-relaxed font-mono overflow-x-auto max-h-[340px]">
              <code>{MT5_PYTHON_BRIDGE_SCRIPT}</code>
            </pre>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
