// /src/app/profile/page.tsx
'use client';

import { useState, useRef } from 'react';
import { useForm, type SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { Loader2, Pencil } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form';
import { useToast } from '@/hooks/use-toast';

const formSchema = z.object({
  name: z.string().min(1, 'O nome não pode estar vazio.'),
  login: z.string().min(1),
});

type FormValues = z.infer<typeof formSchema>;

export default function ProfilePage() {
  const { user, updateProfile } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: user?.displayName || user?.nome || '',
      login: user?.login || user?.email || '',
    },
  });

  const onSubmit: SubmitHandler<FormValues> = async (data) => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await updateProfile(data.name);
      if (!res.success) {
        throw new Error(res.error || 'Falha ao salvar alterações.');
      }
      toast({
        title: 'Perfil Atualizado',
        description: 'Suas informações foram salvas na planilha.',
      });
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Erro ao Atualizar',
        description: error?.message || 'Não foi possível salvar suas informações.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast({
        variant: 'destructive',
        title: 'Arquivo Inválido',
        description: 'Por favor, selecione um arquivo de imagem.',
      });
      return;
    }
    setIsUploading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (dataUrl && user) {
          const res = await updateProfile(user.nome, { photoURL: dataUrl });
          if (!res.success) throw new Error(res.error || 'Erro ao atualizar foto.');
          toast({
            title: 'Foto Atualizada',
            description: 'Sua foto de perfil foi alterada com sucesso.',
          });
        }
      } catch (err: any) {
        toast({
          variant: 'destructive',
          title: 'Erro no Upload',
          description: err?.message || 'Não foi possível atualizar sua foto.',
        });
      } finally {
        setIsUploading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  if (!user) return null;

  return (
    <div className="flex-1 space-y-4 px-3.5 sm:px-8 py-4 sm:py-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline">Perfil</h1>
        <Badge variant={user.nivel === 'ADMIN' ? 'default' : 'secondary'}>
          Perfil: {user.nivel}
        </Badge>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="font-headline">Suas Informações</CardTitle>
          <CardDescription>
            Veja e atualize suas informações pessoais sincronizadas com a Planilha Google.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <Avatar className="h-20 w-20 sm:h-24 sm:w-24">
              {user.photoURL ? (
                <AvatarImage src={user.photoURL} alt={user.displayName || 'Usuário'} />
              ) : null}
              <AvatarFallback className="text-2xl">
                {(user.displayName || user.login || 'U').charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <Button
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="h-10 w-full sm:w-auto"
            >
              {isUploading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Pencil className="mr-2 h-4 w-4" />
              )}
              Alterar Foto
            </Button>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              className="hidden"
              accept="image/*"
            />
          </div>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <Label>Nome</Label>
                      <FormControl>
                        <Input {...field} />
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
                      <Label>Login / E-mail</Label>
                      <FormControl>
                        <Input {...field} disabled />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <Button type="submit" disabled={loading} className="h-10 w-full sm:w-auto">
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar Alterações
              </Button>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
