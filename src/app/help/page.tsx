// /src/app/help/page.tsx
"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Input } from "@/components/ui/input";
import { OpenAjudaIaButton } from "@/components/help/OpenAjudaIaButton";
import {
  ArrowUpRight,
  BookOpen,
  Cpu,
  History,
  Mic,
  Search,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";

type HelpTab = "financas" | "trading" | "changelog";

interface HelpTopic {
  id: string;
  tab: "financas" | "trading";
  title: string;
  subtitle: string;
  keywords: string;
  href?: string;
  body: React.ReactNode;
}

const changelogContentString = `# Claritas Copilot - Histórico Oficial de Versões

Este registro consolida toda a evolução do Claritas Copilot até a versão **v6.0.0**.

---

### v6.0.0 - Ajuda IA Unificada com Voz Sem Mãos, Leitura de Tela, Deriv Digits Fases 1–4 e Redesign Finanças

**Ajuda IA Claritas Unificada & Conversa Sem Mãos:**
- **Centralização da Inteligência Assistiva:** O antigo Chat Claritas e o AI Copilot foram unificados na **Ajuda IA** flutuante (canto inferior direito), acessível em qualquer tela sem trocar de página.
- **Conversa Natural Sem Mãos (Pausa de 2s):** Modo contínuo de voz bidirecional que detecta automaticamente o fim da fala do usuário após 2 segundos de silêncio, envia a mensagem, responde em voz neural natural e reabre o microfone ao terminar.
- **Correção da Voz de Backup:** Eliminada a reprodução duplicada do fallback do navegador após a voz principal encerrar.
- **Compreensão Ao Vivo da Tela (\`visibleFields\`):** A Ajuda IA passa a ler em tempo real os campos visíveis da tela atual (inputs, selects, sliders, switches, métricas e cards com \`data-tip\`), filtrando estritamente campos sensíveis/senhas.
- **Catálogo Completo de Variáveis & Rotas:** Cobertura integral de 100% das rotas, módulos financeiros e laboratórios quantitativos, permitindo orientar calibrações e executar lançamentos reais por voz ou texto.

**Deriv Digits — Fases 1 a 4 (Motor Estatístico & Gestão de Risco):**
- **Fase 1 (Historiador Web Worker):** Varredura profunda de 50.000 ticks fora da thread principal com validade de 10 minutos a partir de \`report.endEpoch\` e botão **Recalibrar** com bypass de cache.
- **Fase 2 (G0 Dinâmico & Payout Real):** Cálculo automático do alvo de ganho em G0 utilizando o payout real consultado da corretora Deriv.
- **Fase 3 (Recuperação Demo Segura):** Modo de recuperação desligado por padrão, exclusivo para Conta Demo, com meta fixa em USD, exclusão de contratos *Matches* e prévia de exposição máxima antes de ativar.
- **Fase 4 (Trava Estrita em Conta Real & Telemetria):** Bloqueio rígido contra G1+ em conta real, Arena estatística, Pulso Adaptativo, Trailing Profit Lock, simulação Monte Carlo, limites de política no servidor e exportação CSV/Markdown.

**Redesign Completo de Principal & Finanças:**
- **Painel Executivo (\`/\`):** Novo cabeçalho executivo, faixa KPI de 4 células, atalhos financeiros limpos, grade analítica 12 colunas e vitrine compacta da Suíte Quant Oficial.
- **Análise, Orçamento, Metas e Portfólio:** Novas barras de KPIs ao vivo sincronizadas automaticamente com lançamentos por voz (\`FINANCIAL_DATA_UPDATED_EVENT\`), busca e filtros instantâneos no extrato, calculador real de juros compostos nas metas e visualização consolidada de exposição em USD no portfólio.
- **Estabilidade do Servidor:** Configuração de concorrência HTTP no Bun (\`BUN_CONFIG_MAX_HTTP_REQUESTS=8\`) garantindo inicialização rápida e previsível.

---

### v5.5.0 - Robustez Arquitetural e Documentação Definitiva

- **Portal de Arquitetura Centralizado:** Consolidação do guia de arquitetura das plataformas de trading e documentação dedicada em \`docs/\`.
- **Reconstrução do Deriv Digits:** Integração do gráfico de mercado avançado (\`MarketChart\`) e refatoração do hook \`use-deriv-api-digits.tsx\`.
- **Resiliência da API:** Tratamento padronizado de erros de rede e timeouts em todos os hooks WebSocket da Deriv.
- **Trailing Stop nos Multiplicadores:** Correção crítica do stop-loss móvel baseado em ATR dentro de \`use-multipliers-council.ts\`.

---

### v5.1.0 - Otimização e Foco Preditivo

- **Descontinuação do Master Autopilot:** Consolidação da lógica preditiva exclusivamente em \`/volatility-analysis\`, reduzindo consumo de recursos e simplificando a navegação.

---

### v5.0.0 - Laboratório Preditivo & Meritocracia Temporal

- **Análise de Volatilidade (\`/volatility-analysis\`):** Comitê de especialistas multi-horizonte usando Movimento Browniano Geométrico (GBM) com volatilidade EWMA e ponderação por assertividade Bayesiana.
- **Classificação de 5 Regimes de Mercado:** Validação automática de compatibilidade entre regime ativo e tipo de contrato.

---

### v4.5.0 - Centralização de Serviços e Trailing Stop

- Reorganização dos serviços de trading em \`src/features/trading/services\`, correção de erros de build e estabilização dos multiplicadores.

---

### v4.0.0 - Deriv Accumulators

- Lançamento da plataforma dedicada a contratos \`ACCU\` com controle de Taxa de Crescimento (1% a 5%), otimização de risco por Kelly e aprendizagem contínua.

---

### v3.5.0 - Fundação Cognitiva V1 & Auditoria Forense

- Persistência \`AssetProfileV1\` no Firestore, painel colaborativo Homem-Máquina (\`AssetIntelligenceCard\`) e caixa-preta completa das decisões da Arena Virtual.

---

### v3.1.0 - Deriv Trader V3.0 (IA Lab)

- Ambiente isolado com detecção de regime hierárquica em 3 níveis (Macro, Meso e Micro).

---

### v2.5.0 - Conselho Completo de 22 Especialistas

- Expansão do conselho técnico para 22 robôs-analistas com motor autônomo de mais de 25 indicadores em \`indicator-service.ts\` e Arena Virtual completa.

---

### v2.0.0 - Arquitetura Regime-Aware & Quarter Kelly

- Detecção HMM Lite de regime, consenso Bayesiano ponderado, dimensionamento dinâmico de stake com Quarter Kelly e veto de microestrutura nos últimos 10 ticks.

---

### v1.5.0 - Evolução Genética & Consenso de Capital

- Laboratório \`useStrategyEvolution\` substituindo estratégias fracas a cada 50 trades virtuais e gestão temporal ponderada por ATR/BBW.

---

### v1.0.0 - Autonomia, Firebase e Hall da Fama

- Persistência da Arena Virtual no Firestore, consenso relativo adaptativo e estratégias locais de baixa latência.

---

### v0.1.0 – v0.5.0 - Fundação, Finanças Pessoais e Arena Virtual

- Setup inicial em Next.js + TypeScript + Firebase Auth, módulos de Finanças Pessoais (Painel, Análise, Orçamento, Metas), integração WebSocket com a Deriv e criação da primeira Arena Virtual.
`;

const helpTopics: HelpTopic[] = [
  {
    id: "ajuda-ia-v6",
    tab: "financas",
    title: "Ajuda IA Claritas v6.0 (Voz Sem Mãos & Leitura de Tela)",
    subtitle: "Seu copiloto unificado presente em todas as telas do sistema.",
    keywords:
      "ajuda ia voz sem maos microfone copiloto lancar despesa receita meta orcamento tela campos",
    body: (
      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>
          Toda a inteligência assistiva do aplicativo está unificada no botão{" "}
          <strong className="text-foreground">Ajuda IA</strong> (canto inferior
          direito), acessível em qualquer página sem perder o contexto:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-foreground">Conversa Sem Mãos (2s):</strong>{" "}
            ative o microfone contínuo e fale naturalmente. Após 2 segundos de
            pausa, o Claritas envia sua fala, responde em voz natural e volta a
            escutar automaticamente.
          </li>
          <li>
            <strong className="text-foreground">Lançamentos Reais por Voz ou Texto:</strong>{" "}
            diga &ldquo;Gastei R$ 120 no mercado&rdquo;, &ldquo;Recebi R$ 3.500
            de salário&rdquo;, &ldquo;Cria uma meta de R$ 10.000 para
            reserva&rdquo; ou &ldquo;Define limite de R$ 800 para
            alimentação&rdquo;.
          </li>
          <li>
            <strong className="text-foreground">Leitura Ao Vivo da Tela:</strong>{" "}
            o assistente enxerga os parâmetros, sliders, switches e indicadores
            exibidos na tela atual (sem nunca ler senhas ou tokens) para orientar
            ajustes precisos.
          </li>
          <li>
            <strong className="text-foreground">Radar &amp; Pulso Deriv:</strong>{" "}
            acompanhe alertas de orçamento acima de 80%, progresso das metas e
            dados ao vivo da Deriv diretamente nas abas internas da Ajuda IA.
          </li>
        </ul>
      </div>
    ),
  },
  {
    id: "visao-geral",
    tab: "financas",
    title: "Visão Geral, Conta e Segurança dos Dados",
    subtitle: "Autenticação Firebase e separação entre Finanças e Corretora.",
    keywords: "login conta firebase perfil seguranca dados privacidade",
    body: (
      <div className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
        <p>
          O Claritas Copilot combina gestão financeira pessoal com uma suíte
          quantitativa completa. Seu acesso é protegido por{" "}
          <strong className="text-foreground">Firebase Authentication</strong>,
          mantendo transações, orçamentos e metas sincronizados com segurança.
        </p>
        <p>
          Você pode atualizar seu nome e avatar na página de{" "}
          <strong className="text-foreground">Perfil</strong>. Nos módulos de
          trading, a conexão com a corretora Deriv utiliza seu token de API
          configurado separadamente em{" "}
          <strong className="text-foreground">Configurações</strong>, permitindo
          alternar entre conta Demo e Real.
        </p>
      </div>
    ),
  },
  {
    id: "painel-executivo",
    tab: "financas",
    title: "Painel Executivo (Dashboard)",
    subtitle: "Sua central diária de patrimônio, fluxo mensal e atalhos.",
    keywords: "painel dashboard patrimonio liquido balanco mensal contas vencer",
    href: "/",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          O <strong className="text-foreground">Painel Executivo</strong> reúne
          os principais sinais financeiros do seu ciclo:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong className="text-foreground">Faixa de KPIs:</strong> Saldo
            atual, receitas, despesas e progresso da meta prioritária.
          </li>
          <li>
            <strong className="text-foreground">Patrimônio Líquido &amp; Balanço:</strong>{" "}
            evolução histórica e margem livre do mês atual.
          </li>
          <li>
            <strong className="text-foreground">Insight do Copiloto &amp; Contas a Vencer:</strong>{" "}
            recomendações práticas e lembretes dos próximos compromissos.
          </li>
        </ul>
      </div>
    ),
  },
  {
    id: "analise-despesas",
    tab: "financas",
    title: "Análise de Despesas & Extrato Filtrável",
    subtitle: "Gráfico por categoria, ranking de impacto e busca instantânea.",
    keywords: "analise despesas grafico pizza extrato tabela filtros receitas",
    href: "/analysis",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Veja o resumo de Receitas, Despesas, Saldo Líquido e Taxa de Poupança
          no topo da tela, seguido do gráfico de distribuição e ranking
          percentual por categoria.
        </p>
        <p>
          No <strong className="text-foreground">Extrato de Lançamentos</strong>,
          filtre por texto, tipo (Todas / Receitas / Despesas) ou categoria. Todo
          lançamento feito por voz na Ajuda IA atualiza a tela instantaneamente.
        </p>
      </div>
    ),
  },
  {
    id: "orcamento-mensal",
    tab: "financas",
    title: "Orçamento Mensal Interativo",
    subtitle: "Tetos por categoria com alertas automáticos de consumo.",
    keywords: "orcamento limites categorias alerta 80% editar teto",
    href: "/budget",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Acompanhe o teto consolidado, o total consumido e a folga disponível.
          Cada categoria exibe status claro:{" "}
          <strong className="text-foreground">Saudável</strong> (&lt;80%),{" "}
          <strong className="text-foreground">Atenção</strong> (80%–100%) e{" "}
          <strong className="text-foreground">Limite excedido</strong> (&gt;100%).
        </p>
        <p>
          Clique em <strong className="text-foreground">Ajustar</strong> em
          qualquer categoria ou peça por voz à Ajuda IA para alterar o limite na
          hora.
        </p>
      </div>
    ),
  },
  {
    id: "metas-financeiras",
    tab: "financas",
    title: "Metas Financeiras & Projeção de Juros Compostos",
    subtitle: "Crie reservas com capa gerada por IA e simule prazos reais.",
    keywords: "metas objetivos projecao juros compostos reserva capa ia",
    href: "/goals",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Acompanhe o valor acumulado, quanto falta para cada meta e o progresso
          global. Use <strong className="text-foreground">Projetar Prazo</strong>{" "}
          em qualquer meta para calcular exatamente em quantos meses você atinge
          o valor desejado com aportes mensais e rendimento anual composto.
        </p>
      </div>
    ),
  },
  {
    id: "portfolio-posicoes",
    tab: "financas",
    title: "Portfólio de Posições Locais",
    subtitle: "Snapshot consolidado dos contratos pendentes nos laboratórios.",
    keywords: "portfolio posicoes abertas exposicao usd contratos deriv",
    href: "/portfolio",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Consolida posições pendentes registradas localmente pelos laboratórios
          V1, V2.5 e Multiplicadores, mostrando exposição total em USD e filtro
          por origem. Para execução ao vivo, utilize os atalhos diretos para cada
          laboratório.
        </p>
      </div>
    ),
  },
  {
    id: "deriv-digits-v6",
    tab: "trading",
    title: "Deriv Digits (Fases 1–4): Motor Estatístico de Dígitos",
    subtitle: "Historiador 50k ticks, G0 real, Recuperação Demo segura e Trava Real.",
    keywords:
      "deriv digits historiador web worker 50000 g0 payout recuperacao demo trava real arena pulso adaptativo trailing profit lock monte carlo",
    href: "/deriv-trader-digits",
    body: (
      <div className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
        <p>
          Especializado em arbitragem estatística do último dígito em Índices
          Sintéticos, equipado com a arquitetura completa das{" "}
          <strong className="text-foreground">Fases 1 a 4</strong>:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-foreground">Historiador Web Worker (Fase 1):</strong>{" "}
            analisa 50.000 ticks sem travar a interface, com janela de validade
            de 10 minutos a partir de <code>report.endEpoch</code> e botão{" "}
            <strong className="text-foreground">Recalibrar</strong> com bypass de
            cache.
          </li>
          <li>
            <strong className="text-foreground">G0 Dinâmico (Fase 2):</strong>{" "}
            calcula o alvo em G0 usando o payout real obtido diretamente da
            corretora.
          </li>
          <li>
            <strong className="text-foreground">Recuperação Demo (Fase 3):</strong>{" "}
            desligada por padrão, restrita à Conta Demo, com meta fixa em USD,
            contratos <em>Matches</em> excluídos e prévia clara de exposição
            máxima.
          </li>
          <li>
            <strong className="text-foreground">Trava Estrita Real (Fase 4):</strong>{" "}
            em Conta Real o escalonamento G1+ é rigidamente bloqueado; inclui
            Arena, Pulso Adaptativo, Trailing Profit Lock, simulação Monte Carlo
            e exportação CSV/Markdown.
          </li>
        </ul>
      </div>
    ),
  },
  {
    id: "deriv-apex",
    tab: "trading",
    title: "Apex HFT & Conselho Quantitativo (V2.5 / V1 / V3)",
    subtitle: "Consenso multi-estratégia, regime de mercado e gestão científica.",
    keywords: "apex hft v2.5 v1 v3 conselho bayesiano kelly evolucao genetica regime",
    href: "/apex-hft-lab",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Opera com detecção de regime em tempo real (tendência, lateralidade,
          volatilidade), consenso ponderado de especialistas técnicos, gestão de
          stake pelo Critério de Kelly Fracionado e Arena Virtual persistente.
        </p>
      </div>
    ),
  },
  {
    id: "deriv-multipliers",
    tab: "trading",
    title: "Deriv Multipliers: Seguidor de Tendência com Trailing Stop",
    subtitle: "Entradas a favor da tendência com proteção móvel por ATR.",
    keywords: "multipliers multiplicadores trailing stop atr ema 100 rsi tendencia",
    href: "/deriv-trader-multipliers",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Identifica a direção principal com EMA longa, aguarda pullbacks
          confirmados por RSI e gerencia posições abertas com{" "}
          <strong className="text-foreground">Trailing Stop Dinâmico</strong>{" "}
          calibrado pela volatilidade (ATR) para proteger lucros.
        </p>
      </div>
    ),
  },
  {
    id: "deriv-accumulators",
    tab: "trading",
    title: "Deriv Accumulators & Análise de Volatilidade",
    subtitle: "Estabilidade de barreiras (1%–5%) e laboratório preditivo GBM.",
    keywords: "accumulators acumuladores growth rate volatilidade gbm browniano",
    href: "/deriv-trader-accumulators",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Os <strong className="text-foreground">Accumulators</strong> apostam na
          permanência do preço dentro de barreiras dinâmicas com taxas de
          crescimento entre 1% e 5%, enquanto a{" "}
          <strong className="text-foreground">Análise de Volatilidade</strong>{" "}
          utiliza comitês multi-horizonte com Movimento Browniano Geométrico
          (GBM) e meritocracia Bayesiana.
        </p>
      </div>
    ),
  },
  {
    id: "backtesting-config",
    tab: "trading",
    title: "Backtesting IA, Auditoria & Configurações",
    subtitle: "Simule estratégias em linguagem natural ou código MQL5.",
    keywords: "backtesting mql5 auditoria configuracoes token api gemini",
    href: "/backtesting",
    body: (
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>
          Na página de <strong className="text-foreground">Backtesting</strong>,
          descreva uma estratégia em português ou cole código MQL5 para simular
          resultados históricos antes de operar. Em{" "}
          <strong className="text-foreground">Configurações</strong>, gerencie
          seu token Deriv, tema visual e preferências de notificação.
        </p>
      </div>
    ),
  },
];

