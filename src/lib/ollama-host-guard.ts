// src/lib/ollama-host-guard.ts
/**
 * @fileOverview ETAPA 29 — proteção contra SSRF nas chamadas servidor→Ollama (rotas /api/ollama/* e server actions).
 * Regras (fail-closed):
 *  - só http/https, sem usuário:senha na URL, sem query/hash;
 *  - se OLLAMA_ALLOWED_HOSTS (lista separada por vírgula, "host" ou "host:porta") estiver definida: SÓ esses hosts passam;
 *  - se estiver vazia: só o Ollama local padrão (localhost:11434, 127.0.0.1:11434, [::1]:11434);
 *  - metadados de nuvem (169.254.169.254, metadata.google.internal, ...) são SEMPRE bloqueados, mesmo na lista.
 * LIMITAÇÃO: a checagem é por nome/host textual. Um host permitido cujo DNS passe a apontar para a rede interna (DNS rebinding) não é
 * detectado aqui; por isso mantenha na lista apenas domínios que você controla.
 */
export interface GuardResult { ok: boolean; url?: string; host?: string; error?: string }

const LOCAL_DEFAULT = [
    'localhost:11434', 
    '127.0.0.1:11434', 
    '[::1]:11434',
];

const ALWAYS_BLOCKED = ['169.254.169.254', 'metadata.google.internal', 'metadata', '100.100.100.200', 'fd00:ec2::254', '[fd00:ec2::254]'];

export function parseAllowlist(env?: string | null): string[] {
    return (env ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
}

function getDefaultAllowedEnv(): string {
    const hosts = parseAllowlist(process.env.OLLAMA_ALLOWED_HOSTS);
    const envBase = (process.env.OLLAMA_BASE_URL || '').trim();
    if (envBase) {
        try {
            const parsed = new URL(envBase);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                const envHost = parsed.host.toLowerCase();
                if (envHost && !ALWAYS_BLOCKED.includes(parsed.hostname.toLowerCase()) && !hosts.includes(envHost)) {
                    hosts.push(envHost);
                }
            }
        } catch {
            // Ignora OLLAMA_BASE_URL malformada; será reportada na validação
        }
    }
    return hosts.join(',');
}

/**
 * Resolve a URL base do Ollama dando prioridade a OLLAMA_BASE_URL (Secrets)
 * quando o formulário do navegador está vazio ou ainda com o placeholder localhost:11434.
 */
export function resolveOllamaBaseUrl(clientBaseUrl?: string | null): string {
    const trimmedClient = typeof clientBaseUrl === 'string' ? clientBaseUrl.trim() : '';
    const envBase = (process.env.OLLAMA_BASE_URL || '').trim();
    if (!trimmedClient) return envBase;
    if (envBase && /^https?:\/\/(localhost|127\.0\.0\.1):11434\/?$/i.test(trimmedClient)) {
        return envBase;
    }
    return trimmedClient;
}

/**
 * Transforma erros genéricos de rede do Node fetch ("fetch failed") em mensagens acionáveis.
 */
export function formatOllamaFetchError(err: unknown, targetUrl: string): string {
    const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') {
        return `Tempo esgotado ao conectar em ${targetUrl}. Verifique se o túnel/gateway do Ollama está ativo.`;
    }
    const code = e?.cause?.code || '';
    if (code === 'ECONNREFUSED') {
        if (/localhost|127\.0\.0\.1/i.test(targetUrl)) {
            return `Conexão recusada em ${targetUrl}. Como o servidor roda na nuvem, informe sua URL HTTPS pública do túnel (ex.: ngrok) ou defina OLLAMA_BASE_URL em Secrets.`;
        }
        return `Conexão recusada pelo gateway Ollama (${targetUrl}). Verifique se o servidor Ollama e o túnel estão rodando.`;
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
        return `Endereço não encontrado (${targetUrl}). Verifique se a URL do túnel ngrok/gateway está correta e online.`;
    }
    if (code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'CERT_HAS_EXPIRED') {
        return `Erro de certificado SSL/TLS ao conectar em ${targetUrl} (${code}).`;
    }
    const detail = e?.cause?.message || e?.message || 'Erro de rede desconhecido.';
    if (detail === 'fetch failed') {
        return `Não foi possível alcançar o gateway Ollama em ${targetUrl}. Verifique se o túnel (ngrok) está online e se OLLAMA_BASE_URL / OLLAMA_ALLOWED_HOSTS estão configurados em Secrets.`;
    }
    return `Falha ao conectar em ${targetUrl}: ${detail}`;
}

export function validateOllamaBaseUrl(
    baseUrl: unknown,
    allowedEnv?: string | null
): GuardResult {
    const effectiveAllowed = allowedEnv === undefined ? getDefaultAllowedEnv() : allowedEnv;
    if (typeof baseUrl !== 'string' || baseUrl.length === 0 || baseUrl.length > 300) return { ok: false, error: 'URL do Ollama ausente ou longa demais. Informe a URL do Gateway ou defina OLLAMA_BASE_URL em Secrets.' };
    let u: URL;
    try { u = new URL(baseUrl.trim()); } catch (err) { console.error('[Ollama Host Guard] URL inválida:', err); return { ok: false, error: 'URL do Ollama inválida.' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Somente http/https são permitidos.' };
    if (u.username || u.password) return { ok: false, error: 'URL com usuário/senha não é permitida.' };
    if (u.search || u.hash) return { ok: false, error: 'URL base não pode ter query nem fragmento.' };
    const host = u.host.toLowerCase(), hostname = u.hostname.toLowerCase();
    if (ALWAYS_BLOCKED.includes(hostname) || ALWAYS_BLOCKED.includes(host)) return { ok: false, error: 'Host bloqueado (metadados de nuvem).' };
    const allow = parseAllowlist(effectiveAllowed);
    const ok = allow.length > 0 ? (allow.includes(host) || allow.includes(hostname)) : LOCAL_DEFAULT.includes(host);
    if (!ok) {
        return { ok: false, host, error: allow.length > 0
            ? `Host "${host}" não está em OLLAMA_ALLOWED_HOSTS.`
            : `Host "${host}" não autorizado. Defina OLLAMA_ALLOWED_HOSTS (ex.: "${host}") ou OLLAMA_BASE_URL no servidor; sem a variável só o Ollama local (localhost:11434) é aceito.` };
    }
    const path = u.pathname.replace(/\/+$/, '');
    return { ok: true, host, url: `${u.protocol}//${u.host}${path}` };
}
