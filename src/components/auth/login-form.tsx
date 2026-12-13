// /src/components/auth/login-form.tsx
'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, type SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2, KeyRound, UserPlus, Settings2, CheckCircle2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/features/auth/hooks/use-auth';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { getGasUrl, isGasConfigured, pingGas, setGasUrl } from '@/services/gasApi';

const loginSchema = z.object({
  login: z.string().min(2, { message: 'Informe seu e-mail ou usuário.' }),
  password: z.string().min(4, { message: 'Informe sua senha.' }),
});

type LoginValues = z.infer<typeof loginSchema>;

export function LoginForm() {
  const router = useRouter();
  const { toast } = useToast();
  const { login, register, requestPasswordReset } = useAuth();
  const [loading, setLoading] = useState(false);
  const [gasConfigured, setGasConfigured] = useState(false);

  // Modal: Primeiro acesso / Esqueci minha senha
  const [accessDialogOpen, setAccessDialogOpen] = useState(false);
  const [accessTab, setAccessTab] = useState<'register' | 'reset'>('register');
  const [regName, setRegName] = useState('');
  const [regLogin, setRegLogin] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regGroup, setRegGroup] = useState('');
  const [regRole, setRegRole] = useState('');
  const [resetLogin, setResetLogin] = useState('');
  const [submittingModal, setSubmittingModal] = useState(false);

  // Modal: Configurar URL da Planilha Google
  const [configOpen, setConfigOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [testingUrl, setTestingUrl] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setGasConfigured(isGasConfigured());
    setUrlInput(getGasUrl());
  }, []);

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      login: '',
      password: '',
    },
  });

  const onSubmit: SubmitHandler<LoginValues> = async (data) => {
    setLoading(true);
    try {
      const res = await login(data.login, data.password);
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Falha no Login',
          description: res.error || 'Usuário ou senha inválidos.',
        });
        return;
      }

      if (res.precisaTrocarSenha) {
        toast({
          title: 'Senha provisória validada',
          description:
            'Sua senha foi protegida automaticamente. Recomendamos alterá-la agora pelo menu superior.',
        });
      } else {
        toast({
          title: 'Bem-vindo ao Claritas',
          description: 'Sessão autenticada com sucesso.',
        });
      }
      router.replace('/');
    } finally {
      setLoading(false);
    }
  };

  const handleSelfRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName.trim() || !regLogin.trim() || regPassword.length < 6) {
      toast({
        variant: 'destructive',
        title: 'Campos obrigatórios',
        description: 'Preencha nome, e-mail/usuário e senha (mínimo 6 caracteres).',
      });
      return;
    }
    setSubmittingModal(true);
    try {
      const res = await register({
        nome: regName.trim(),
        login: regLogin.trim(),
        senha: regPassword,
        grupoOuSetor: regGroup.trim() || 'Geral',
        cargoOuFuncao: regRole.trim() || 'Analista',
      });
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Não foi possível solicitar acesso',
          description: res.error || 'Tente novamente.',
        });
        return;
      }
      toast({
        title: 'Solicitação enviada',
        description:
          res.message || 'Seu cadastro aguarda aprovação do Administrador na planilha.',
      });
      setRegName('');
      setRegLogin('');
      setRegPassword('');
      setRegGroup('');
      setRegRole('');
      setAccessDialogOpen(false);
    } finally {
      setSubmittingModal(false);
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetLogin.trim()) {
      toast({
        variant: 'destructive',
        title: 'Informe seu identificador',
        description: 'Digite seu e-mail ou usuário cadastrado.',
      });
      return;
    }
    setSubmittingModal(true);
    try {
      const res = await requestPasswordReset(resetLogin.trim());
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Erro ao solicitar redefinição',
          description: res.error || 'Tente novamente.',
        });
        return;
      }
      toast({
        title: 'Solicitação registrada',
        description:
          res.message || 'O pedido foi enviado à fila do Administrador.',
      });
      setResetLogin('');
      setAccessDialogOpen(false);
    } finally {
      setSubmittingModal(false);
    }
  };

  const handleTestAndSaveUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setGasUrl('');
      setGasConfigured(false);
      setTestResult({ ok: true, text: 'Modo Local / Demonstração ativado.' });
      return;
    }
    setTestingUrl(true);
    setTestResult(null);
    try {
      const ping = await pingGas(trimmed);
      if (ping.success) {
        setGasUrl(trimmed);
        setGasConfigured(true);
        setTestResult({
          ok: true,
          text: `Conexão confirmada (${String(ping.serverTime || 'OK')}).`,
        });
      } else {
        setTestResult({
          ok: false,
          text: ping.error || 'Não foi possível conectar ao Web App.',
        });
      }
    } finally {
      setTestingUrl(false);
    }
  };

  return (
    <div className="space-y-4">
      {!gasConfigured && (
        <Alert className="bg-muted/50 border-primary/20">
          <AlertCircle className="h-4 w-4 text-primary" />
          <AlertTitle className="text-xs font-semibold">Modo Local / Demonstração</AlertTitle>
          <AlertDescription className="text-xs">
            Planilha Google ainda não conectada. Entre com <strong>admin</strong> /{' '}
            <strong>123456</strong> para testar ou clique abaixo para configurar a URL do Apps Script.
          </AlertDescription>
        </Alert>
      )}

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <FormField
            control={form.control}
            name="login"
            render={({ field }) => (
              <FormItem>
                <FormLabel>E-mail ou Usuário</FormLabel>
                <FormControl>
                  <Input
                    placeholder="admin ou seu@email.com"
                    autoComplete="username"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Senha</FormLabel>
                <FormControl>
                  <Input
                    type="password"
                    placeholder="••••••••"
                    autoComplete="current-password"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" className="w-full" disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Entrar
          </Button>
        </form>
      </Form>

      <div className="flex flex-col gap-2 pt-2 border-t">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full text-xs"
          onClick={() => {
            setAccessTab('register');
            setAccessDialogOpen(true);
          }}
        >
          <KeyRound className="mr-2 h-3.5 w-3.5" />
          Primeiro acesso / Esqueci minha senha
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full text-xs"
          onClick={() => {
            setUrlInput(getGasUrl());
            setTestResult(null);
            setConfigOpen(true);
          }}
        >
          <Settings2 className="mr-2 h-3.5 w-3.5" />
          {gasConfigured ? 'Planilha Google Conectada (Alterar URL)' : 'Conectar Planilha Google (Apps Script)'}
        </Button>
      </div>

      {/* Dialog: Primeiro Acesso / Esqueci minha senha */}
      <Dialog open={accessDialogOpen} onOpenChange={setAccessDialogOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="font-headline">Acesso ao Claritas</DialogTitle>
            <DialogDescription>
              Solicite seu primeiro acesso ou peça a redefinição da senha ao Administrador.
            </DialogDescription>
          </DialogHeader>
          <Tabs value={accessTab} onValueChange={(v) => setAccessTab(v as 'register' | 'reset')}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="register">
                <UserPlus className="mr-1.5 h-3.5 w-3.5" />
                Primeiro Acesso
              </TabsTrigger>
              <TabsTrigger value="reset">
                <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                Esqueci a Senha
              </TabsTrigger>
            </TabsList>

            <TabsContent value="register" className="pt-3">
              <form onSubmit={handleSelfRegister} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Nome Completo</label>
                  <Input
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Seu nome"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">E-mail ou Usuário</label>
                  <Input
                    value={regLogin}
                    onChange={(e) => setRegLogin(e.target.value)}
                    placeholder="voce@empresa.com ou usuario"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Grupo / Setor</label>
                    <Input
                      value={regGroup}
                      onChange={(e) => setRegGroup(e.target.value)}
                      placeholder="Financeiro"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Cargo / Função</label>
                    <Input
                      value={regRole}
                      onChange={(e) => setRegRole(e.target.value)}
                      placeholder="Analista"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Senha desejada (mín. 6 caracteres)</label>
                  <Input
                    type="password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="••••••••"
                    minLength={6}
                    required
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Seu cadastro será gravado na planilha com status pendente até aprovação do Administrador.
                </p>
                <DialogFooter>
                  <Button type="submit" disabled={submittingModal} className="w-full">
                    {submittingModal && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Enviar Solicitação
                  </Button>
                </DialogFooter>
              </form>
            </TabsContent>

            <TabsContent value="reset" className="pt-3">
              <form onSubmit={handleResetRequest} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">E-mail ou Usuário</label>
                  <Input
                    value={resetLogin}
                    onChange={(e) => setResetLogin(e.target.value)}
                    placeholder="Informe seu login cadastrado"
                    required
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  O pedido aparecerá na fila do Administrador, que definirá uma nova senha provisória para você.
                </p>
                <DialogFooter>
                  <Button type="submit" disabled={submittingModal} className="w-full">
                    {submittingModal && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Solicitar Redefinição
                  </Button>
                </DialogFooter>
              </form>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* Dialog: Configurar URL do Web App */}
      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="font-headline">URL do Google Apps Script</DialogTitle>
            <DialogDescription>
              Cole a URL do Web App implantado no Apps Script da sua Planilha Google (termina em <code>/exec</code>).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Input
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
            />
            {testResult && (
              <Alert variant={testResult.ok ? 'default' : 'destructive'}>
                {testResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                ) : (
                  <AlertCircle className="h-4 w-4" />
                )}
                <AlertDescription className="text-xs">{testResult.text}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfigOpen(false)}>
              Fechar
            </Button>
            <Button onClick={handleTestAndSaveUrl} disabled={testingUrl}>
              {testingUrl && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Testar e Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