const renderInlineMarkdown = (text: string) => {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("`") && token.endsWith("`")) {
      return (
        <code
          key={idx}
          className="bg-muted text-foreground px-1.5 py-0.5 rounded text-xs font-mono"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{token}</Fragment>;
  });
};

function ChangelogView({ filterQuery }: { filterQuery: string }) {
  const sections = useMemo(() => {
    const rawBlocks = changelogContentString
      .split(/\n---\n/)
      .map((b) => b.trim())
      .filter(Boolean);
    // Drop top intro header block if it only has # title
    const versionBlocks = rawBlocks.filter((b) => b.includes("### "));
    const q = filterQuery.trim().toLowerCase();
    if (!q) return versionBlocks;
    return versionBlocks.filter((block) => block.toLowerCase().includes(q));
  }, [filterQuery]);

  if (sections.length === 0) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-10 text-center space-y-2">
        <History className="h-8 w-8 text-muted-foreground/60 mx-auto" />
        <p className="text-sm font-medium text-foreground">
          Nenhum registro encontrado no histórico para &ldquo;{filterQuery}&rdquo;
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {sections.map((block, blockIdx) => {
        const lines = block
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        const headingLine = lines.find((l) => l.startsWith("### ")) || "";
        const headingText = headingLine.replace(/^###\s+/, "");
        const bodyLines = lines.filter((l) => l !== headingLine);
        const isCurrent = headingText.startsWith("v6.0.0");

        return (
          <article
            key={blockIdx}
            className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/60">
              <h3 className="text-base sm:text-lg font-bold font-headline text-foreground">
                {renderInlineMarkdown(headingText)}
              </h3>
              {isCurrent && (
                <span className="text-xs font-semibold text-primary">
                  Versão Atual · v6.0.0
                </span>
              )}
            </div>
            <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
              {bodyLines.map((line, idx) => {
                if (line.startsWith("- ")) {
                  return (
                    <div key={idx} className="flex items-start gap-2.5 pl-1">
                      <span
                        className="mt-2 h-1.5 w-1.5 rounded-full bg-primary/70 shrink-0"
                        aria-hidden="true"
                      />
                      <p className="flex-1">
                        {renderInlineMarkdown(line.slice(2))}
                      </p>
                    </div>
                  );
                }
                return (
                  <p key={idx} className="pt-1 font-medium text-foreground">
                    {renderInlineMarkdown(line)}
                  </p>
                );
              })}
            </div>
          </article>
        );
      })}
    </div>
  );
}

