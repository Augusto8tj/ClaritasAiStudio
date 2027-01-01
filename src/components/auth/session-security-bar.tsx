// /src/components/auth/session-security-bar.tsx
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  Clock,
  Infinity as InfinityIcon,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { useAuth, type InactivityOption } from '@/features/auth/hooks/use-auth';
import {
  retryPendingSync,
  subscribeSyncStatus,
  type SyncStatusState,
} from '@/services/gasApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

const INACTIVITY_OPTIONS: InactivityOption[] = [10, 15, 20, 30, 0];

function formatCountdown(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SessionSecurityBar() {
  const router = useRouter();
  const { toast } = useToast();
  const {
    user,
    isLocked,
    needsPasswordChange,
    inactivityMinutes,
    remainingSeconds,
    setInactivityMinutes,
    lockScreen,
    unlockScreen,
    logout,
    changePassword,
  } = useAuth();

  const [syncState, setSyncState] = useState<SyncStatusState>({
    mode: 'local',
    cloudState: 'saved_local',
    lastError: null,
    lastSyncedAt: null,
    pendingCount: 0,
  });
  const [retrying, setRetrying] = useState(false);

  // Estado da tela de bloqueio (preserva formulários montados embaixo)
  const [unlockPwd, setUnlockPwd] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Modal de troca recomendada de senha provisória
  const [changePwdOpen, setChangePwdOpen] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  useEffect(() => {
    return subscribeSyncStatus(setSyncState);
  }, []);

  if (!user) return null;

  const isIndefinite = inactivityMinutes === 0;
  const isWarning = !isIndefinite && remainingSeconds <= 60 && remainingSeconds > 0;

  const handleRetrySync = async () => {
    setRetrying(true);
    try {
      const res = await retryPendingSync(user?.uid || user?.id);
      if (res.remaining === 0) {
        toast({
          title: 'Sincronizado na Nuvem',
          description: `${res.synced} alteração(ões) enviada(s) para a Planilha Google.`,
        });
      } else {
        toast({
          variant: 'destructive',
          title: 'Sincronização ainda pendente',
          description: res.lastError || `Restam ${res.remaining} operação(ões) na fila.`,
        });
      }
    } finally {
      setRetrying(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await unlockScreen(unlockPwd);
      if (!res.success) {
        setUnlockError(res.error || 'Senha incorreta.');
        return;
      }
      setUnlockPwd('');
      toast({
        title: 'Sessão desbloqueada',
        description: 'Seus rascunhos e telas abertas foram preservados.',
      });
    } finally {
      setUnlocking(false);
    }
  };

  const handleSwitchUser = async () => {
    setUnlockPwd('');
    await logout();
    router.replace('/login');
  };

  const handleQuickPwdChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPwd.length < 6) {
      toast({
        variant: 'destructive',
        title: 'Senha inválida',
        description: 'A nova senha deve ter pelo menos 6 caracteres.',
      });
      return;
    }
    setSavingPwd(true);
    try {
      const res = await changePassword(currentPwd, newPwd);
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Erro ao trocar senha',
          description: res.error || 'Verifique sua senha atual.',
        });
        return;
      }
      toast({ title: 'Senha atualizada com sucesso!' });
      setCurrentPwd('');
      setNewPwd('');
      setChangePwdOpen(false);
    } finally {
      setSavingPwd(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-1 sm:gap-2">
        {/* Alerta de troca de senha provisória */}
        {needsPasswordChange && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setChangePwdOpen(true)}
            className="h-9 sm:h-8 px-2 sm:px-2.5 text-xs border-amber-500/50 text-amber-700 dark:text-amber-400"
            title="Trocar Senha Provisória"
          >
            <KeyRound className="h-3.5 w-3.5 sm:mr-1.5" />
            <span className="hidden md:inline">Trocar Senha Provisória</span>
          </Button>
        )}

        {/* Estado explícito de sincronização (saved_local / sync_pending / syncing / synced / sync_failed) + retry */}
        {syncState.cloudState === 'sync_failed' || syncState.mode === 'error' ? (
          <Button
            variant="destructive"
            size="sm"
            onClick={handleRetrySync}
            disabled={retrying}
            className="h-9 sm:h-8 px-2 sm:px-2.5 text-xs"
            title={syncState.lastError || 'Falha ao sincronizar com a Planilha Google'}
          >
            {retrying ? (
              <Loader2 className="h-3.5 w-3.5 sm:mr-1.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 sm:mr-1.5" />
            )}
            <span className="hidden sm:inline">Sincronizar</span>
            {syncState.pendingCount > 0 ? ` (${syncState.pendingCount})` : ''}
          </Button>
        ) : syncState.cloudState === 'syncing' || syncState.cloudState === 'sync_pending' || syncState.mode === 'syncing' ? (
          <Button
            variant="outline"
            size="sm"
            onClick={handleRetrySync}
            disabled={retrying || syncState.cloudState === 'syncing'}
            className="hidden sm:flex h-8 px-2 text-xs text-muted-foreground"
            title={
              syncState.cloudState === 'sync_pending'
                ? `Aguardando sincronização na nuvem (${syncState.pendingCount} pendente(s))`
                : 'Sincronizando alterações na nuvem...'
            }
          >
            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin text-primary" />
            <span>
              {syncState.cloudState === 'sync_pending'
                ? `Pendente${syncState.pendingCount > 0 ? ` (${syncState.pendingCount})` : ''}`
                : 'Sincronizando...'}
            </span>
          </Button>
        ) : syncState.cloudState === 'saved_local' || syncState.mode === 'local' ? (
          <Button
            variant="ghost"
            size="sm"
            className="hidden md:flex h-8 text-xs text-muted-foreground"
            onClick={() => router.push('/settings')}
            title="Salvo localmente (Planilha Google não configurada). Clique para configurar."
          >
            <CloudOff className="mr-1.5 h-3.5 w-3.5" />
            Modo Local
          </Button>
        ) : (
          <div
            className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground px-2 py-1"
            title={syncState.lastSyncedAt ? `Sincronizado na nuvem: ${syncState.lastSyncedAt}` : 'Planilha conectada'}
          >
            <Cloud className="h-3.5 w-3.5 text-green-600" />
            <span>Nuvem</span>
          </div>
        )}

        {/* Contador regressivo discreto de inatividade (10 / 15 / 20 / 30 min / Indefinido) */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                'h-9 sm:h-8 px-2 text-xs font-mono',
                isWarning && 'bg-amber-500/15 text-amber-700 dark:text-amber-300 animate-pulse'
              )}
              title={
                isIndefinite
                  ? 'Bloqueio automático por inatividade desativado (tempo indefinido)'
                  : 'Tempo restante até bloqueio automático por inatividade'
              }
            >
              {isIndefinite ? (
                <InfinityIcon className="h-4 w-4 sm:h-3.5 sm:w-3.5 sm:mr-1.5 text-muted-foreground" />
              ) : isWarning ? (
                <AlertTriangle className="h-3.5 w-3.5 mr-1 sm:mr-1.5" />
              ) : (
                <Clock className="h-3.5 w-3.5 mr-1 sm:mr-1.5 text-muted-foreground" />
              )}
              <span className={cn(isIndefinite && 'hidden sm:inline')}>
                {isIndefinite ? 'Indefinido' : formatCountdown(remainingSeconds)}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="text-xs">
              Bloqueio por Inatividade
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {INACTIVITY_OPTIONS.map((opt) => (
              <DropdownMenuItem
                key={opt}
                onClick={() => setInactivityMinutes(opt)}
                className="cursor-pointer flex justify-between text-xs"
              >
                <span>{opt === 0 ? 'Tempo indefinido' : `${opt} minutos`}</span>
                {inactivityMinutes === opt && <span className="font-bold text-primary">Ativo</span>}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={lockScreen} className="cursor-pointer text-xs">
              <Lock className="mr-2 h-3.5 w-3.5" />
              Bloquear Tela Agora
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Overlay de Bloqueio por Inatividade (preserva formulários e rascunhos abertos) */}
      {isLocked && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/95 backdrop-blur-md p-4">
          <Card className="w-full max-w-sm shadow-2xl border-primary/20">
            <CardHeader className="text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                <Lock className="h-6 w-6 text-primary" />
              </div>
              <CardTitle className="font-headline">Sessão Bloqueada</CardTitle>
              <CardDescription>
                Por segurança em computadores compartilhados, digite sua senha para continuar como{' '}
                <strong>{user.nome}</strong>. Seus rascunhos abertos foram preservados.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleUnlock} className="space-y-3">
                <Input
                  type="password"
                  placeholder="Digite sua senha para desbloquear"
                  value={unlockPwd}
                  onChange={(e) => setUnlockPwd(e.target.value)}
                  autoFocus
                  required
                />
                {unlockError && (
                  <p className="text-xs text-destructive font-medium">{unlockError}</p>
                )}
                <Button type="submit" className="w-full" disabled={unlocking}>
                  {unlocking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Desbloquear Sessão
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={handleSwitchUser}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Trocar Usuário
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Modal para trocar senha provisória */}
      <Dialog open={changePwdOpen} onOpenChange={setChangePwdOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="font-headline">Atualize sua Senha Provisória</DialogTitle>
            <DialogDescription>
              Você entrou usando uma senha provisória. Escolha uma nova senha pessoal agora.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleQuickPwdChange} className="space-y-3 py-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">Senha Atual (provisória)</label>
              <Input
                type="password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Nova Senha</label>
              <Input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                minLength={6}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setChangePwdOpen(false)}>
                Depois
              </Button>
              <Button type="submit" disabled={savingPwd}>
                {savingPwd && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Atualizar Senha
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
