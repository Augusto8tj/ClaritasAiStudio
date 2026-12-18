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
    <div className="flex-1 space-y-5 sm:space-y-6 px-3.5 sm:px-8 py-4 sm:py-6">
      <div className="space-y-1">
        <h1 className="text-xl sm:text-3xl font-bold tracking-tight font-headline flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 sm:h-7 sm:w-7 text-primary shrink-0" />
          <span>Administração, Planilha &amp; Governança</span>
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          Gerencie usuários, aprovações, trilha de auditoria, código <code>code.gs</code>, Google Drive e histórico de versões.
        </p>
      </div>

      <Tabs defaultValue="users" className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 lg:grid-cols-4 h-auto gap-1">
          <TabsTrigger value="users" className="flex items-center gap-1.5 py-2">
            <ShieldCheck className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
            <span className="truncate">Usuários &amp; Logs</span>
          </TabsTrigger>
          <TabsTrigger value="sheets" className="flex items-center gap-1.5 py-2">
            <Database className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
            <span className="truncate">Planilha &amp; code.gs</span>
          </TabsTrigger>
          <TabsTrigger value="drive" className="flex items-center gap-1.5 py-2">
            <FolderOpen className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
            <span className="truncate">Google Drive</span>
          </TabsTrigger>
          <TabsTrigger value="versions" className="flex items-center gap-1.5 py-2">
            <History className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
            <span className="truncate">Versões</span>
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
