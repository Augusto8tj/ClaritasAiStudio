// /src/components/admin/sheets-config-panel.tsx
'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  FolderOpen,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { GAS_CODE_GS } from '@/codeSnippets';
import {
  getDriveConfigGas,
  getGasUrl,
  isGasConfigured,
  pingGas,
  saveDriveConfigGas,
  setGasUrl,
} from '@/services/gasApi';
import { syncAllUserData } from '@/services/gasStore';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

export function SheetsConfigPanel() {
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();

  const [urlInput, setUrlInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [pingResult, setPingResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Google Drive Root Folder Config (Admin)
  const [driveFolderId, setDriveFolderId] = useState('');
  const [driveFolderName, setDriveFolderName] = useState('');
  const [savingDrive, setSavingDrive] = useState(false);

  useEffect(() => {
    setUrlInput(getGasUrl());
    getDriveConfigGas().then((cfg) => {
      if (cfg.success) {
        setDriveFolderId(cfg.folderId || '');
        setDriveFolderName(cfg.folderName || '');
      }
    });
  }, []);

  const handleSaveUrl = () => {
    setGasUrl(urlInput.trim());
    toast({
      title: urlInput.trim() ? 'URL da Planilha Salva' : 'Modo Local Ativado',
      description: urlInput.trim()
        ? 'Agora clique em "Testar Conexão" para validar a comunicação.'
        : 'O aplicativo voltará a operar em modo local/demonstração.',
    });
  };

  const handleTestConnection = async () => {
    const target = urlInput.trim();
    if (!target) {
      setPingResult({
        ok: false,
        message: 'Informe a URL do Web App do Google Apps Script (/exec).',
      });
      return;
    }
    setTesting(true);
    setPingResult(null);
    try {
      const res = await pingGas(target);
      if (res.success) {
        setGasUrl(target);
        setPingResult({
          ok: true,
          message: `Conexão estabelecida! Servidor Claritas ativo (${String(
            res.serverTime || 'America/Sao_Paulo'
          )}).`,
        });
        toast({ title: 'Conexão confirmada com a Planilha Google!' });
      } else {
        setPingResult({
          ok: false,
          message: res.error || 'Não foi possível validar o Web App.',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleManualSync = async () => {
    if (!user) return;
    setSyncing(true);
    try {
      await syncAllUserData(user.id, true);
      toast({
        title: 'Sincronização concluída',
        description: 'Todos os dados da Planilha Google foram mesclados com segurança.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyCodeGs = async () => {
    try {
      await navigator.clipboard.writeText(GAS_CODE_GS);
      setCopied(true);
      toast({
        title: 'code.gs copiado!',
        description: 'Cole o código no editor do Google Apps Script da sua planilha.',
      });
      setTimeout(() => setCopied(false), 3000);
    } catch {
      toast({
        variant: 'destructive',
        title: 'Não foi possível copiar automaticamente',
        description: 'Abra a visualização abaixo e copie o código manualmente.',
      });
      setShowCode(true);
    }
  };

  const handleSaveDriveConfig = async () => {
    if (!driveFolderId.trim()) {
      toast({
        variant: 'destructive',
        title: 'ID obrigatório',
        description: 'Informe o ID da pasta raiz no Google Drive.',
      });
      return;
    }
    setSavingDrive(true);
    try {
      const res = await saveDriveConfigGas(driveFolderId.trim());
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Falha ao salvar pasta do Drive',
          description: res.error || 'Verifique se o ID existe e se o script tem permissão.',
        });
        return;
      }
      setDriveFolderName(String(res.folderName || 'Configurada'));
      toast({
        title: 'Pasta raiz do Google Drive salva',
        description: `Arquivos serão organizados em "${String(res.folderName || driveFolderId)}".`,
      });
    } finally {
      setSavingDrive(false);
    }
  };

  const configured = isGasConfigured();

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="font-headline flex items-center gap-2">
              <Database className="h-5 w-5 text-primary" />
              Configuração da Planilha Google &amp; code.gs
            </CardTitle>
            <CardDescription>
              Banco de dados gratuito, rápido e seguro via Google Sheets + Apps Script + Google Drive.
            </CardDescription>
          </div>
          <Badge variant={configured ? 'default' : 'secondary'}>
            {configured ? 'Conectado à Nuvem' : 'Modo Local / Demo'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* URL do Web App */}
        <div className="space-y-2">
          <Label htmlFor="gas-webapp-url">URL do Web App do Google Apps Script</Label>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              id="gas-webapp-url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://script.google.com/macros/s/SEU_DEPLOYMENT_ID/exec"
              className="font-mono text-xs"
            />
            <div className="flex gap-2 shrink-0">
              <Button type="button" variant="outline" onClick={handleSaveUrl}>
                Salvar URL
              </Button>
              <Button type="button" onClick={handleTestConnection} disabled={testing}>
                {testing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Cloud className="mr-2 h-4 w-4" />
                )}
                Testar Conexão
              </Button>
            </div>
          </div>
          {pingResult && (
            <Alert variant={pingResult.ok ? 'default' : 'destructive'}>
              {pingResult.ok ? (
                <CheckCircle2 className="h-4 w-4 text-green-600" />
              ) : (
                <XCircle className="h-4 w-4" />
              )}
              <AlertTitle>{pingResult.ok ? 'Planilha Operacional' : 'Erro na Conexão'}</AlertTitle>
              <AlertDescription className="text-xs">{pingResult.message}</AlertDescription>
            </Alert>
          )}
        </div>

        {/* Botão Copiar code.gs em 1 clique + Sincronização Manual */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t">
          <Button type="button" onClick={handleCopyCodeGs}>
            {copied ? (
              <Check className="mr-2 h-4 w-4" />
            ) : (
              <Copy className="mr-2 h-4 w-4" />
            )}
            {copied ? 'code.gs Copiado!' : 'Copiar code.gs em 1 clique'}
          </Button>
          {configured && user && (
            <Button type="button" variant="outline" onClick={handleManualSync} disabled={syncing}>
              {syncing ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Sincronizar Agora
            </Button>
          )}
          <Collapsible open={showCode} onOpenChange={setShowCode} className="w-full">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="text-xs">
                {showCode ? 'Ocultar código code.gs' : 'Visualizar código code.gs completo'}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-2">
              <pre className="max-h-80 overflow-auto rounded-md border bg-muted/50 p-3 text-[11px] font-mono leading-relaxed">
                {GAS_CODE_GS}
              </pre>
            </CollapsibleContent>
          </Collapsible>
        </div>

        {/* Pasta Raiz do Google Drive (Admin) */}
        {isAdmin && (
          <div className="space-y-2 pt-4 border-t">
            <Label htmlFor="drive-root-folder" className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-primary" />
              Pasta Raiz do Google Drive (ID da Pasta para Anexos/PDFs)
            </Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id="drive-root-folder"
                value={driveFolderId}
                onChange={(e) => setDriveFolderId(e.target.value)}
                placeholder="Ex: 1AbCdEfGhIjKlMnOpQrStUvWxYz"
                className="font-mono text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={handleSaveDriveConfig}
                disabled={savingDrive}
              >
                {savingDrive && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar Pasta Drive
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {driveFolderName
                ? `Pasta atual vinculada: ${driveFolderName}`
                : 'Copie o ID após "/folders/" na URL da pasta do Google Drive.'}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
