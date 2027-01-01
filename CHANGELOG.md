# Claritas Copilot — Registro de Alterações (Changelog)

Histórico oficial de evolução do **Claritas Copilot**, consolidando a jornada de finanças pessoais, inteligência assistiva por voz e pesquisa/execução quantitativa até a versão **v6.1.0**.

---

## v6.1.0 — Quant Strike Suite Unificada (Pesquisa + Forex Lab + HF Auto-Execução & Scalp) (2027-01-01)

- **Fusão de 3 Páginas em Uma Suíte Unificada (`/quant-strike-suite`):** Unificação de **Backtesting Estatístico**, **Forex Lab** e **HF Strike Zone** sob uma única conexão WebSocket Deriv (`DerivApiProviderV2`), mantendo compatibilidade retroativa direta nas rotas `/backtesting`, `/forex-lab` e `/hf-strike-zone`.
- **Correção da Execução Real/Demo do HF Strike Zone:** O antigo manipulador vazio `handleExecuteStrike` foi substituído por um motor completo de decisão (`quant-strike-orchestrator.ts`) que consulta capacidades reais (`contracts_for`) e cotações ao vivo (`proposal`), valida EV mínimo e envia ordens reais via `executeTrade` em contas **Demo** e **Real**.
- **Seleção Automática de Contratos e Duração (5–10 ticks ou 15s–15m):** Escolhe automaticamente entre `CALL`/`PUT`, `MULTUP`/`MULTDOWN` e `RESETCALL`/`RESETPUT` conforme regime de microestrutura (Kaufman ER, VR(4), RSI, Impulso Z), compatibilidade do ativo e regras promovidas da pesquisa.
- **Saída Antecipada Inteligente (Auto-Scalp):** Corrigido `sellContract` para o padrão oficial da API Deriv (`{ sell, price: 0 }`) e enriquecido `getContractSnapshot` com `isValidToSell` e `bidPrice`; novo monitor em tempo real realiza lucro-alvo, trailing scalp, corte protetor e teto máximo de 15 minutos em Multipliers.
- **Promoção Pesquisa → Execução & Radar Multi-Ativos:** Botões **Promover ao Desk** no Backtesting e Forex Lab + Radar ao vivo de 11 ativos Deriv (Sintéticos, Forex, Ouro e Cripto) + trava obrigatória de confirmação em modal antes de armar Piloto Automático em Conta Real.

---

## v6.0.0 — Ajuda IA Unificada por Voz Sem Mãos, Deriv Digits Fases 1–4 & Redesign Principal & Finanças (2027-01-01)

### 1. Ajuda IA Claritas Unificada (Super-Copiloto por Voz e Texto)
- **Unificação Completa:** Consolidação do antigo *Chat Claritas*, *AI Copilot* e *Ajuda IA* em um único assistente flutuante acessível em qualquer tela, eliminando abas redundantes na barra lateral (rotas `/copilot` e `/chat-insights` redirecionam automaticamente para a Ajuda IA) e mantendo a **Central de Ajuda** (`/help`) como manual de referência.
- **Conversa Natural Sem Mãos (Pausa de 2s):** Novo modo contínuo de conversa por voz com detecção dupla de fala/silêncio (VAD via `AnalyserNode` + `SpeechRecognition`), barra regressiva visual de **2 segundos** para envio automático, interrupção instantânea (*Falar agora*) e reabertura automática do microfone após o término da resposta falada.
- **Correção da Voz Neural PT-BR:** Corrigido o disparo indevido da voz de backup do navegador após o término normal da fala neural (desacoplamento seguro de `onended`/`onerror` antes da limpeza do elemento `<audio>`).
- **Lançamentos Reais por Voz ou Texto:** Execução direta e sanitizada de receitas, despesas (`add_transaction`), criação de metas (`add_goal`), ajuste de limites do orçamento (`update_budget_limit`) e navegação (`navigate`), com opção **Auto-salvar: ON/OFF**, atualização instantânea em tempo real dos painéis via `FINANCIAL_DATA_UPDATED_EVENT` e aba **Copiloto** com KPIs e Radar Estratégico reais.
- **Compreensão Inteligente de Todas as Telas e Campos:** Coletor ao vivo (`claritasLiveContext.ts`) atualizado para ler inputs, selects nativos e Radix (`combobox`), sliders (`slider`), switches (`switch`), alertas e métricas da tela exibida (com redação automática de dados sensíveis), combinado ao catálogo completo de 100% das rotas, suítes e laboratórios do sistema.

### 2. Deriv Digits — Suíte Estatística Completa (Fases 1 a 4)
- **Fase 1 (Historian Audit & Validade Real):** Auditoria estatística em Web Worker (33+ hipóteses + modelo Markov de 1ª ordem, correção de Holm-Bonferroni, OOS e teste controle/placebo) com validade de **10 minutos contados a partir do último tick auditado (`report.endEpoch`)**, exibição clara do motivo ao expirar/invalidar e botão **Recalibrar** baixando ticks novos sem cache.
- **Fase 2 (Recuperação Dinâmica na G0):** Meta do ciclo calculada com o payout real do contrato enviado na G0 (Differs, Matches, Over/Under, Par/Ímpar); recuperação desligada por padrão em Demo quando a G0 for dinâmica; quando ligada pelo usuário, utiliza meta fixa em USD, exclui **Matches** da recuperação e exibe a **exposição máxima** antes de iniciar. Trava absoluta de **Conta Real** mantida sem G1+.
- **Fases 3 e 4 (Arena, Segurança & Exportação):** Placar multi-horizonte da Arena em tempo real, Pulso Adaptativo, Trailing Profit Lock, simulador Monte Carlo da sessão, exportação de relatório de estudo em CSV/Markdown, trava de concorrência, reconciliação e políticas de segurança no servidor (`maxStakeUsd`, `dailyLossLimitUsd`, autenticação e SQLite nativo Node 22 via `process.getBuiltinModule('node:sqlite')`).

