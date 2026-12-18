import { NextResponse } from 'next/server';
import { checkDerivConnection, getDerivServerEnvStatus } from '@/app/actions';

export const dynamic = 'force-dynamic';

/**
 * Endpoint seguro de diagnóstico de metadados da integração Deriv no servidor.
 * Nunca expõe nem registra nenhum valor de token/secret.
 */
export async function GET() {
  try {
    const env = await getDerivServerEnvStatus();
    const [demo, real] = await Promise.all([
      checkDerivConnection('', '', 'demo'),
      checkDerivConnection('', '', 'real'),
    ]);

    return NextResponse.json({
      env,
      demo: {
        ok: demo.success,
        accountId: demo.resolvedAccountId || null,
        authMode: demo.authMode || null,
        assetCount: demo.assetCount ?? 0,
        error: demo.error || null,
      },
      real: {
        ok: real.success,
        accountId: real.resolvedAccountId || null,
        authMode: real.authMode || null,
        assetCount: real.assetCount ?? 0,
        error: real.error || null,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Erro ao diagnosticar conexão Deriv.' },
      { status: 500 }
    );
  }
}
