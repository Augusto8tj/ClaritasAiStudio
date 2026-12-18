// /src/app/verify-email/page.tsx
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ShieldCheck, LogOut } from 'lucide-react';

export default function VerifyEmailPage() {
  const { user, logout } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (user) {
      router.replace('/');
    }
  }, [user, router]);

  const handleBackToLogin = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center p-4 sm:p-6 bg-background">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto bg-primary/10 p-3 rounded-full w-fit mb-4">
            <ShieldCheck className="h-8 w-8 text-primary" />
          </div>
          <CardTitle className="font-headline text-2xl">Aprovação de Acesso</CardTitle>
          <CardDescription>
            O Claritas utiliza aprovação direta pelo Administrador na Planilha Google.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          <p className="text-sm text-muted-foreground">
            Assim que o Administrador aprovar o seu cadastro, você poderá entrar normalmente com seu usuário e senha.
          </p>
          <Button variant="outline" onClick={handleBackToLogin}>
            <LogOut className="mr-2 h-4 w-4" />
            Voltar ao Login
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