### 3. Redesign Completo de Principal & Finanças
- **Nova Linguagem Visual (Moderna, Responsiva e Amigável):** Redesenho integral de todas as telas de **Principal & Finanças** — **Painel Executivo** (`/`), **Análise de Despesas** (`/analysis`), **Orçamento Mensal** (`/budget`), **Metas Financeiras** (`/goals`), **Portfólio de Posições** (`/portfolio`) e **Central de Ajuda** (`/help`) — com hierarquia tipográfica limpa, números tabulares (`tabular-nums`), faixas de resumo consistentes, filtros e busca instantânea, estados vazios acionáveis por voz/texto e atualização ao vivo sem recarregar a página.

### 4. Infraestrutura & Estabilidade
- **Inicialização Rápida de Dependências:** Configuração de `BUN_CONFIG_MAX_HTTP_REQUESTS=8` e limpeza de `bunfig.toml` para eliminar travamentos por excesso de sockets simultâneos no cold-boot, reduzindo o tempo de instalação para ~1–2 segundos.

---

## v5.9.0 — Protocolo Supreme & Consolidação Quantitativa (Etapas 16 a 29)

- **Apex Omni-Desk v10 & Apex MT5 Omni-Desk:** Mesas multi-ativo e integração MT5 com diagnóstico em tempo real.
- **Segurança & Skew (Etapa 29):** **Ollama Host Guard** (anti-SSRF) e coletor de assimetria de payout para Forex.
- **FX Resilience (Etapas 27–28):** Filtro de **Rollover (17h NY)** e varredura multi-ativo de payout.
- **Bankroll Lab (Etapa 26):** Simulador Monte Carlo de risco de ruína comparando Stake Fixo, Kelly Fracionado e Martingale.
- **Multiplier Econ (Etapa 21):** Lucro líquido em bps descontando comissões medidas via sonda de proposal.
- **OOS, ZIP & Super Report (Etapas 17–24):** Grade de 1s (LOCF), biblioteca de 150+ regras com Holm-Bonferroni, permutação por blocos (Placebo), validação OOS e importação de arquivos massivos (Binance Vision/Kaggle) via ZIP.
- **Crypto Lab V4 & Lead-Lag:** Arbitragem temporal BTC → ETH, Alpha Decay Guard (4s), High Water Mark (HWM 50% ao atingir 80% da meta), interlock de calibração (14 dias) e cálculo de EV empírico.

---

## v5.5.0 — Robustez Arquitetural e Documentação Definitiva

- **Portal de Arquitetura Centralizado:** Reestruturação do `README.md` e documentação dedicada em `docs/` por plataforma.
- **Trailing Stop nos Multiplicadores:** Lógica de stop-loss móvel (ATR) movida para `use-multipliers-council.ts`.
- **Resiliência da API Deriv:** Refatoração dos hooks de conexão para tratamento controlado de timeouts e erros de rede.

---

## v5.1.0 — Foco na Análise de Volatilidade

- Consolidação da lógica do piloto preditivo exclusivamente na página `/volatility-analysis` e simplificação da navegação.

---

## v5.0.0 — Master Autopilot V5 (Regime-Aware)

- Classificação de mercado em 5 regimes, laboratório preditivo com comitê de especialistas temporais (GBM), meritocracia preditiva por assertividade e confirmação tripla.

---

## v4.5.0 — Multiplicadores e Reorganização Modular

- Refatoração modular dos serviços de trading em `src/features/trading/services`, integração do `MarketChart` e correções críticas de runtime/build.

---

## v4.0.0 — Deriv Accumulators

- Lançamento da plataforma isolada de contratos `ACCU` focada em estabilidade de volatilidade com controle de Growth Rate (1%–5%).

---

## v3.5.0 — Fundação Cognitiva V1 & Auditoria Forense

- Persistência estratégica `AssetProfileV1`, painel colaborativo `AssetIntelligenceCard` e auditoria forense da Arena Virtual.

---

## v3.1.0 — Deriv Trader 3.0 Lab (Regime Hierárquico)

- Detecção hierárquica de regime em três níveis (Macro, Meso e Micro) para consenso contextualizado.

---

## v2.5.0 — Mesa Operacional Completa (22 Especialistas)

- Motor soberano de 25+ indicadores (`indicator-service.ts`), ativação dos 22 robôs analistas e Arena Virtual completa.

---

## v2.0.0 — Cérebro Quantitativo Adaptativo

- HMM Lite (regime-aware), consenso Bayesiano ponderado por regime, gestão de capital com Quarter Kelly e veto de microestrutura.

---

## v1.5.0 — Evolução Genética e Consenso de Capital

- Laboratório de evolução genética (`useStrategyEvolution`) a cada 50 trades virtuais e ajuste dinâmico de duração/stake por volatilidade.

---

## v1.0.0 — Autonomia da Mesa & Memória Persistente

- Consenso relativo adaptativo, estratégias locais instantâneas e persistência da Arena Virtual e Hall da Fama.
