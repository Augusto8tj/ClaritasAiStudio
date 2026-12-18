// /src/app/login/page.tsx
import { LoginForm } from "../../components/auth/login-form";
import { Logo } from "@/components/icons";

export default function LoginPage() {
  return (
    <div className="min-h-[100dvh] grid lg:grid-cols-12 bg-background">
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between p-10 bg-slate-950 text-slate-100 border-r border-slate-800/80 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #94a3b8 1px, transparent 1px), linear-gradient(to bottom, #94a3b8 1px, transparent 1px)",
            backgroundSize: "36px 36px",
          }}
        />
        <div className="relative z-10 flex items-center gap-2.5">
          <Logo className="w-8 h-8 text-blue-400" />
          <span className="text-lg font-semibold tracking-tight font-headline text-white">
            Claritas
          </span>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <h2 className="text-3xl font-semibold tracking-tight font-headline leading-tight text-white">
            Gestão patrimonial e pesquisa quantitativa no mesmo espaço.
          </h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Acompanhe receitas, orçamento e metas sincronizados com sua Planilha Google, e valide estratégias estatísticas com rigor sobre dados históricos reais.
          </p>
          <div className="pt-4 border-t border-slate-800/90 space-y-3 text-xs text-slate-300">
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-blue-400">01.</span>
              <span>Finanças pessoais sincronizadas com auditoria e histórico na nuvem.</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-blue-400">02.</span>
              <span>Motores determinísticos de Holm, Walk-Forward e Monte Carlo de banca.</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-blue-400">03.</span>
              <span>Laboratórios Deriv e Crypto integrados com credenciais seguras no servidor.</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-500">
          Claritas · Estação Financeira e Quantitativa
        </div>
      </aside>

      <div className="lg:col-span-7 flex flex-col items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-2 text-center lg:text-left">
            <div className="flex lg:hidden items-center justify-center gap-2 mb-4">
              <Logo className="w-9 h-9 text-primary" />
              <span className="text-xl font-semibold tracking-tight font-headline text-foreground">
                Claritas
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight font-headline text-foreground">
              Acessar sua conta
            </h1>
            <p className="text-sm text-muted-foreground">
              Entre com suas credenciais para abrir o painel financeiro e os laboratórios.
            </p>
          </div>
          <LoginForm />
        </div>
      </div>
    </div>
  );
}
