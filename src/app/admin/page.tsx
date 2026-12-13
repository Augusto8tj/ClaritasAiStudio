// /src/app/admin/page.tsx
'use client';

import { ShieldCheck, Database, FolderOpen, History } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UsersAuditPanel } from '@/components/admin/users-audit-panel';
import { SheetsConfigPanel } from '@/components/admin/sheets-config-panel';
import { DriveArchiveCard } from '@/components/drive/drive-archive-card';
import { VersionHistoryCard } from '@/components/versioning/version-history-dialog';

export default function AdminPage() {
  return (
    <div className="flex-1 space-y-6 p-4 sm:p-8 pt-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight font-headline flex items-center gap-2">
          <ShieldCheck className="h-7 w-7 text-primary" />
          Administração, Planilha &amp; Governança
        </h1>
        <p className="text-muted-foreground">
          Gerencie usuários, aprovações, trilha de auditoria, código <code>code.gs</code>, Google Drive e histórico de versões.
        </p>
      </div>

      <Tabs defaultValue="users" className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 lg:grid-cols-4">
          <TabsTrigger value="users" className="flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4" />
            Usuários &amp; Logs
          </TabsTrigger>
          <TabsTrigger value="sheets" className="flex items-center gap-1.5">
            <Database className="h-4 w-4" />
            Planilha &amp; code.gs
          </TabsTrigger>
          <TabsTrigger value="drive" className="flex items-center gap-1.5">
            <FolderOpen className="h-4 w-4" />
            Google Drive
          </TabsTrigger>
          <TabsTrigger value="versions" className="flex items-center gap-1.5">
            <History className="h-4 w-4" />
            Versões &amp; Presença
          </TabsTrigger>
        </TabsList>

        <TabsContent value="users">
          <UsersAuditPanel />
        </TabsContent>

        <TabsContent value="sheets">
          <SheetsConfigPanel />
        </TabsContent>

        <TabsContent value="drive">
          <DriveArchiveCard />
        </TabsContent>

        <TabsContent value="versions">
          <VersionHistoryCard />
        </TabsContent>
      </Tabs>
    </div>
  );
}
