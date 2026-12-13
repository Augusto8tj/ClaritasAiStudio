// /src/components/versioning/version-history-dialog.tsx
'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  GitCompare,
  History,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Users,
} from 'lucide-react';
import {
  acquireEditLockGas,
  listVersionsGas,
  releaseEditLockGas,
  restoreVersionGas,
  saveVersionGas,
  type EditLockState,
  type VersionSnapshot,
} from '@/services/gasApi';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * Hook de presença de edição simultânea (CacheService TTL 180s, renovado a cada 45s)
 */
export function useEditPresence(entidade: string, registroId: string, enabled = true) {
  const { user } = useAuth();
  const [lockState, setLockState] = useState<EditLockState | null>(null);

  useEffect(() => {
    if (!enabled || !user || !entidade || !registroId) return;
    let active = true;

    const heartbeat = async () => {
      const res = await acquireEditLockGas(entidade, registroId);
      if (active) setLockState(res);
    };

    void heartbeat();
    const interval = setInterval(() => void heartbeat(), 45_000);

    return () => {
      active = false;
      clearInterval(interval);
      void releaseEditLockGas(entidade, registroId);
    };
  }, [entidade, registroId, enabled, user]);

  const lockedByOther =
    Boolean(lockState && !lockState.acquired && lockState.lockedById !== user?.id);

  return {
    lockState,
    lockedByOther,
    lockedByName: lockState?.lockedBy || '',
  };
}

export function EditPresenceBadge({
  entidade,
  registroId,
}: {
  entidade: string;
  registroId: string;
}) {
  const { lockedByOther, lockedByName } = useEditPresence(entidade, registroId, true);

  if (lockedByOther) {
    return (
      <Badge variant="destructive" className="text-xs flex items-center gap-1.5">
        <Lock className="h-3 w-3" />
        Em edição por {lockedByName}
      </Badge>
    );
  }

  return (
    <Badge variant="outline" className="text-xs flex items-center gap-1.5 text-green-600 border-green-500/40">
      <Users className="h-3 w-3" />
      Edição livre (trava renovada a cada 45s)
    </Badge>
  );
}

/**
 * Painel completo de Histórico de Versões (Historico_Versoes)
 * com comparação lado a lado, restauração em 1 clique e trava de presença.
 */
