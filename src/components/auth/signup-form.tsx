// /src/components/auth/signup-form.tsx
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, type SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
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

const formSchema = z
  .object({
    name: z.string().min(2, { message: 'O nome é obrigatório.' }),
    login: z.string().min(3, { message: 'Informe um e-mail ou usuário válido.' }),
    grupoOuSetor: z.string().optional(),
    cargoOuFuncao: z.string().optional(),
    password: z.string().min(6, { message: 'A senha deve ter pelo menos 6 caracteres.' }),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'As senhas não coincidem.',
    path: ['confirmPassword'],
  });

type FormValues = z.infer<typeof formSchema>;

export function SignupForm() {
  const router = useRouter();
  const { toast } = useToast();
  const { register } = useAuth();
  const [loading, setLoading] = useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: '',
      login: '',
      grupoOuSetor: '',
      cargoOuFuncao: '',
      password: '',
      confirmPassword: '',
    },
  });

  const onSubmit: SubmitHandler<FormValues> = async (data) => {
    setLoading(true);
    try {
      const res = await register({
        nome: data.name,
        login: data.login,
        senha: data.password,
        grupoOuSetor: data.grupoOuSetor || 'Geral',
        cargoOuFuncao: data.cargoOuFuncao || 'Analista',
      });

      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Falha no Cadastro',
          description: res.error || 'Não foi possível enviar sua solicitação.',
        });
        return;
      }

      toast({
        title: 'Solicitação enviada!',
        description:
          res.message ||
          'Seu cadastro foi enviado com status pendente. Aguarde a aprovação do Administrador.',
      });
      router.push('/login');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Nome Completo</FormLabel>
              <FormControl>
                <Input placeholder="Seu Nome" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="login"
          render={({ field }) => (
            <FormItem>
              <FormLabel>E-mail ou Usuário</FormLabel>
              <FormControl>
                <Input placeholder="seu@email.com ou usuario" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="grid grid-cols-2 gap-3">
          <FormField
            control={form.control}
            name="grupoOuSetor"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Grupo / Setor</FormLabel>
                <FormControl>
                  <Input placeholder="Financeiro" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="cargoOuFuncao"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Cargo / Função</FormLabel>
                <FormControl>
                  <Input placeholder="Analista" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Senha</FormLabel>
              <FormControl>
                <Input type="password" placeholder="••••••••" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="confirmPassword"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Confirmar Senha</FormLabel>
              <FormControl>
                <Input type="password" placeholder="••••••••" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <p className="text-xs text-muted-foreground">
          O autocadastro entra na planilha com aprovação pendente até liberação pelo Administrador.
        </p>
        <Button type="submit" className="w-full" disabled={loading}>
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Solicitar Cadastro
        </Button>
      </form>
    </Form>
  );
}
