// /src/components/drive/drive-archive-card.tsx
'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import {
  Archive,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  UploadCloud,
} from 'lucide-react';
import {
  archiveFileDriveGas,
  isValidGoogleDriveUrl,
  listDriveFilesGas,
  type DriveFileItem,
} from '@/services/gasApi';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const FOLDERS = ['Documentos', 'Relatorios', 'Backtests', 'Comprovantes', 'Auditoria'];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DriveArchiveCard() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [folder, setFolder] = useState('Documentos');
  const [compressZip, setCompressZip] = useState(false);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  const fetchFiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listDriveFilesGas(folder);
      setConfigured(res.configured);
      setFiles(res.files || []);
    } finally {
      setLoading(false);
    }
  }, [folder]);

  useEffect(() => {
    void fetchFiles();
  }, [fetchFiles]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Limite seguro de payload JSON no Apps Script (~12 MB)
    if (file.size > 12 * 1024 * 1024) {
      toast({
        variant: 'destructive',
        title: 'Arquivo muito grande',
        description: 'Envie arquivos de até 12 MB por upload.',
      });
      e.target.value = '';
      return;
    }

    setUploading(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Falha ao ler arquivo local.'));
        reader.readAsDataURL(file);
      });

      const res = await archiveFileDriveGas({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Data,
        entityFolder: folder,
        compressZip,
      });

      if (!res.success || !res.file) {
        toast({
          variant: 'destructive',
          title: 'Falha no arquivamento',
          description: res.error || 'Verifique se a pasta raiz do Drive foi configurada pelo Admin.',
        });
        return;
      }

      toast({
        title: 'Arquivo salvo no Google Drive',
        description: `${res.file.name} arquivado na pasta ${folder}.`,
      });
      await fetchFiles();
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Erro ao processar arquivo',
        description: err?.message || 'Tente novamente.',
      });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="font-headline flex items-center gap-2">
              <FolderOpen className="h-5 w-5 text-primary" />
              Arquivos &amp; PDFs no Google Drive
            </CardTitle>
            <CardDescription>
              Envie PDFs, relatórios e comprovantes organizados por pasta e usuário diretamente no seu Google Drive.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={fetchFiles} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar Lista
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4 rounded-lg border p-3 bg-muted/20">
          <div className="w-44">
            <Label className="text-xs mb-1 block">Subpasta</Label>
            <Select value={folder} onValueChange={setFolder}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FOLDERS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2 pt-4">
            <Switch id="zip-compress" checked={compressZip} onCheckedChange={setCompressZip} />
            <Label htmlFor="zip-compress" className="text-xs flex items-center gap-1 cursor-pointer">
              <Archive className="h-3.5 w-3.5 text-muted-foreground" />
              Compactar em ZIP (Utilities.zip)
            </Label>
          </div>

          <div className="ml-auto pt-4">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept=".pdf,.csv,.xlsx,.json,.txt,.png,.jpg,.jpeg,.zip"
              onChange={handleFileSelected}
            />
            <Button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <UploadCloud className="mr-2 h-4 w-4" />
              )}
              {uploading ? 'Enviando...' : 'Arquivar PDF / Arquivo'}
            </Button>
          </div>
        </div>

        {!configured && (
          <p className="text-xs text-amber-600">
            O Administrador ainda não definiu o ID da pasta raiz do Google Drive em Configuração da Planilha.
          </p>
        )}

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : files.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-6">
            Nenhum arquivo arquivado na pasta <strong>{folder}</strong> ainda.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Arquivo</TableHead>
                  <TableHead>Tamanho</TableHead>
                  <TableHead>Data</TableHead>
                  <TableHead className="text-right">Abrir no Drive</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {files.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="font-medium flex items-center gap-2">
                      <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="truncate max-w-[260px]">{f.name}</span>
                      {f.compressed && (
                        <Badge variant="secondary" className="text-[10px]">
                          ZIP
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatBytes(f.size)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{f.createdAt}</TableCell>
                    <TableCell className="text-right">
                      {isValidGoogleDriveUrl(f.url) ? (
                        <Button asChild variant="outline" size="sm">
                          <a href={f.url} target="_blank" rel="noopener noreferrer">
                            <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                            Visualizar
                          </a>
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">URL inválida</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
