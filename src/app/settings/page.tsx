// /src/app/settings/page.tsx
'use client';

import { KeyRound, Database, Palette } from 'lucide-react';
import { EmailNotificationsCard } from '@/components/settings/email-notifications-card';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ThemeSelector } from '@/components/settings/theme-selector';
import { FontSelector } from '@/components/settings/font-selector';
import { Separator } from '@/components/ui/separator';
import { ApiKeysCard } from '@/components/settings/api-keys-card';
import { DerivApiProviderV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import { SheetsConfigPanel } from '@/components/admin/sheets-config-panel';
import { DriveArchiveCard } from '@/components/drive/drive-archive-card';
import { VersionHistoryCard } from '@/components/versioning/version-history-dialog';

export default function SettingsPage() {
  return (
    <DerivApiProviderV2>
      <div className="max-w-6xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
        <header className="space-y-1">
          <p className="text-xs text-muted-foreground">
            Sistema · Credenciais, Persistência e Preferências
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Configurações
          </h1>
          <p className="text-sm text-muted-foreground">
            Gerencie conexões de IA e Deriv, sincronização com Google Sheets/Drive e a aparência da estação.
          </p>
        </header>

        <Tabs defaultValue="integrations" className="space-y-5 sm:space-y-6">
          <TabsList data-tip="settings-tabs" className="flex w-full sm:w-auto sm:inline-grid sm:grid-cols-3 h-auto justify-start overflow-x-auto no-scrollbar">
            <TabsTrigger value="integrations" className="gap-1.5 sm:gap-2 py-2 flex-1 sm:flex-none">
              <KeyRound className="h-4 w-4 shrink-0" />
              <span>Integrações & IA</span>
            </TabsTrigger>
            <TabsTrigger value="storage" className="gap-1.5 sm:gap-2 py-2 flex-1 sm:flex-none">
              <Database className="h-4 w-4 shrink-0" />
              <span>Planilha & Backup</span>
            </TabsTrigger>
            <TabsTrigger value="appearance" className="gap-1.5 sm:gap-2 py-2 flex-1 sm:flex-none">
              <Palette className="h-4 w-4 shrink-0" />
              <span>Aparência</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="integrations" className="space-y-6">
            <ApiKeysCard />
            <EmailNotificationsCard />
          </TabsContent>

          <TabsContent value="storage" className="space-y-6">
            <SheetsConfigPanel />
            <DriveArchiveCard />
            <VersionHistoryCard />
          </TabsContent>

          <TabsContent value="appearance">
            <Card>
              <CardHeader>
                <CardTitle>Aparência da Estação</CardTitle>
                <CardDescription>
                  Escolha a paleta de cores e a família tipográfica padrão para todos os painéis.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <ThemeSelector />
                <Separator />
                <FontSelector />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </DerivApiProviderV2>
  );
}