export default function HelpPage() {
  const [activeTab, setActiveTab] = useState<HelpTab>("financas");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredTopics = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return helpTopics.filter((topic) => {
      if (!q && topic.tab !== activeTab) return false;
      if (q) {
        const haystack = `${topic.title} ${topic.subtitle} ${topic.keywords}`.toLowerCase();
        return haystack.includes(q);
      }
      return true;
    });
  }, [activeTab, searchQuery]);

  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="max-w-6xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Referência Oficial · Claritas Copilot v6.0.0
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
            Central de Ajuda
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Consulte guias de Finanças Pessoais, a documentação completa da Suíte Quant e o histórico oficial de versões — ou pergunte diretamente por voz.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <OpenAjudaIaButton
            size="sm"
            variant="default"
            icon="mic"
            className="h-9 whitespace-nowrap"
            options={{ tab: "chat", startVoice: true }}
          >
            Conversar por Voz
          </OpenAjudaIaButton>
          <OpenAjudaIaButton
            size="sm"
            variant="outline"
            icon="sparkles"
            className="h-9 whitespace-nowrap"
            options={{ tab: "copiloto" }}
          >
            Abrir Copiloto IA
          </OpenAjudaIaButton>
        </div>
      </header>

      <section className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar tema, variável ou versão (ex: voz, orçamento, G0, trailing stop, v6.0)..."
              aria-label="Buscar na Central de Ajuda"
              className="pl-9 pr-9 h-10 bg-background"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Limpar busca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Seções da Central de Ajuda"
            className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 shrink-0 overflow-x-auto"
          >
            {(
              [
                { id: "financas", label: "Finanças & Voz", Icon: Wallet },
                { id: "trading", label: "Suíte Quant", Icon: Cpu },
                { id: "changelog", label: "Changelog v6.0", Icon: History },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground pt-1 border-t border-border/50">
          <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
            <Mic className="h-3.5 w-3.5 text-primary" />
            Dica rápida:
          </span>
          <span>
            Em qualquer tela, clique em <strong className="text-foreground">Ajuda IA</strong> para perguntar sobre os campos visíveis ou ditar um lançamento financeiro.
          </span>
        </div>
      </section>

      {activeTab === "changelog" && !isSearching ? (
        <ChangelogView filterQuery="" />
      ) : activeTab === "changelog" && isSearching ? (
        <ChangelogView filterQuery={searchQuery} />
      ) : (
        <section className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/60">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              <h2 className="text-base sm:text-lg font-semibold font-headline text-foreground">
                {isSearching
                  ? `Resultados da busca (${filteredTopics.length})`
                  : activeTab === "financas"
                    ? "Guia de Finanças Pessoais & Ajuda IA"
                    : "Guia da Suíte Quant & Laboratórios Deriv"}
              </h2>
            </div>
            {isSearching && (
              <button
                type="button"
                onClick={() => setActiveTab("changelog")}
                className="text-xs font-medium text-primary hover:underline whitespace-nowrap"
              >
                Buscar no Changelog v6.0
              </button>
            )}
          </div>

          {filteredTopics.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <Sparkles className="h-8 w-8 text-muted-foreground/60 mx-auto" />
              <p className="text-sm font-medium text-foreground">
                Nenhum tópico encontrado para &ldquo;{searchQuery}&rdquo;
              </p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Você pode perguntar diretamente à Ajuda IA Claritas — ela conhece todas as telas, variáveis e mecânicas do sistema.
              </p>
              <OpenAjudaIaButton
                size="sm"
                variant="outline"
                icon="sparkles"
                options={{ tab: "chat", prefill: searchQuery }}
              >
                Perguntar à Ajuda IA
              </OpenAjudaIaButton>
            </div>
          ) : (
            <Accordion
              type="single"
              collapsible
              defaultValue={filteredTopics[0]?.id}
              className="w-full"
            >
              {filteredTopics.map((topic) => (
                <AccordionItem
                  key={topic.id}
                  value={topic.id}
                  className="border-border/60"
                >
                  <AccordionTrigger className="text-left hover:no-underline py-4">
                    <div className="space-y-0.5 pr-4">
                      <p className="text-sm sm:text-base font-semibold text-foreground">
                        {topic.title}
                      </p>
                      <p className="text-xs font-normal text-muted-foreground">
                        {topic.subtitle}
                      </p>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="pb-5 space-y-3">
                    {topic.body}
                    {topic.href && (
                      <div className="pt-1">
                        <Link
                          href={topic.href}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          Abrir tela correspondente
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    )}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </section>
      )}
    </div>
  );
}
