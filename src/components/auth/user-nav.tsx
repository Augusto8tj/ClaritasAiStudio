// /src/components/auth/user-nav.tsx
'use client';

import { useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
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
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useRouter } from 'next/navigation';
import { useToast } from '@/hooks/use-toast';
import { KeyRound, Loader2, Lock, LogOut, Settings, ShieldCheck, User } from 'lucide-react';

export function UserNav() {
  const { user, isAdmin, logout, changePassword, lockScreen } = useAuth();
  const router = useRouter();
  const { toast } = useToast();

  const [pwdDialogOpen, setPwdDialogOpen] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  const handleLogout = async () => {
    await logout();
    toast({
      title: 'Sessão encerrada',
      description: 'Todos os dados locais da sessão foram limpos com segurança.',
    });
    router.replace('/login');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPwd.length < 6) {
      toast({
        variant: 'destructive',
        title: 'Senha muito curta',
        description: 'A nova senha deve ter pelo menos 6 caracteres.',
      });
      return;
    }
    if (newPwd !== confirmPwd) {
      toast({
        variant: 'destructive',
        title: 'Senhas diferentes',
        description: 'A confirmação da nova senha não coincide.',
      });
      return;
    }

    setSavingPwd(true);
    try {
      const res = await changePassword(currentPwd, newPwd);
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Não foi possível alterar a senha',
          description: res.error || 'Verifique sua senha atual.',
        });
        return;
      }
      toast({
        title: 'Senha alterada',
        description: 'Sua nova senha já está ativa.',
      });
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setPwdDialogOpen(false);
    } finally {
      setSavingPwd(false);
    }
  };

  if (!user) {
    return (
      <Button asChild size="sm">
        <Link href="/login">Entrar</Link>
      </Button>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="relative h-9 w-9 rounded-full">
            <Avatar className="h-9 w-9">
              {user.photoURL ? (
                <AvatarImage src={user.photoURL} alt={user.displayName || 'Usuário'} />
              ) : null}
              <AvatarFallback>
                {(user.displayName || user.login || 'U').charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-60" align="end" forceMount>
          <DropdownMenuLabel className="font-normal">
            <div className="flex flex-col space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium leading-none truncate">
                  {user.displayName || user.nome}
                </p>
                <Badge variant={isAdmin ? 'default' : 'secondary'} className="text-[10px] px-1.5 py-0">
                  {user.nivel}
                </Badge>
              </div>
              <p className="text-xs leading-none text-muted-foreground truncate">
                {user.login}
              </p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link href="/profile" className="cursor-pointer">
                <User className="mr-2 h-4 w-4" />
                Perfil
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setPwdDialogOpen(true)} className="cursor-pointer">
              <KeyRound className="mr-2 h-4 w-4" />
              Alterar Minha Senha
            </DropdownMenuItem>
            <DropdownMenuItem onClick={lockScreen} className="cursor-pointer">
              <Lock className="mr-2 h-4 w-4" />
              Bloquear Tela Agora
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/settings" className="cursor-pointer">
                <Settings className="mr-2 h-4 w-4" />
                Configurações & Planilha
              </Link>
            </DropdownMenuItem>
            {isAdmin && (
              <DropdownMenuItem asChild>
                <Link href="/admin" className="cursor-pointer">
                  <ShieldCheck className="mr-2 h-4 w-4 text-primary" />
                  Painel Administrativo
                </Link>
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleLogout} className="cursor-pointer text-destructive">
            <LogOut className="mr-2 h-4 w-4" />
            Sair (Limpar Sessão)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Modal: Alterar Minha Senha */}
      <Dialog open={pwdDialogOpen} onOpenChange={setPwdDialogOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="font-headline">Alterar Minha Senha</DialogTitle>
            <DialogDescription>
              Atualize sua senha de acesso ao Claritas. A nova senha será protegida com hash SHA-256 + salt.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleChangePassword} className="space-y-3 py-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">Senha Atual</label>
              <Input
                type="password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Nova Senha (mín. 6 caracteres)</label>
              <Input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                minLength={6}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Confirmar Nova Senha</label>
              <Input
                type="password"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                minLength={6}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPwdDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={savingPwd}>
                {savingPwd && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar Nova Senha
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