export function VersionHistoryCard() {
  const { toast } = useToast();

  const [entity, setEntity] = useState('Configuracao_Estrategia');
  const [recordId, setRecordId] = useState('documento_principal');
  const [summary, setSummary] = useState('');
  const [draftContent, setDraftContent] = useState(
    '{\n  "perfil": "Claritas Quant",\n  "riscoMaximoDiario": 0.03,\n  "observacoes": "Notas e parâmetros salvos com histórico de versões."\n}'
  );

  const [versions, setVersions] = useState<VersionSnapshot[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<VersionSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const { lockedByOther, lockedByName } = useEditPresence(entity, recordId, true);

  const loadVersions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listVersionsGas(entity, recordId);
      if (res.success) {
        setVersions(res.versions);
        if (res.versions.length > 0 && !selectedVersion) {
          setSelectedVersion(res.versions[0]);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [entity, recordId]);

  useEffect(() => {
    void loadVersions();
  }, [loadVersions]);

  const handleSaveSnapshot = async () => {
    setSaving(true);
    try {
      const res = await saveVersionGas(
        entity,
        recordId,
        summary.trim() || 'Snapshot manual',
        draftContent
      );
      if (!res.success) {
        toast({
          variant: 'destructive',
          title: 'Erro ao salvar versão',
          description: res.error || 'Tente novamente.',
        });
        return;
      }
      toast({
        title: 'Versão salva em Historico_Versoes',
        description: 'Particionamento automático ativo para textos longos (> 49.900 chars).',
      });
      setSummary('');
      await loadVersions();
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (ver: VersionSnapshot) => {
    setRestoring(true);
    try {
      const res = await restoreVersionGas(ver.id);
      if (!res.success || res.snapshot === undefined) {
        toast({
          variant: 'destructive',
          title: 'Erro ao restaurar versão',
          description: res.error || 'Tente novamente.',
        });
        return;
      }
      setDraftContent(res.snapshot);
      toast({
        title: 'Versão restaurada',
        description: `Conteúdo da versão de ${ver.dataHora} aplicado no editor.`,
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="font-headline flex items-center gap-2">
              <History className="h-5 w-5 text-primary" />
              Histórico de Versões &amp; Presença de Edição
            </CardTitle>
            <CardDescription>
              Salve snapshots em <code>Historico_Versoes</code> (com particionamento 49.900 chars), compare lado a lado e restaure em 1 clique.
            </CardDescription>
          </div>
          {lockedByOther ? (
            <Badge variant="destructive" className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" />
              Em edição por {lockedByName}
            </Badge>
          ) : (
            <Badge variant="outline" className="text-green-600 border-green-500/40">
              Presença ativa (TTL 180s)
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className="text-xs font-medium mb-1 block">Documento / Entidade</label>
            <Select value={entity} onValueChange={setEntity}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Configuracao_Estrategia">Configuracao_Estrategia</SelectItem>
                <SelectItem value="Perfis_Ativos">Perfis_Ativos</SelectItem>
                <SelectItem value="Orcamento">Orcamento</SelectItem>
                <SelectItem value="Notas_Analise">Notas_Analise</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium mb-1 block">ID do Registro</label>
            <Input value={recordId} onChange={(e) => setRecordId(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-medium mb-1 block">Resumo da Alteração</label>
            <div className="flex gap-2">
              <Input
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Ex: Ajuste de limiar v2"
              />
              <Button onClick={handleSaveSnapshot} disabled={saving || lockedByOther}>
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
        </div>

        {/* Comparação Lado a Lado */}
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Editor Atual</span>
              <span className="text-[11px] text-muted-foreground font-mono">
                {draftContent.length} chars
              </span>
            </div>
            <Textarea
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              rows={10}
              className="font-mono text-xs"
              disabled={lockedByOther}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <GitCompare className="h-3.5 w-3.5 text-primary" />
                {selectedVersion
                  ? `Snapshot: ${selectedVersion.dataHora} (${selectedVersion.usuario})`
                  : 'Selecione uma versão abaixo para comparar'}
              </span>
              {selectedVersion && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 text-xs"
                  onClick={() => handleRestore(selectedVersion)}
                  disabled={restoring || lockedByOther}
                >
                  {restoring ? (
                    <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
                  ) : (
                    <RotateCcw className="mr-1.5 h-3 w-3" />
                  )}
                  Restaurar em 1 clique
                </Button>
              )}
            </div>
            <pre className="h-[222px] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
              {selectedVersion?.snapshot || 'Nenhuma versão selecionada.'}
            </pre>
          </div>
        </div>

        {/* Lista de Versões */}
        <div className="space-y-2 pt-2 border-t">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">
              Versões Salvas ({versions.length})
            </span>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          </div>
          {versions.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">
              Nenhuma versão salva para este registro ainda. Clique no botão Salvar acima para criar o primeiro snapshot.
            </p>
          ) : (
            <div className="max-h-48 overflow-auto space-y-1.5">
              {versions.map((v) => (
                <div
                  key={v.id}
                  onClick={() => setSelectedVersion(v)}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-md border p-2.5 text-xs cursor-pointer transition-colors ${
                    selectedVersion?.id === v.id
                      ? 'border-primary bg-primary/5'
                      : 'hover:bg-muted/50'
                  }`}
                >
                  <div>
                    <p className="font-medium">{v.resumo}</p>
                    <p className="text-muted-foreground">
                      {v.dataHora} · {v.usuario}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRestore(v);
                    }}
                    disabled={restoring || lockedByOther}
                  >
                    <RotateCcw className="mr-1 h-3 w-3" />
                    Restaurar
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
