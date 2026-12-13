// /src/components/admin/users-audit-panel.tsx
'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  approveUserAdminGas,
  listAuditLogsAdminGas,
  listUsersAdminGas,
  rejectUserAdminGas,
  resetUserPasswordAdminGas,
  saveUserAdminGas,
  type AuditLogRow,
  type ClaritasUser,
  type UserRole,
} from '@/services/gasApi';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export function UsersAuditPanel() {
  const { isAdmin } = useAuth();
  const { toast } = useToast();

  const [users, setUsers] = useState<ClaritasUser[]>([]);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logSearch, setLogSearch] = useState('');

  // Modal Criar/Editar Usuário
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [nome, setNome] = useState('');
  const [login, setLogin] = useState('');
  const [email, setEmail] = useState('');
  const [nivel, setNivel] = useState<UserRole>('PADRAO');
  const [grupo, setGrupo] = useState('');
  const [cargo, setCargo] = useState('');
  const [ativo, setAtivo] = useState<'SIM' | 'NAO'>('SIM');
  const [senhaProv, setSenhaProv] = useState('');
  const [savingUser, setSavingUser] = useState(false);

  // Modal Resetar Senha Provisória
  const [resetTarget, setResetTarget] = useState<ClaritasUser | null>(null);
  const [resetNewPwd, setResetNewPwd] = useState('');
  const [resetting, setResetting] = useState(false);

  const loadData = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    setLoadingLogs(true);
    try {
      const [uRes, lRes] = await Promise.all([
        listUsersAdminGas(),
        listAuditLogsAdminGas(250),
      ]);
      if (uRes.success) setUsers(uRes.users);
      if (lRes.success) setLogs(lRes.logs);
    } finally {
      setLoadingUsers(false);
      setLoadingLogs(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingUsers = useMemo(() => users.filter((u) => u.ativo !== 'SIM'), [users]);
  const resetQueue = useMemo(
    () => users.filter((u) => Boolean(u.preferencias?.resetRequested)),
    [users]
  );

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.usuario.toLowerCase().includes(q) ||
        l.acao.toLowerCase().includes(q) ||
        l.referencia.toLowerCase().includes(q) ||
        l.detalhes.toLowerCase().includes(q)
    );
  }, [logs, logSearch]);

  if (!isAdmin) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="h-5 w-5" />
            Acesso Restrito
          </CardTitle>
          <CardDescription>
            A gestão de usuários e a trilha de auditoria são exclusivas para perfis ADMIN.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const openCreateUser = () => {
    setEditingId(undefined);
    setNome('');
    setLogin('');
    setEmail('');
    setNivel('PADRAO');
    setGrupo('');
    setCargo('');
    setAtivo('SIM');
    setSenhaProv('123456');
    setEditorOpen(true);
  };

  const openEditUser = (u: ClaritasUser) => {
    setEditingId(u.id);
    setNome(u.nome);
    setLogin(u.login);
    setEmail(u.email || '');
    setNivel(u.nivel);
    setGrupo(u.grupoOuSetor || '');
    setCargo(u.cargoOuFuncao || '');
    setAtivo(u.ativo);
    setSenhaProv('');
    setEditorOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    try {
      const res = await saveUserAdminGas({
        id: editingId,
        nome,
        login,
        email,
        nivel,
        grupoOuSetor: grupo,
        cargoOuFuncao: cargo,
        ativo,
        senhaProvisoria: senhaProv.trim() || undefined,
      });
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Erro ao salvar usuário',
          description: res.error || 'Tente novamente.',
        });
        return;
      }
      toast({
        title: editingId ? 'Usuário atualizado' : 'Usuário criado',
        description: 'As alterações foram gravadas na aba Usuarios.',
      });
      setEditorOpen(false);
      await loadData();
    } finally {
      setSavingUser(false);
    }
  };

  const handleApprove = async (u: ClaritasUser, role: UserRole) => {
    const res = await approveUserAdminGas(u.id, role);
    if (res.success) {
      toast({ title: `${u.nome} aprovado como ${role}` });
      await loadData();
    } else {
      toast({ variant: 'destructive', title: 'Falha ao aprovar', description: res.error });
    }
  };

  const handleReject = async (u: ClaritasUser) => {
    const res = await rejectUserAdminGas(u.id);
    if (res.success) {
      toast({ title: `Cadastro de ${u.nome} removido` });
      await loadData();
    } else {
      toast({ variant: 'destructive', title: 'Falha ao remover', description: res.error });
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || resetNewPwd.trim().length < 6) return;
    setResetting(true);
    try {
      const res = await resetUserPasswordAdminGas(resetTarget.id, resetNewPwd.trim());
      if (!res.success) {
        toast({ variant: 'destructive', title: 'Erro ao redefinir senha', description: res.error });
        return;
      }
      toast({
        title: 'Senha provisória definida',
        description: `Informe a nova senha provisória para ${resetTarget.nome}. Ela será migrada para hash no próximo login.`,
      });
      setResetTarget(null);
      setResetNewPwd('');
      await loadData();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Fila de Aprovações Pendentes & Redefinições */}
      {(pendingUsers.length > 0 || resetQueue.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {pendingUsers.length > 0 && (
            <Card className="border-amber-500/40">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-amber-600" />
                  Cadastros Aguardando Aprovação ({pendingUsers.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {pendingUsers.map((u) => (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{u.nome}</p>
                      <p className="text-xs text-muted-foreground">
                        {u.login} · {u.grupoOuSetor || 'Geral'} / {u.cargoOuFuncao || 'Analista'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" onClick={() => handleApprove(u, 'PADRAO')}>
                        Aprovar
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleApprove(u, 'ADMIN')}
                      >
                        ADMIN
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => handleReject(u)}
                      >
                        <UserX className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {resetQueue.length > 0 && (
            <Card className="border-blue-500/40">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-blue-600" />
                  Pedidos de Redefinição de Senha ({resetQueue.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {resetQueue.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-2 rounded-md border p-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{u.nome}</p>
                      <p className="text-xs text-muted-foreground">
                        {u.login} · Solicitado em {String(u.preferencias?.resetRequestedAt || '—')}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setResetTarget(u);
                        setResetNewPwd('');
                      }}
                    >
                      Definir Senha Provisória
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <Tabs defaultValue="users" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="users">Usuários ({users.length})</TabsTrigger>
            <TabsTrigger value="logs">Auditoria / Logs ({logs.length})</TabsTrigger>
          </TabsList>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={loadData}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Atualizar
            </Button>
            <Button size="sm" onClick={openCreateUser}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Novo Usuário
            </Button>
          </div>
        </div>

        <TabsContent value="users">
          <Card>
            <CardHeader>
              <CardTitle className="font-headline flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-primary" />
                Gestão de Usuários
              </CardTitle>
              <CardDescription>
                Crie, edite, ative/desative contas e redefina senhas provisórias diretamente na aba Usuarios.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loadingUsers ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Nome</TableHead>
                        <TableHead>Login</TableHead>
                        <TableHead>Perfil</TableHead>
                        <TableHead>Grupo / Cargo</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {users.map((u) => (
                        <TableRow key={u.id}>
                          <TableCell className="font-medium">{u.nome}</TableCell>
                          <TableCell className="font-mono text-xs">{u.login}</TableCell>
                          <TableCell>
                            <Badge variant={u.nivel === 'ADMIN' ? 'default' : 'secondary'}>
                              {u.nivel}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {u.grupoOuSetor || '—'} / {u.cargoOuFuncao || '—'}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={u.ativo === 'SIM' ? 'outline' : 'destructive'}
                              className={
                                u.ativo === 'SIM' ? 'border-green-500 text-green-600' : undefined
                              }
                            >
                              {u.ativo === 'SIM' ? 'Ativo' : 'Pendente/Inativo'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right space-x-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEditUser(u)}
                            >
                              Editar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setResetTarget(u);
                                setResetNewPwd('');
                              }}
                              title="Redefinir senha provisória"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="logs">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="font-headline">Trilha de Auditoria (Aba Logs)</CardTitle>
                  <CardDescription>
                    Registros imutáveis de login, alterações administrativas, versões e uploads no Drive.
                  </CardDescription>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Filtrar por usuário ou ação..."
                    className="pl-8 h-9 text-xs"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {loadingLogs ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : filteredLogs.length === 0 ? (
                <p className="text-center text-sm text-muted-foreground py-8">
                  Nenhum registro de auditoria encontrado.
                </p>
              ) : (
                <div className="max-h-[420px] overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Data/Hora</TableHead>
                        <TableHead>Usuário</TableHead>
                        <TableHead>Ação</TableHead>
                        <TableHead>Referência</TableHead>
                        <TableHead>Detalhes</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredLogs.map((l, idx) => (
                        <TableRow key={`${l.dataHora}_${idx}`}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">
                            {l.dataHora}
                          </TableCell>
                          <TableCell className="text-xs font-medium">{l.usuario}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {l.acao}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs">{l.referencia}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {l.detalhes}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dialog: Criar / Editar Usuário */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="font-headline">
              {editingId ? 'Editar Usuário' : 'Criar Novo Usuário'}
            </DialogTitle>
            <DialogDescription>
              Defina perfil (ADMIN ou PADRAO), status de ativação e senha provisória opcional.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveUser} className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Nome</label>
                <Input value={nome} onChange={(e) => setNome(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Login / E-mail</label>
                <Input value={login} onChange={(e) => setLogin(e.target.value)} required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Perfil</label>
                <Select value={nivel} onValueChange={(v) => setNivel(v as UserRole)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PADRAO">PADRAO</SelectItem>
                    <SelectItem value="ADMIN">ADMIN</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Ativo</label>
                <Select value={ativo} onValueChange={(v) => setAtivo(v as 'SIM' | 'NAO')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="SIM">SIM (Ativo)</SelectItem>
                    <SelectItem value="NAO">NAO (Bloqueado/Pendente)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Grupo / Setor</label>
                <Input value={grupo} onChange={(e) => setGrupo(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Cargo / Função</label>
                <Input value={cargo} onChange={(e) => setCargo(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">
                {editingId ? 'Nova Senha Provisória (opcional)' : 'Senha Provisória Inicial'}
              </label>
              <Input
                type="text"
                value={senhaProv}
                onChange={(e) => setSenhaProv(e.target.value)}
                placeholder={editingId ? 'Deixe em branco para manter a atual' : 'Ex: 123456'}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditorOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={savingUser}>
                {savingUser && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: Redefinir Senha Provisória */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(o) => !o && setResetTarget(null)}>
        <DialogContent className="sm:max-w-[380px]">
          <DialogHeader>
            <DialogTitle className="font-headline">Redefinir Senha Provisória</DialogTitle>
            <DialogDescription>
              Defina uma senha provisória para <strong>{resetTarget?.nome}</strong> ({resetTarget?.login}). No próximo login ela será convertida em hash SHA-256 + salt automaticamente.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmReset} className="space-y-3 py-2">
            <Input
              type="text"
              placeholder="Nova senha provisória (mín. 6 caracteres)"
              value={resetNewPwd}
              onChange={(e) => setResetNewPwd(e.target.value)}
              minLength={6}
              required
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setResetTarget(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={resetting}>
                {resetting ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                )}
                Aplicar Senha
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
