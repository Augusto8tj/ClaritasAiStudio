// /src/lib/claritasHelpCatalog.ts
// Catálogo completo e auditado de TODAS as telas, botões, parâmetros, playbooks de calibração,
// Balões Explicativos (data-tip) e Roteiros Passo a Passo do Claritas.

import type { ScriptedTourDefinition } from './ajudaIaTypes';

export type HelpStage =
  | 'Gestão Patrimonial'
  | 'Pesquisa Estatística'
  | 'Validação & Backtest'
  | 'Execução Deriv & Quant'
  | 'Laboratórios Legados'
  | 'Governança & Infraestrutura';

export type SuggestionTheme = 'uso' | 'metricas' | 'estrategias' | 'risco';

export interface HelpTipAnchor {
  alvoId: string;
  label: string;
  description: string;
  /** Dica direta de calibração exibida no Balão Explicativo da tela. */
  howToCalibrate?: string;
}

export interface HelpControlGuide {
  name: string;
  alvoId?: string;
  whatItDoes: string;
  howToCalibrate: string;
}

export interface HelpQuickSuggestion {
  theme: SuggestionTheme;
  label: string;
  prompt: string;
}

export interface ClaritasScreenCatalogItem {
  route: string;
  section: string;
  title: string;
  stage: HelpStage;
  purpose: string;
  inputs: string[];
  outputs: string[];
  strategies: string[];
  nextRecommendedRoutes: string[];
  /** Guia granular dos botões e funções principais da página para a IA e Balões Explicativos. */
  controls?: HelpControlGuide[];
  /** Receita resumida de calibração ideal da página. */
  calibrationPlaybook?: string;
  /** Roteiros passo a passo interativos prontos para esta página. */
  scriptedTours?: ScriptedTourDefinition[];
  tips: HelpTipAnchor[];
  quickSuggestions: HelpQuickSuggestion[];
}

export const GLOBAL_LAYOUT_TIPS: HelpTipAnchor[] = [
  {
    alvoId: 'sidebar-nav',
    label: 'Menu Lateral de Módulos',
    description: 'Alterna entre Finanças Pessoais, Suíte Quant Oficial (Apex HFT, Forex Lab, Crypto V4, Quant V3, Backtesting), Laboratórios Deriv e Governança.',
    howToCalibrate: 'Siga o funil seguro: Pesquise no Forex Lab ou Backtesting → Valide OOS → Opere em Shadow/Demo no Apex HFT ou Laboratórios Deriv.',
  },
  {
    alvoId: 'header-theme-toggle',
    label: 'Alternar Tema Claro / Escuro',
    description: 'Troca imediatamente a paleta visual do Claritas entre modo claro de alto contraste e modo escuro para sessões longas.',
    howToCalibrate: 'Use modo escuro em sessões noturnas de monitoramento ao vivo para reduzir fadiga ocular.',
  },
  {
    alvoId: 'header-security-bar',
    label: 'Sincronização Nuvem e Bloqueio',
    description: 'Mostra o status de sincronização com sua planilha Google e o bloqueio automático por inatividade.',
    howToCalibrate: 'Mantenha o bloqueio por inatividade ativo (15 min) em dispositivos compartilhados.',
  },
  {
    alvoId: 'header-pwa-install',
    label: 'Instalar Claritas (PWA)',
    description: 'Instala o aplicativo na área de trabalho ou celular com abertura em janela dedicada.',
    howToCalibrate: 'Instale para abrir o terminal quant sem distrações de abas do navegador.',
  },
];

export const CLARITAS_HELP_CATALOG: ClaritasScreenCatalogItem[] = [
  {
    route: '/quant-strike-suite',
    section: 'Suíte Quant',
    title: 'Quant Strike Suite (Cockpit Unificado, Auto-Arena, 12 Especialistas & Martingale)',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Cockpit quantitativo unificado para Deriv (Demo e Real) que integra gráfico ao vivo, Central de Comando única (Manual, Piloto Automático e Auto-Arena Unificada com 5 motores + Conselho dos 12 Especialistas), Ajustes Rápidos em 4 abas (Risco, Martingale Adaptativo, Arena e Scalp), Posições Abertas com Auto-Scalp mark-to-market, Diário Forense com Relatório Markdown, Backtesting Estatístico, Forex Lab e Radar Multi-Ativos. Opera sob honestidade matemática explícita: exibe sempre o custo esperado real de cada ordem (`stake × (1 − 0,5 × (1 + payout))`, ex. -$0,055 por $1 a 89% de payout) e nunca apresenta score ou consenso como probabilidade de ganho.',
    inputs: [
      'Cabeçalho em 2 faixas: Ativo Deriv (`AssetSelectorV2`), Status de Conexões (`Corretora / IA Local / IA Cloud`), Alternador Demo/Real com desarme automático ao trocar, Saldo ao vivo e botão Ajuda IA',
      'Central de Comando — Seletor Único de Modo: Manual (disparo no clique), Piloto Automático (opera pelo sinal principal no ativo atual) ou Auto-Arena (consenso de 4 motores votantes + Conselho dos 12 Especialistas + comparação real de payout entre até 3 durações via `proposal`)',
      'Ajustes Rápidos → Risco: Janela de Duração (`auto`, `ticks_5_10`, `timed_15s_15m`), Tipo de Contrato (`auto` escolhe CALL/PUT de maior payout e nunca cai em RESET ~57%, `rise_fall`, `multiplier`, `reset`), Stake Base ($), Score Mínimo (50–95%), Stop Diário ($), Alvo Diário ($), Stop por Perdas Seguidas (`0=off` até 20, com botão Zerar série), Máx Ordens/Dia (1–500), Cooldown (5–300s), Piso de Payout Real (50–98%) e Priorizar Contratos Vendáveis no Scalp',
      'Ajustes Rápidos → Martingale (somente DEMO; bloqueado automaticamente em Conta REAL por regra de stake fixo): 4 arquiteturas — Soros-Gale 2 Tiros (recomendado), Calibrado pelo Payout Real, D\'Alembert Linear e Anti-Martingale/Soros; Degraus Máx (1–6), Teto de Stake ($), Alvo do Ciclo (Só Empatar vs +Lucro Base), Escudo Anti-Ruído (Score +pts/degrau e Respiro Cooldown ×), Limite pelo saldo restante do Stop Diário, Ação ao atingir teto (Resetar p/ base ou Pausar sessão) e Escada ao Vivo transparente',
      'Ajustes Rápidos → Arena: Consenso Mínimo (50–90%), Quórum Mínimo (1–4 grupos independentes), Ciclo (4–30s) e Auto-trocar ativo pelo Radar',
      'Ajustes Rápidos → Scalp: Auto-Scalp ON/OFF, Alvo Scalp (%), Arma Trailing (%), Recuo Trailing (%), Corte Protetor (%) e Teto de Tempo Multiplier (máx. 15 min / 900s)',
    ],
    outputs: [
      'Faixa Executiva com 4 KPIs (Resultado da Sessão no fuso America/Sao_Paulo, Próximo Contrato com payout e custo esperado, Modo & Posições Abertas, Regime & contagem dos 12 Especialistas)',
      'Gráfico ao vivo + Faixa de Posições Abertas & Auto-Scalp (bid_price real, lucro/pico, botão Sair Scalp; Auto-Scalp só vende quando bid real supera o valor esperado de deixar vencer)',
      '4 Abas Inferiores do Desk: (1) Auto-Arena & Motores (votos, placar real da sessão, Motor 5 Porteiro de Preço sem voto), (2) Diário & Relatórios (entradas/saídas, MFE/MAE, exportação Markdown), (3) 12 Especialistas & Sombra (Shadow Ledger vs Controle Aleatório, Roteador de Regime, Calibrador Autônomo 200t, Alertas Holm) e (4) Sinais HF & Lab Rápido',
      'Abas Superiores da Suíte: Desk Operacional, Backtesting (liquidação binária fiel onde empate perde), Forex Lab e Radar Multi-Ativos (com promoção em 1 clique ao Desk)',
    ],
    strategies: [
      '12 Especialistas + Controle Aleatório (Sombra): (1) Sequência de Ticks (5–10t), (2) Exaustão de Impulso Z(10), (3) Compressão de Volatilidade (candles fechados), (4) Rompimento Donchian, (5) Micro Pullback EMA 10/40 + ER(60), (6) Rejeição de Nível 30m, (7) Tendência Multi-Escala 1m+5m fechados, (8) Elástico Micro-Média EWMA-20, (9) Pulso Entropia & Hurst, (10) Aceleração de Cadência 8t, (11) Virada de Regime ATR 1m e (12) Varredura Dupla / Stop-Hunt 40t — competindo em consenso para sugerir direção e duração de micro-contrato',
      'Auto-Arena Unificada: exige quórum de grupos independentes + consenso ponderado, compara cotações reais (`proposal`) em até 3 durações e escolhe sempre o maior payout; Motor 5 atua estritamente como Porteiro de Preço (peso 0, sem voto)',
      'Preservação de Payout: no modo `auto`, contratos `RESETCALL/RESETPUT` (~57% payout, custo -$0,215/$1) são bloqueados; prioriza `CALL/PUT` (~88–95% payout, custo ~$0,055/$1) ou `MULTUP/MULTDOWN` em tendência impulsiva',
      'Motor Martingale Adaptativo (DEMO): evita o erro matemático do 2× ingênuo em payout < 100%; o modo Soros-Gale 2 Tiros divide a recuperação em duas vitórias compostas reduzindo o pico de risco, protegido pelo Escudo Anti-Ruído (+score e +cooldown na recuperação) e teto do Stop Diário',
      'Segurança Rigorosa em Conta REAL: exige armamento manual explícito a cada sessão, stake fixo (Martingale bloqueado), Stop Diário, Máx Ordens/Dia, Horário limite (`America/Sao_Paulo`), Piso mínimo de Payout e Guardrails do piloto',
    ],
    nextRecommendedRoutes: ['/apex-omni-desk-v10', '/apex-hft-lab', '/deriv-trader-digits'],
    calibrationPlaybook:
      'MELHORES AJUSTES POR PERFIL NA QUANT STRIKE SUITE:\n' +
      '• Perfil 1 — Laboratório DEMO Equilibrado (Recomendado p/ começar): Modo Auto-Arena · Ativo 1HZ100V ou 1HZ75V (payout ~95% em ticks ou ~88% em temporizados) · Janela `auto` · Contrato `auto` · Stake Base $1 · Score Mín 65% · Consenso 65% · Quórum 2 · Ciclo 6s · Cooldown 20s · Stop Diário $15 · Alvo Diário $20 · Stop Perdas Seguidas 4 · Auto-Scalp ON (Alvo +38%, Trail +22%/-10%).\n' +
      '• Perfil 2 — DEMO com Martingale Inteligente (Soros-Gale Defensivo): Base do Perfil 1 + aba Martingale ON · Modo `Soros-Gale 2 Tiros` · Alvo `Só Empatar o Ciclo` · Degraus Máx 3 · Teto Stake $10 · Escudo Score +4 pts/degrau · Respiro Cooldown 1.5× · Limitar ao Stop Diário ON · Pós-Teto `Assumir perda e voltar à Base` · Sincronize Stop Perdas Seguidas = 4 (Degraus + 1) para o stop não cortar o último degrau.\n' +
      '• Perfil 3 — Micro-Contratos Rápidos (5–10 ticks): Janela `ticks_5_10` · Contrato `rise_fall` · Priorizar Scalp OFF · Consenso 68% · Quórum 2 · Cooldown 15s · Auto-Arena seleciona 5t, 7t ou 10t de maior payout entre os 12 Especialistas.\n' +
      '• Perfil 4 — Sessão Conservadora em Conta REAL: Sempre Stake Fixo ($1 a 1% da banca — Martingale fica bloqueado automaticamente) · Armar Sessão Real manualmente · Piso Payout Real ≥ 85% · Stop Diário ≤ 5% da banca · Stop Perdas Seguidas 3 · Máx Ordens/Dia 15–25 · Score Mín ≥ 70% · Consenso ≥ 70% · Quórum 3 · Cooldown ≥ 25s · Só opere Real após validar 200+ amostras no Shadow Ledger com desempenho acima do Controle Aleatório.',
    controls: [
      {
        name: 'Cabeçalho Responsivo (Ativo, Conexões, Demo/Real, Saldo)',
        alvoId: 'quant-suite-header',
        whatItDoes: 'Seleciona o ativo Deriv, mostra saúde da Corretora e IAs, alterna Demo/Real com pausa automática de segurança e exibe o saldo ao vivo.',
        howToCalibrate: 'Sempre valide novos ajustes em DEMO antes de alternar para REAL; em ativos sintéticos prefira 1HZ100V/1HZ75V (ticks 1s e maior liquidez).',
      },
      {
        name: 'Faixa Executiva (4 KPIs da Sessão)',
        alvoId: 'quant-suite-kpis',
        whatItDoes: 'Resume Resultado da Sessão (fuso America/Sao_Paulo), Próximo Contrato com payout e custo esperado honesto, Modo/Posições Abertas e Regime/Especialistas ativos.',
        howToCalibrate: 'Observe o Custo Esperado por ordem e o Regime (Tendência vs Reversão vs Ruído) antes de ligar a automação.',
      },
      {
        name: 'Gráfico ao Vivo & Posições Abertas (Auto-Scalp)',
        alvoId: 'quant-suite-chart',
        whatItDoes: 'Exibe o preço em tempo real com anotações de entrada/saída, telemetria (VR4, ATR, Z) e faixa compacta de contratos abertos com bid_price real e botão Sair Scalp.',
        howToCalibrate: 'Deixe o Auto-Scalp ligado para contratos temporizados (15s–15m) e Multipliers; ele só vende se o bid real superar o valor esperado de levar ao vencimento.',
      },
      {
        name: 'Central de Comando Única (Manual | Piloto | Auto-Arena)',
        alvoId: 'quant-suite-command-center',
        whatItDoes: 'Unifica os 3 modos em um único seletor com explicação direta, prévia da próxima ordem (incluindo degrau Martingale quando ativo) e um único botão principal de ação.',
        howToCalibrate: 'Prefira Auto-Arena para combinar os motores + 12 Especialistas com comparação de payout; use Piloto para seguir apenas o detector principal ou Manual para controle total do clique.',
      },
      {
        name: 'Ajustes Rápidos — Risco & Stop por Perdas Seguidas',
        alvoId: 'quant-suite-quick-settings',
        whatItDoes: 'Configura Janela, Contrato, Stake Base, Score Mínimo, Stop/Alvo Diários, Stop por Perdas Seguidas (0=off, com botão Zerar série), Máx Ordens/Dia, Cooldown e Piso Payout Real.',
        howToCalibrate: 'Para stake fixo use Stop Perdas Seguidas = 3; com Martingale de N degraus em DEMO, use N + 1 (ou 0) para não interromper a recuperação antes do último degrau.',
      },
      {
        name: 'Ajustes Rápidos — Motor Martingale Adaptativo (DEMO)',
        alvoId: 'quant-suite-quick-settings',
        whatItDoes: 'Oferece Soros-Gale 2 Tiros, Calibrado pelo Payout, D\'Alembert Linear e Anti-Martingale/Soros, com Escudo Anti-Ruído (+score/+cooldown), limite pelo Stop Diário e Escada ao Vivo.',
        howToCalibrate: 'Comece com Soros-Gale 2 Tiros, alvo Só Empatar, 3 degraus máx, teto $10 e Escudo Score +4 pts. Para surfar sequências positivas sem aumentar stake na perda, use Anti-Martingale.',
      },
      {
        name: 'Workspace de 4 Abas (Arena, Diário, 12 Especialistas & Sinais HF)',
        alvoId: 'quant-suite-workspace-tabs',
        whatItDoes: 'Organiza os votos dos motores, Diário Forense com exportação Markdown, painel completo dos 12 Especialistas + Shadow Ledger + Alertas Holm, e monitor HF + Lab Rápido.',
        howToCalibrate: 'Exporte o Relatório Markdown ao final de cada bateria em DEMO e compare o desempenho real vs o Controle Aleatório na aba 12 Especialistas.',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-quant-strike-cockpit',
        title: 'Domine a Quant Strike Suite em 3 Minutos',
        subtitle: 'Conheça o cockpit unificado, os 3 modos de comando, o Stop por Perdas Seguidas e o Motor Martingale Adaptativo.',
        route: '/quant-strike-suite',
        estimatedMinutes: 3,
        level: 'Iniciante',
        steps: [
          {
            alvoId: 'quant-suite-header',
            rotaOuAba: '/quant-strike-suite',
            titulo: '1. Escolha o Ativo e Confirme Conta DEMO',
            descricao: 'Use o cabeçalho para escolher o ativo Deriv (ex.: Volatility 100 1s), conferir a conexão da Corretora e garantir que está em DEMO antes de testar.',
            dicaCalibracao: 'Trocar entre DEMO e REAL pausa automaticamente qualquer automação por segurança.',
            acaoEsperada: 'Confirme DEMO ativo e corretora conectada.',
          },
          {
            alvoId: 'quant-suite-kpis',
            rotaOuAba: '/quant-strike-suite',
            titulo: '2. Leia os 4 Indicadores Executivos',
            descricao: 'Acompanhe P&L da sessão (fuso Brasília), próximo contrato com custo esperado honesto, posições abertas e quantos dos 12 Especialistas estão disparando.',
            dicaCalibracao: 'Custo esperado em Rise/Fall a 89% é ~-$0,055 por $1; prefira ativos e durações com payout >= 88%.',
          },
          {
            alvoId: 'quant-suite-command-center',
            rotaOuAba: '/quant-strike-suite',
            titulo: '3. Escolha o Modo na Central de Comando',
            descricao: 'Alterne entre Manual, Piloto e Auto-Arena. Na Auto-Arena, os motores + 12 Especialistas votam em consenso e comparam até 3 durações pelo maior payout.',
            dicaCalibracao: 'Use "Testar Consenso Agora (sem disparar)" para validar os votos antes de ligar o automático.',
          },
          {
            alvoId: 'quant-suite-quick-settings',
            rotaOuAba: '/quant-strike-suite',
            titulo: '4. Calibre Risco, Perdas Seguidas e Martingale',
            descricao: 'Ajuste Stake Base, Stop Diário e Stop por Perdas Seguidas na aba Risco; se quiser testar progressão em DEMO, abra a aba Martingale e confira a Escada ao Vivo.',
            dicaCalibracao: 'Em DEMO, Soros-Gale 2 Tiros (3 degraus, Só Empatar, Escudo Score +4) reduz muito o pico de risco vs 2× comum.',
          },
          {
            alvoId: 'quant-suite-workspace-tabs',
            rotaOuAba: '/quant-strike-suite',
            titulo: '5. Audite os 12 Especialistas e o Diário Forense',
            descricao: 'Use as 4 abas inferiores para acompanhar o placar dos motores, comparar os 12 Especialistas contra o Controle Aleatório e exportar o Relatório Markdown.',
            dicaCalibracao: 'Exija pelo menos 100–200 amostras antes de tirar conclusões sobre qualquer estratégia.',
          },
        ],
      },
      {
        id: 'tour-quant-martingale-safe',
        title: 'Calibrar Martingale Adaptativo & Stop de Perdas Seguidas',
        subtitle: 'Configure Soros-Gale 2 Tiros, Escudo Anti-Ruído e sincronia com o Stop de Perdas Consecutivas em DEMO.',
        route: '/quant-strike-suite',
        estimatedMinutes: 2,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'quant-suite-quick-settings',
            rotaOuAba: '/quant-strike-suite',
            titulo: '1. Defina Stake Base e Stop Diário na aba Risco',
            descricao: 'Comece com Stake Base $1, Stop Diário $15 e Stop Perdas Seguidas = 4 (sempre Degraus Máx + 1 para não travar antes do último degrau).',
            dicaCalibracao: 'Se quiser pausar após 3 perdas seguidas em stake fixo, mantenha Martingale OFF e Stop Perdas Seguidas = 3.',
          },
          {
            alvoId: 'quant-suite-command-center',
            rotaOuAba: '/quant-strike-suite',
            titulo: '2. Ative Soros-Gale e Confira a Escada ao Vivo',
            descricao: 'Na aba Martingale, ative o motor, selecione Soros-Gale 2 Tiros, 3 degraus, teto $10 e Escudo Score +4 pts. Veja a exposição máxima na Escada antes de iniciar.',
            dicaCalibracao: 'Em Conta REAL, o Martingale é bloqueado automaticamente para proteger seu capital com stake fixo.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'quant-suite-header',
        label: 'Cabeçalho Operacional',
        description: 'Seleciona ativo Deriv, mostra saúde das conexões, alterna Demo/Real com trava de segurança e exibe saldo.',
        howToCalibrate: 'Use 1HZ100V ou 1HZ75V para testar alta cadência de ticks em DEMO.',
      },
      {
        alvoId: 'quant-suite-kpis',
        label: 'Indicadores da Sessão',
        description: 'Exibe P&L do dia (fuso Brasília), próximo contrato com custo esperado honesto, modo ativo e regime atual.',
        howToCalibrate: 'Monitore o custo esperado e evite operar se o payout cair abaixo de 82–85%.',
      },
      {
        alvoId: 'quant-suite-chart',
        label: 'Gráfico ao Vivo & Posições Abertas',
        description: 'Mostra preço em tempo real, microestrutura (VR4, ATR, Z) e contratos abertos com botão Sair Scalp.',
        howToCalibrate: 'Ative o Auto-Scalp (+38% alvo, +22%/-10% trailing) para contratos de 15s–15m e Multipliers.',
      },
      {
        alvoId: 'quant-suite-command-center',
        label: 'Central de Comando Unificada',
        description: 'Alterna entre Manual, Piloto e Auto-Arena com prévia transparente do contrato, stake efetivo e portão.',
        howToCalibrate: 'Use Auto-Arena com Consenso ≥ 65% e Quórum ≥ 2 para unir os motores e os 12 Especialistas.',
      },
      {
        alvoId: 'quant-suite-quick-settings',
        label: 'Ajustes Rápidos (Risco · Martingale · Arena · Scalp)',
        description: 'Controla todos os limites da sessão sem sair do gráfico, incluindo Stop por Perdas Seguidas e Motor Martingale Adaptativo.',
        howToCalibrate: 'Sincronize Stop Perdas Seguidas com os degraus do Martingale e respeite sempre o Stop Diário.',
      },
      {
        alvoId: 'quant-suite-workspace-tabs',
        label: 'Abas de Auditoria e Especialistas',
        description: 'Alterna entre Auto-Arena & Motores, Diário & Relatórios, 12 Especialistas & Sombra e Sinais HF.',
        howToCalibrate: 'Compare sempre os especialistas contra o Controle Aleatório na aba 12 Especialistas antes de promover parâmetros.',
      },
    ],
    quickSuggestions: [
      {
        theme: 'estrategias',
        label: 'Quais os melhores ajustes da Suite?',
        prompt: 'Quais são os melhores ajustes recomendados na Quant Strike Suite para DEMO (equilibrado e Soros-Gale) e para Conta REAL? Se eu quiser, você pode aplicar o preset ideal para mim agora.',
      },
      {
        theme: 'uso',
        label: 'Manual vs Piloto vs Auto-Arena',
        prompt: 'Explique a diferença prática entre Modo Manual, Piloto Automático e Auto-Arena (com os 12 Especialistas) na Quant Strike Suite e quando usar cada um.',
      },
      {
        theme: 'risco',
        label: 'Configurar Soros-Gale + Stop Perdas',
        prompt: 'Explique como funciona o Motor Martingale Adaptativo (Soros-Gale, Payout Exato, D\'Alembert e Anti-Martingale) e como sincronizar com o Stop por Perdas Seguidas sem risco excessivo.',
      },
      {
        theme: 'metricas',
        label: 'Aplicar preset DEMO equilibrado',
        prompt: 'Aplique na Quant Strike Suite o preset DEMO equilibrado recomendado: Auto-Arena, stake base $1, stop diário $15, alvo $20, stop de 4 perdas seguidas, score mínimo 65%, consenso 65%, quórum 2 e Soros-Gale defensivo com 3 degraus e teto $10.',
      },
    ],
  },
  {
    route: '/apex-omni-desk-v10',
    section: 'Suíte Quant',
    title: 'Apex Omni-Desk v10',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Suíte quantitativa nativa para Deriv.com Multipliers (MULTUP/MULTDOWN a partir de $1.00, sem MT5 ou Python) que une o motor de gestão por preço (ATR SL/TP + Break-Even 1R + Trailing ATR) ao Caçador Multi-Ativos Walk-Forward Out-of-Sample, Filtro de Kalman 1D, Expoente de Hurst (R/S), Entropia Bandt-Pompe/Shannon e Kelly Bayesiano Fracionário.',
    inputs: [
      'Modo de execução (Deriv Ao Vivo Paper Realista, Deriv API Demo ou Deriv API Real)',
      'Caçador Multi-Ativos OOS (Sintéticos 24/7, Forex, Ouro e Cripto)',
      'Presets de Banca ($10 a $500) e Stake Fixo ($1+) ou Kelly Bayesiano (0.25x f*)',
      'Parâmetros de Filtro (Kalman, Hurst, Entropia, Kaufman ER, Slippage Paper, HWM Lock)',
    ],
    outputs: [
      'Ranking OOS em tempo real com Score (0–100), Expectância E(R), Profit Factor, Hurst, Entropia e Veredicto (ELITE / APROVADO / OBSERVAR / BLOQUEADO)',
      'Gráfico M1 Deriv ao vivo com curva Kalman 1D, VWAP, Keltner, Breakout e linhas de SL/TP/Break-Even/Trailing',
      'Raio-X Quantitativo v10 com Velocidade Kalman, Hurst, Entropia, Tick Imbalance e Kelly Bayesiano',
      'Arena Shadow com 3 modelos competindo ao vivo e relatório Post-Mortem JSON',
    ],
    strategies: [
      'Tendência Persistente (ER > 0.56 e Hurst > 0.49): Rompimento alinhado à inclinação Kalman + Break-Even 1R + Trailing ATR',
      'Reversão à Média OU (ER < 0.34 e Hurst < 0.53): Toque nas bandas de Keltner/Inovação Z com alvo na VWAP',
      'Bloqueio Estatístico: Vetos automáticos por Entropia >= 96.5%, Exaustão/Spike (ATR-Z > 3.0) ou Spread/ATR elevado',
    ],
    nextRecommendedRoutes: ['/apex-mt5-omni-desk', '/apex-hft-lab', '/settings'],
    calibrationPlaybook:
      'Clique em "Caçar Melhor Ativo" para escanear os Sintéticos 24/7 no Walk-Forward OOS, opere apenas ativos ELITE ou APROVADO, escolha um preset compatível com sua banca ($10–$100), valide primeiro em "Deriv Ao Vivo (Paper Realista)" com slippage ligado e depois avance para "Deriv API Demo" antes da conta Real.',
    controls: [
      {
        name: 'Caçador Multi-Ativos OOS',
        alvoId: 'omni-v10-hunter-btn',
        whatItDoes: 'Baixa 180 velas M1 reais da Deriv por ativo e executa um Walk-Forward Out-of-Sample com fricção realista para ranquear os melhores ativos.',
        howToCalibrate: 'Ative "Auto-Rotação para Ativo #1" para trocar automaticamente para o ativo ELITE líder entre sessões.',
      },
      {
        name: 'Seletor de Modo (Paper Realista / Demo / Real)',
        alvoId: 'omni-v10-mode-selector',
        whatItDoes: 'Alterna entre simulação em preços reais da Deriv (com slippage e comissão) e execução real via API Multipliers usando seu token configurado em Configurações.',
        howToCalibrate: 'Valide em Paper Realista e Deriv API Demo até acumular amostra consistente antes de habilitar Deriv API Real.',
      },
      {
        name: 'Presets de Banca ($10 a $500)',
        alvoId: 'omni-v10-bankroll-presets',
        whatItDoes: 'Ajusta instantaneamente banca, stake mínimo ($1+), Stop Diário, Meta Diária e gatilho de High-Water Mark Lock.',
        howToCalibrate: 'Para bancas entre $10 e $50, use stakes de $1.00 a $2.00 com multiplicador Automático Seguro.',
      },
    ],
    tips: [
      {
        alvoId: 'omni-v10-hunter-btn',
        label: 'Caçador Multi-Ativos OOS',
        description: 'Escaneia múltiplos ativos da Deriv simultaneamente usando Hurst, Entropia, Kalman e Walk-Forward OOS.',
        howToCalibrate: 'Prefira ativos classificados como ELITE ou APROVADO com Expectância OOS positiva.',
      },
      {
        alvoId: 'omni-v10-xray-panel',
        label: 'Raio-X Quantitativo v10',
        description: 'Exibe em tempo real Expoente de Hurst, Entropia, Kaufman ER, Velocidade Kalman e Stake Kelly Bayesiano.',
        howToCalibrate: 'Evite entradas manuais quando a Entropia estiver próxima do teto ou o regime estiver em Zona Neutra.',
      },
      {
        alvoId: 'omni-v10-arm-btn',
        label: 'Armar Robô v10',
        description: 'Ativa a execução automática de contratos MULTUP/MULTDOWN com Break-Even 1R e Trailing Stop ATR.',
        howToCalibrate: 'Verifique Stop Diário e HWM Lock antes de armar.',
      },
      {
        alvoId: 'omni-v10-kill-btn',
        label: 'Kill Switch de Emergência',
        description: 'Desarma imediatamente o motor e encerra todos os contratos abertos na Deriv.',
        howToCalibrate: 'Use sempre que quiser zerar exposição instantaneamente.',
      },
    ],
    quickSuggestions: [
      {
        theme: 'uso',
        label: 'Como usar o Caçador OOS?',
        prompt: 'Explique passo a passo como escolher o melhor ativo no Caçador OOS do Apex Omni-Desk v10.',
      },
      {
        theme: 'metricas',
        label: 'Entender Kalman, Hurst e Entropia',
        prompt: 'Como o Filtro de Kalman 1D, o Expoente de Hurst e a Entropia funcionam juntos no Omni-Desk v10?',
      },
      {
        theme: 'risco',
        label: 'Configurar banca de $10 a $100',
        prompt: 'Qual a configuração ideal no Omni-Desk v10 para operar na Deriv com banca entre $10 e $100?',
      },
    ],
  },
  {
    route: '/apex-mt5-omni-desk',
    section: 'Suíte Quant',
    title: 'Apex MT5 Omni-Desk v9.0',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Mesa quantitativa institucional para MetaTrader 5 compatível com Deriv MT5 (Índices Sintéticos 24/7, Forex, Cripto) e Corretoras B3/CVM (WIN$N, WDO$N, PETR4, VALE3) via ponte local Python FastAPI/WebSocket ou simulador microestrutural integrado.',
    inputs: [
      'Ambiente (Deriv MT5 vs B3/CVM)',
      'Ativo com Auto-Spec de lotes/ticks',
      'Ponte local Python MT5 (http://127.0.0.1:8765 / ws://127.0.0.1:8765/ws)',
      'Parâmetros de Risco (Risco %, Daily Drawdown Lock, Kaufman ER, Spread/ATR, Break-Even 1R)',
    ],
    outputs: [
      'Gráfico de velas M1 com VWAP, Keltner e linhas SL/TP/Break-Even/Trailing',
      'Radar de Microestrutura (Tick Imbalance, Aggression Delta, Spread/ATR)',
      'Matriz Adaptativa Multi-Regime (Tendência Limpa, Reversão à Média, Exaustão/Spike)',
      'Arena Shadow com 3 modelos em competição paralela',
      'Logs estruturados da Matriz de Decisão e Script Python mt5_bridge_server.py',
    ],
    strategies: [
      'Tendência Limpa (Kaufman ER > 0.60): Breakout de Micro-Estrutura + Break-Even 1R + Trailing Stop por ATR',
      'Consolidação (Kaufman ER < 0.30): Reversão à Média por Z-Score + Bandas de Keltner/VWAP',
      'Exaustão / Spike (Z-Score > 3.0): Modo defensivo automático (Cooldown)',
    ],
    nextRecommendedRoutes: ['/apex-hft-lab', '/forex-lab', '/backtesting'],
    calibrationPlaybook:
      'Comece no Simulador Microestrutural com a Arena Shadow rodando os 3 modelos por 15–30 minutos, promova o modelo líder em Expectância (R), valide o Position Sizing para 0.5%–1.0% por trade e configure o Daily Max Drawdown Lock antes de conectar a ponte Python no Windows.',
    controls: [
      {
        name: 'Seletor de Ambiente e Ativo (Auto-Spec)',
        alvoId: 'omni-mt5-env-selector',
        whatItDoes: 'Alterna entre Deriv MT5 (lotes fracionados 24/7) e B3/CVM (contratos inteiros 1 WIN/WDO ou 100 ações com trava de pregão/leilão).',
        howToCalibrate: 'Em B3, mantenha a Trava de Pregão/Leilões ligada em conta real; desative apenas para testes fora do horário no simulador.',
      },
      {
        name: 'Setup Ponte Windows (Python MT5)',
        alvoId: 'omni-mt5-bridge-btn',
        whatItDoes: 'Abre o gerador do script mt5_bridge_server.py (FastAPI + MetaTrader5) e o teste de latência (/health).',
        howToCalibrate: 'Execute o Python no Windows com o MT5 aberto e Negociação Algorítmica ligada; teste /health antes de armar o robô.',
      },
      {
        name: 'Armar Robô & Kill Switch',
        alvoId: 'omni-mt5-kill-switch',
        whatItDoes: 'Liga/desliga a execução autônoma por regime e oferece botão de pânico POSITION_CLOSE_ALL imediato.',
        howToCalibrate: 'Valide sempre o lote estimado pelo Position Sizer antes de armar; use o Kill Switch em qualquer anomalia de spread ou notícia.',
      },
      {
        name: 'Radar de Microestrutura Sub-Vela',
        alvoId: 'omni-mt5-orderflow',
        whatItDoes: 'Mostra Tick Imbalance, Aggression Delta e Spread-to-ATR Efficiency Ratio em tempo real.',
        howToCalibrate: 'Mantenha Teto Spread/ATR entre 0.18 e 0.25 para bloquear entradas automaticamente durante alargamento de spread.',
      },
    ],
    scriptedTours: [
      {
        id: 'omni-mt5-quickstart',
        title: 'Domine o Apex MT5 Omni-Desk v9.0',
        subtitle: 'Configure Deriv MT5 ou B3, calibre o Position Sizing, compare a Arena Shadow e conecte a Ponte Python Windows.',
        route: '/apex-mt5-omni-desk',
        estimatedMinutes: 3,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'omni-mt5-env-selector',
            rotaOuAba: '/apex-mt5-omni-desk',
            titulo: '1. Escolha o Ambiente e Ativo (Auto-Spec)',
            descricao: 'Alterne entre Deriv MT5 (24/7, lotes fracionados) e B3/CVM (WIN/WDO lote 1, ações lote 100 com trava de leilões).',
            dicaCalibracao: 'Verifique a moeda (USD ou BRL) e o valor do tick no painel Auto-Spec.',
            acaoEsperada: 'Selecione Deriv MT5 ou B3/CVM e o ativo desejado',
          },
          {
            alvoId: 'omni-mt5-orderflow',
            rotaOuAba: '/apex-mt5-omni-desk',
            titulo: '2. Leia o Radar de Microestrutura',
            descricao: 'Observe o Tick Imbalance e a razão Spread/ATR. Entradas são bloqueadas automaticamente se o spread exceder o teto configurado.',
            dicaCalibracao: 'Só arme o robô quando Spread/ATR estiver marcado como Liberado.',
          },
          {
            alvoId: 'omni-mt5-tabs',
            rotaOuAba: '/apex-mt5-omni-desk',
            titulo: '3. Compare Modelos na Arena Shadow & Ajuste Risco',
            descricao: 'Use a aba Arena Shadow para ver 3 variantes competindo em tempo real e a aba Governança de Risco para definir risco % e trava diária.',
            dicaCalibracao: 'Promova o modelo com melhor Expectância (R) e menor drawdown.',
          },
          {
            alvoId: 'omni-mt5-bridge-btn',
            rotaOuAba: '/apex-mt5-omni-desk',
            titulo: '4. Conecte ao MetaTrader 5 Real no Windows',
            descricao: 'Baixe o script mt5_bridge_server.py pronto, rode no Windows junto ao MT5 e teste a latência em /health.',
            dicaCalibracao: 'Mantenha o Magic Number 900820 para rastreabilidade e idempotência.',
          },
          {
            alvoId: 'omni-mt5-kill-switch',
            rotaOuAba: '/apex-mt5-omni-desk',
            titulo: '5. Arme o Motor ou Acione o Kill Switch',
            descricao: 'Arme o robô para operar automaticamente com Break-Even 1R e Trailing ATR, ou zere tudo instantaneamente com o Kill Switch.',
            dicaCalibracao: 'Teste primeiro 1 compra/venda manual no simulador para ver as linhas SL/TP/BE no gráfico.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'omni-mt5-header',
        label: 'Header de Telemetria MT5',
        description: 'Exibe Balance, Equity, Lucro Flutuante, Margem Livre, Spread, Ping da ponte e status do servidor.',
        howToCalibrate: 'Monitore o Nível de Margem e mantenha PnL Diário sempre distante do Daily Max Drawdown Lock.',
      },
      {
        alvoId: 'omni-mt5-chart',
        label: 'Gráfico de Velas & Linhas de Execução',
        description: 'Exibe velas M1, VWAP, Bandas de Keltner, limites de Breakout e linhas vivas de Entrada, SL, TP, Break-Even e Trailing.',
        howToCalibrate: 'Use os botões Compra e Venda no rodapé do gráfico para testar ordens com Position Sizing automático.',
      },
      {
        alvoId: 'omni-mt5-orderflow',
        label: 'Radar Sub-Vela & Auto-Spec',
        description: 'Calcula Tick Imbalance, Aggression Delta, Spread/ATR e regras oficiais do contrato Deriv ou B3.',
        howToCalibrate: 'Evite operar manualmente quando o indicador Spread/ATR estiver Bloqueado.',
      },
      {
        alvoId: 'omni-mt5-tabs',
        label: 'Posições, Arena Shadow, Risco e Logs',
        description: 'Centraliza posições abertas, competição dos 3 modelos Shadow, calibração de risco e logs estruturados.',
        howToCalibrate: 'Deixe a Arena Shadow rodar alguns ciclos antes de promover parâmetros para execução real.',
      },
    ],
    quickSuggestions: [
      {
        theme: 'uso',
        label: 'Como conectar o Python ao MT5?',
        prompt: 'Explique passo a passo como rodar o mt5_bridge_server.py no Windows e conectar o Apex MT5 Omni-Desk à Deriv MT5 ou à B3 (Clear/XP/BTG).',
      },
      {
        theme: 'estrategias',
        label: 'Como funciona a Matriz ER + ATR?',
        prompt: 'Explique como o Apex MT5 Omni-Desk usa Kaufman ER, Z-Score e Bandas de Keltner para alternar entre Tendência, Reversão e Cooldown de Spike.',
      },
      {
        theme: 'risco',
        label: 'Calibrar Position Sizing p/ WIN e Deriv',
        prompt: 'Como calibrar risco por trade (%), Daily Drawdown Lock e Spread/ATR para operar Mini-Índice (WIN$N) na B3 vs Volatility 100 (1s) na Deriv MT5?',
      },
      {
        theme: 'metricas',
        label: 'Quando promover um modelo Shadow?',
        prompt: 'Quais critérios de Win Rate, Profit Factor, Expectância (R) e Drawdown devo exigir na Arena Shadow antes de promover o modelo para conta real?',
      },
    ],
  },
  {
    route: '/',
    section: 'Principal & Finanças',
    title: 'Painel Executivo',
    stage: 'Gestão Patrimonial',
    purpose:
      'Central executiva de finanças pessoais e acesso rápido à Suíte Quant Oficial. Consolida saldo líquido mensal, receitas, despesas, taxa de poupança, evolução patrimonial, balanço, metas, contas e diagnóstico por IA.',
    inputs: ['Lançamentos de receitas/despesas', 'Metas cadastradas', 'Botão Gerar diagnóstico'],
    outputs: [
      'Saldo Líquido do Mês',
      'Receitas e Despesas do Período',
      'Taxa de Poupança (%)',
      'Curva de Evolução Patrimonial',
      'Contas Recentes e Diagnóstico IA',
    ],
    strategies: ['Controle de margem mensal (meta saudável >= 20% de poupança)', 'Separação entre reserva patrimonial e capital de risco'],
    nextRecommendedRoutes: ['/analysis', '/budget', '/backtesting', '/apex-hft-lab', '/forex-lab'],
    calibrationPlaybook:
      'Mantenha a taxa de poupança >= 20% e separe no máximo 5% a 10% do excedente líquido (nunca da reserva de emergência) como banca para os laboratórios quantitativos.',
    controls: [
      {
        name: 'Faixa de KPIs Financeiros',
        alvoId: 'dashboard-kpis',
        whatItDoes: 'Exibe Saldo Líquido, Receitas, Despesas e Taxa de Poupança do ciclo atual.',
        howToCalibrate: 'Almeje taxa de poupança >= 20% antes de alocar capital em estratégias de maior variância.',
      },
      {
        name: 'Botão Novo Lançamento IA',
        alvoId: 'dashboard-new-entry',
        whatItDoes: 'Abre o Copiloto da Ajuda IA Claritas para registrar receitas, despesas, metas ou limites de orçamento por voz ou texto.',
        howToCalibrate: 'Lance despesas no mesmo dia (por voz ou texto) para que o cálculo de margem livre seja real.',
      },
      {
        name: 'Atalho Backtesting Estatístico',
        alvoId: 'dashboard-backtest-cta',
        whatItDoes: 'Abre diretamente o motor determinístico de backtesting com correção de Holm e Monte Carlo.',
        howToCalibrate: 'Valide sempre aqui antes de arriscar banca em qualquer laboratório Deriv.',
      },
      {
        name: 'Cartões da Suíte Quant Oficial',
        alvoId: 'dashboard-quant-suite',
        whatItDoes: 'Acesso direto ao Apex HFT Desk, Forex Lab, Crypto Lab V4, Quant Radar V3 e Backtesting.',
        howToCalibrate: 'Comece por Forex Lab ou Backtesting para pesquisa; migre para Apex HFT Desk v8.2 em Shadow Mode.',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-home-overview',
        title: 'Tour do Painel Executivo à Suíte Quant',
        subtitle: 'Conheça os indicadores financeiros e como acessar os laboratórios com disciplina.',
        route: '/',
        estimatedMinutes: 2,
        level: 'Iniciante',
        steps: [
          {
            alvoId: 'dashboard-kpis',
            rotaOuAba: '/',
            titulo: '1. Saúde Financeira do Mês',
            descricao: 'Aqui você acompanha Saldo Líquido, Receitas, Despesas e Taxa de Poupança em tempo real.',
            dicaCalibracao: 'Só destine capital para trading após garantir saldo líquido positivo e reserva de emergência protegida.',
            acaoEsperada: 'Confira se sua taxa de poupança está acima da meta mensal.',
          },
          {
            alvoId: 'dashboard-new-entry',
            rotaOuAba: '/',
            titulo: '2. Registrar Movimentações por Voz ou Texto',
            descricao: 'Use este botão para abrir a Ajuda IA Claritas e lançar gastos, receitas, metas ou limites de orçamento falando ou digitando.',
            dicaCalibracao: 'Manter os lançamentos atualizados evita decisões baseadas em caixa ilusório.',
          },
          {
            alvoId: 'dashboard-backtest-cta',
            rotaOuAba: '/',
            titulo: '3. Laboratório de Validação Estatística',
            descricao: 'Antes de operar, acesse o Backtesting para comprovar edge com correção de Holm e OOS.',
            dicaCalibracao: 'Nunca pule a etapa de validação fora da amostra (OOS).',
          },
          {
            alvoId: 'dashboard-quant-suite',
            rotaOuAba: '/',
            titulo: '4. Ecossistema Quant Oficial',
            descricao: 'Acesse Apex HFT Desk v8.2, Forex Lab, Crypto Lab V4 e Quant Radar V3 conforme o mercado do dia.',
            dicaCalibracao: 'Prefira mercados reais (Forex/Ouro/Cripto) quando estiverem abertos na Deriv.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'dashboard-kpis',
        label: 'Indicadores Financeiros',
        description: 'Faixa com Saldo Líquido, Receitas, Despesas e Taxa de Poupança do mês.',
        howToCalibrate: 'Busque taxa de poupança >= 20% e limite a banca de risco a uma fração pequena do excedente.',
      },
      {
        alvoId: 'dashboard-quant-suite',
        label: 'Acesso à Suíte Quant',
        description: 'Atalhos diretos para Apex HFT Desk, Forex Lab, Crypto Lab V4, Quant Radar V3 e Backtesting.',
        howToCalibrate: 'Escolha Forex Lab/Apex HFT para ativos reais e Backtesting para provar edge antes do Live.',
      },
      {
        alvoId: 'dashboard-new-entry',
        label: 'Novo Lançamento IA',
        description: 'Abre a Ajuda IA Claritas (Copiloto) para lançar receitas, despesas e metas por voz ou texto.',
        howToCalibrate: 'Ex.: "Gastei R$ 85 no mercado hoje" ou "Cria uma meta de R$ 5.000 para reserva".',
      },
      {
        alvoId: 'dashboard-backtest-cta',
        label: 'Atalho Backtesting',
        description: 'Abre o motor determinístico de backtest e simulador de banca Monte Carlo.',
        howToCalibrate: 'Use para testar 150–190 regras com correção de Holm e simular risco de ruína.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Por onde começar no Claritas?', prompt: 'Explique o fluxo ideal no Claritas entre finanças pessoais, pesquisa estatística e laboratórios de trading.' },
      { theme: 'metricas', label: 'Como está o mercado agora na Deriv?', prompt: 'Com base nos dados ao vivo da corretora Deriv agora, quais mercados estão abertos, qual o regime VR(4) de EUR/USD, Ouro e BTC, e qual laboratório devo usar hoje?' },
      { theme: 'risco', label: 'Separar reserva e trading', prompt: 'Como estruturar gestão de risco entre minhas metas financeiras e a banca usada nos laboratórios Deriv/Crypto?' },
    ],
  },
  {
    route: '/apex-hft-lab',
    section: 'Suíte Quant Oficial',
    title: 'Apex HFT Desk v8.2',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Suíte quantitativa multi-ativo v8.2 especializada em Mercados Reais (Forex Majors, Ouro XAU/USD, Cripto) e compatível com Sintéticos e datasets offline (CSV/ZIP/BMV). Consulta automaticamente as regras reais da corretora Deriv (contracts_for) por ativo, adaptando prazos mínimos (15m/30m/60m em Forex/Ouro, 10+ ticks em sintéticos, detecção de Multipliers em Cripto), baixa até 20.000 velas de 1m para estudo Walk-Forward 60/40 OOS, aplica Modo Cirúrgico v8.2 (relaxamento de seca desligado, bloqueio de Snapback com entropia >= 0.99 ou reversão fraca, guarda de rollover NY 17h ET com horário de verão, desarme automático de ativos com OOS negativo), Meta-Auditor e Relatório Mestre Unificado.',
    inputs: [
      'Cabeçalho: Ativo em Foco, Conectar Deriv, Iniciar/Pausar Motor, Kill-Switch, Pausa por Perdas Sequenciais (por ativo), Relatório Mestre JSON e Limpar Tudo',
      'Radar Multi-Ativo: Presets (Mercados Reais Forex+Ouro, Cripto, Sintéticos, Misto), Filtro de Foco do Scanner (Mercados Reais | Todos | Sintéticos), Scanner Top-8 e chave Armar/Silenciar por ativo',
      'Mesa de Risco & Modo Cirúrgico v8.2: Shadow Paper vs Demo Live, Perfil Equilibrado/Arrojado, Stake ($), Duração (10+ ticks ou 15m+ automático em FX), Stop-Loss Diário, Meta Diária, Anti-Martingale Convexo, Trava HWM 50%, Guarda Rollover NY 17h, Desarme OOS Negativo e Relaxamento de Seca (OFF por padrão)',
      'Replay & Estudo Profundo: Granularidade (1m até 20.000 velas ou Ticks), Estudo Individual, Estudo em Lote e Importador Offline CSV/ZIP (Forex Lab / BMV como WALMEX, AMXL, IPC)',
    ],
    outputs: [
      'KPIs Globais: P&L, Piso HWM, Acerto Empírico vs IC Wilson 95%, Operações Simultâneas e Regime do Ativo',
      'Radar Multi-Ativo com VR(4), ρ1, OFI, Z-Stretch, EV, Regras Deriv (15m+, ticks ou Multipliers), Veredito OOS e Posição Aberta',
      'Telemetria & 5 Portões Pré-Ordem + Funil de Vetos (incl. ROLLOVER_WINDOW e HIGH_ENTROPY)',
      'Laboratório de Autópsia, Estudo Walk-Forward 20k velas, Importação CSV/BMV e Meta-Auditor de Diagnóstico',
      'Livro de Execuções e Relatório Mestre Pós-Mortem JSON completo',
    ],
    strategies: [
      'Especialização em Mercados Reais (Forex Majors + Ouro) em horizonte 15m/30m/60m com 20.000 velas 1m para neutralizar latência (~300ms)',
      'Continuação de Impulso (VR4 >= 1.12, OFI alinhado, sem esticamento tardio)',
      'Snapback Reversivo Cirúrgico (VR4 <= 0.78, ρ1 <= -0.10, entropia < 0.99 e desaceleração de fluxo)',
      'Anti-Martingale Convexo (máx. 1.6x) + Trava HWM 50% + Desarme Automático OOS Negativo + Guarda Rollover NY 17h ET',
    ],
    nextRecommendedRoutes: ['/forex-lab', '/backtesting', '/volatility-analysis', '/status'],
    calibrationPlaybook:
      'Calibração v8.2 recomendada: (1) Foco do Scanner em "Mercados Reais" (frxEURUSD, frxGBPUSD, frxUSDJPY, frxXAUUSD); (2) Granularidade 1m Profunda (20.000 velas) para o estudo Walk-Forward OOS; (3) Manter Modo Cirúrgico ativo: Relaxamento de Seca DESLIGADO, Guarda Rollover NY 17h LIGADA, Desarme OOS Negativo LIGADO; (4) Perfil Equilibrado, Stake 1%–2% da banca, Máx. 2–3 posições simultâneas, HWM 50% ativo; (5) Sempre validar em Shadow Paper antes de Demo Live; (6) Para sintéticos, usar no mínimo 10 ticks para diluir slippage de ~300ms.',
    controls: [
      {
        name: 'Cabeçalho, Iniciar/Pausar e Kill-Switch',
        alvoId: 'apex-hft-header',
        whatItDoes: 'Seleciona o ativo em foco, conecta à Deriv, liga/pausa o motor automático e oferece Kill-Switch de emergência.',
        howToCalibrate: 'Só clique em Iniciar após rodar o Estudo Walk-Forward e verificar quais ativos passaram no OOS.',
      },
      {
        name: 'Pausa por Perdas Sequenciais',
        alvoId: 'apex-hft-loss-pause',
        whatItDoes: 'Pausa automaticamente apenas o ativo que acumular N perdas seguidas sem desligar o restante da cesta.',
        howToCalibrate: 'Calibre em 2 ou 3 perdas seguidas por ativo para cortar regimes adversos cedo.',
      },
      {
        name: 'Exportar Relatório Mestre Unificado',
        alvoId: 'apex-hft-master-report',
        whatItDoes: 'Gera um único JSON completo com ledger, autópsias, estudos OOS, regras de contrato Deriv, funil de vetos, Meta-Auditor e datasets CSV/BMV.',
        howToCalibrate: 'Exporte ao fim de cada sessão de teste para auditar slippage, vetos e viabilidade real.',
      },
      {
        name: 'Limpar Todos os Dados',
        alvoId: 'apex-hft-clear-all-data',
        whatItDoes: 'Zera ledger, autópsias e estado acumulado de sessões anteriores para começar um ciclo limpo.',
        howToCalibrate: 'Use apenas após exportar o Relatório Mestre quando mudar radicalmente o conjunto de ativos ou regras.',
      },
      {
        name: 'Abas do Workspace (Operação, Estudo & Autópsia, Meta-Auditor, Livro)',
        alvoId: 'apex-hft-workspace-tabs',
        whatItDoes: 'Organiza o Desk em 4 áreas claras sem poluir a tela.',
        howToCalibrate: 'Fluxo diário: Estudo & Autópsia → Meta-Auditor → Operação (Shadow/Demo) → Livro.',
      },
      {
        name: 'Radar Multi-Ativo & Scanner Mercados Reais',
        alvoId: 'apex-hft-radar',
        whatItDoes: 'Gerencia até 8 ativos, presets (Mercados Reais, Cripto, Sintéticos), Scanner Top-8 com filtro de foco e chave Armar/Silenciar.',
        howToCalibrate: 'Use o preset "Mercados Reais" e filtro "Mercados Reais" no Scanner; deixe armados apenas ativos com OOS positivo.',
      },
      {
        name: 'Mesa de Risco, Modo Cirúrgico & Convexidade',
        alvoId: 'apex-hft-controls',
        whatItDoes: 'Controla Shadow vs Demo Live, Stake, Expiração, Stop/Meta diários, Anti-Martingale, HWM, Guarda Rollover NY 17h, Desarme OOS e Relaxamento de Seca.',
        howToCalibrate: 'Mantenha Relaxamento de Seca OFF, Desarme OOS ON, Rollover NY ON, Stop Diário <= 5% da banca e duração >= 10 ticks (ou 15m+ automático em Forex/Ouro).',
      },
      {
        name: 'Telemetria Microestrutural & 5 Portões Pré-Ordem',
        alvoId: 'apex-hft-telemetry',
        whatItDoes: 'Exibe VR(2/4/8), ρ1, OFI, Z-Stretch, Entropia, Vol-of-Vol e os 5 portões determinísticos que liberam ou vetam a ordem.',
        howToCalibrate: 'Entradas só ocorrem com todos os 5 portões verdes e EV líquido positivo após latência e payout real.',
      },
      {
        name: 'Replay Histórico & Estudo Profundo (6k / 20k velas 1m)',
        alvoId: 'apex-hft-backtest',
        whatItDoes: 'Executa backtest microestrutural sobre o ativo focado ou em lote para todos os ativos do radar.',
        howToCalibrate: 'Em Forex/Ouro use modo Profundo (20.000 velas 1m) para cobrir ~3 semanas reais de pregão.',
      },
      {
        name: 'Autópsia, Walk-Forward OOS & Importador Offline (CSV/ZIP/BMV)',
        alvoId: 'apex-hft-autopsy',
        whatItDoes: 'Analisa causas reais de ganhos/perdas, promove apenas calibrações que vencem 40% de dados inéditos (OOS) e importa históricos CSV/ZIP de Forex, Cripto e BMV.',
        howToCalibrate: 'Arraste CSVs da Dukascopy, HistData, Binance ou ações BMV (WALMEX, AMXL, IPC) para validar viabilidade offline antes de contratar API externa.',
      },
      {
        name: 'Painel Meta-Auditor Automático',
        alvoId: 'apex-meta-auditor-panel',
        whatItDoes: 'Audita automaticamente slippage, funil de vetos, overfitting, concentração de risco e gera recomendações acionáveis.',
        howToCalibrate: 'Rode após o estudo em lote ou após 20+ operações para detectar degradação de latência ou drift.',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-apex-v82-real-markets',
        title: 'Calibração v8.2: Mercados Reais & Modo Cirúrgico',
        subtitle: 'Passo a passo completo para estudar 20k velas 1m, validar OOS e operar Forex/Ouro com segurança.',
        route: '/apex-hft-lab',
        estimatedMinutes: 4,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'apex-hft-header',
            rotaOuAba: '/apex-hft-lab',
            titulo: '1. Conectar e Conferir Segurança do Cabeçalho',
            descricao: 'Verifique a conexão com a corretora Deriv e localize o botão Iniciar/Pausar e o Kill-Switch imediato.',
            dicaCalibracao: 'Mantenha o motor PAUSADO até concluir o estudo OOS dos ativos da cesta.',
            acaoEsperada: 'Confirme que a conexão Deriv está ativa (conta Demo para validação).',
          },
          {
            alvoId: 'apex-hft-radar',
            rotaOuAba: '/apex-hft-lab',
            titulo: '2. Selecionar Mercados Reais no Radar Multi-Ativo',
            descricao: 'Use o preset Mercados Reais (EUR/USD, GBP/USD, USD/JPY, Ouro) ou rode o Scanner com foco em Mercados Reais.',
            dicaCalibracao: 'O sistema consulta automaticamente `contracts_for` da Deriv e ajusta Forex/Ouro para 15m/30m/60m.',
            acaoEsperada: 'Selecione o preset Mercados Reais ou clique em Scanner Top-8.',
          },
          {
            alvoId: 'apex-hft-controls',
            rotaOuAba: '/apex-hft-lab',
            titulo: '3. Conferir Mesa de Risco & Modo Cirúrgico v8.2',
            descricao: 'Ajuste modo Shadow Paper, stake base, stop diário e confira as travas cirúrgicas v8.2.',
            dicaCalibracao: 'Mantenha Relaxamento de Seca DESLIGADO, Guarda Rollover NY 17h LIGADA, Desarme OOS Negativo LIGADO e HWM 50% LIGADO.',
            acaoEsperada: 'Deixe em Shadow Paper, perfil Equilibrado e Stake entre 1% e 2% da banca.',
          },
          {
            alvoId: 'apex-hft-workspace-tabs',
            rotaOuAba: '/apex-hft-lab',
            titulo: '4. Estudar 20.000 Velas 1m & Validar OOS',
            descricao: 'Acesse a aba de Autópsia/Estudo (ou o painel de Replay) para rodar Walk-Forward com até 20.000 velas 1m ou importar CSVs da BMV/Forex.',
            dicaCalibracao: 'Ativos com OOS negativo são desarmados automaticamente — nunca force entrada em ativo reprovado.',
            acaoEsperada: 'Execute o Estudo em Lote e confira quais ativos ficaram com status VIÁVEL.',
          },
          {
            alvoId: 'apex-hft-telemetry',
            rotaOuAba: '/apex-hft-lab',
            titulo: '5. Monitorar os 5 Portões e Microestrutura',
            descricao: 'Acompanhe VR(4), OFI, Entropia e os 5 portões ao vivo antes de liberar o motor.',
            dicaCalibracao: 'Snapbacks exigem VR4 <= 0.78, ρ1 <= -0.10 e Entropia < 0.99; Impulsos exigem VR4 >= 1.12.',
          },
          {
            alvoId: 'apex-hft-master-report',
            rotaOuAba: '/apex-hft-lab',
            titulo: '6. Exportar Relatório Mestre para Auditoria',
            descricao: 'Ao final da sessão, baixe o Relatório Mestre JSON com todas as métricas, vetos e recomendações do Meta-Auditor.',
            dicaCalibracao: 'Compare o slippage real vs teórico e revise o funil de vetos antes de migrar para Demo Live.',
          },
        ],
      },
      {
        id: 'tour-apex-offline-bmv',
        title: 'Validar CSV / ZIP Externo (Forex, Cripto & BMV)',
        subtitle: 'Como importar arquivos históricos de corretoras externas ou ações da BMV para estudo OOS offline.',
        route: '/apex-hft-lab',
        estimatedMinutes: 2,
        level: 'Avançado',
        steps: [
          {
            alvoId: 'apex-hft-workspace-tabs',
            rotaOuAba: '/apex-hft-lab',
            titulo: '1. Abrir a Área de Estudo & Autópsia',
            descricao: 'Selecione a aba de Estudo/Autópsia onde fica o importador universal de dados históricos.',
            dicaCalibracao: 'Funciona 100% offline mesmo sem conexão ativa com a Deriv.',
          },
          {
            alvoId: 'apex-hft-autopsy',
            rotaOuAba: '/apex-hft-lab',
            titulo: '2. Importar CSV/ZIP (Dukascopy, Binance, Yahoo/BMV)',
            descricao: 'Envie arquivos 1m de pares Forex, Cripto ou ações BMV (ex.: WALMEX_1m.csv, AMXL_1m.csv, IPC_1m.csv).',
            dicaCalibracao: 'O motor detecta automaticamente classe de ativo, preenche lacunas curtas, checa fuso de fim de semana e roda Walk-Forward 60/40.',
          },
          {
            alvoId: 'apex-hft-master-report',
            rotaOuAba: '/apex-hft-lab',
            titulo: '3. Consolidar Diagnóstico no Relatório Mestre',
            descricao: 'Todos os datasets offline e seus vereditos OOS entram automaticamente no JSON exportado.',
            dicaCalibracao: 'Só invista tempo contratando API externa de corretora para ativos que mostrarem Profit Factor OOS > 1.05.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'apex-hft-header',
        label: 'Cabeçalho, Ativo e Kill-Switch',
        description: 'Escolha o ativo em foco, conecte à Deriv e controle Pausa Perdas, Iniciar/Pausar ou Kill-Switch imediato.',
        howToCalibrate: 'Deixe o motor pausado durante o estudo OOS; use o Kill-Switch para cancelar tudo em emergência.',
      },
      {
        alvoId: 'apex-hft-loss-pause',
        label: 'Pausa por Prejuízo Sequencial (Por Ativo)',
        description: 'Ative/desative e defina individualmente por ativo quantas perdas seguidas pausam apenas aquele ativo sem parar os demais.',
        howToCalibrate: 'Recomendado: 2 ou 3 perdas seguidas por ativo.',
      },
      {
        alvoId: 'apex-hft-master-report',
        label: 'Relatório Mestre Pós-Mortem JSON',
        description: 'Exporta em um único arquivo todo o ledger, autópsias, estudos OOS, regras Deriv, funil de vetos e Meta-Auditor.',
        howToCalibrate: 'Exporte após cada sessão para auditar latência real, slippage e taxa de acerto por estratégia.',
      },
      {
        alvoId: 'apex-hft-clear-all-data',
        label: 'Limpar Histórico & Dados',
        description: 'Reinicia os registros locais do Desk para iniciar uma nova bateria de testes limpa.',
        howToCalibrate: 'Exporte o Relatório Mestre antes de limpar.',
      },
      {
        alvoId: 'apex-hft-kpis',
        label: 'Faixa de KPIs Globais',
        description: 'Mostra P&L global, piso HWM, acerto vs Wilson 95%, operações simultâneas abertas e regime do ativo em foco.',
        howToCalibrate: 'Acompanhe o limite inferior de Wilson 95%: ele precisa superar o breakeven do payout real.',
      },
      {
        alvoId: 'apex-hft-workspace-tabs',
        label: 'Abas do Workspace Apex',
        description: 'Alterna entre Operação ao Vivo, Autópsia & Estudo OOS, Meta-Auditor e Livro de Execuções.',
        howToCalibrate: 'Sempre passe por Autópsia & Estudo e Meta-Auditor antes de ativar execução.',
      },
      {
        alvoId: 'apex-hft-radar',
        label: 'Radar Multi-Ativo & Scanner',
        description: 'Adicione até 8 ativos, escolha presets (Mercados Reais, Cripto, Sintéticos), rode Scanner Top-8 e arme/silencie ativos.',
        howToCalibrate: 'Priorize o preset Mercados Reais e deixe ativos com OOS negativo desarmados.',
      },
      {
        alvoId: 'apex-hft-telemetry',
        label: 'Telemetria & 5 Portões Pré-Ordem',
        description: 'Exibe VR(2/4/8), OFI, Z-Stretch, Entropia, Vol-of-Vol, os 5 portões do ativo em foco e a curva de equity.',
        howToCalibrate: 'Verifique se VR(4) saiu da zona de ruído (0.85–1.15) e se a entropia está abaixo de 0.99.',
      },
      {
        alvoId: 'apex-hft-controls',
        label: 'Mesa de Risco & Modo Cirúrgico v8.2',
        description: 'Configure Shadow vs Demo Live, Máx. Simultâneas, perfil Equilibrado/Arrojado, stake, stop/meta, Anti-Martingale, HWM, Rollover NY 17h e Desarme OOS.',
        howToCalibrate: 'Deixe Relaxamento de Seca OFF, Rollover NY ON, Desarme OOS ON, Stake 1%–2% e 10+ ticks em sintéticos.',
      },
      {
        alvoId: 'apex-hft-backtest',
        label: 'Replay Histórico (6k / 20k velas 1m)',
        description: 'Testa histórico real de velas 1m ou ticks no ativo focado ou em todos os ativos do radar.',
        howToCalibrate: 'Use 20.000 velas 1m para Forex e Ouro visando maior significância estatística.',
      },
      {
        alvoId: 'apex-hft-autopsy',
        label: 'Autópsia, Auto-Regulação & Importação CSV/BMV',
        description: 'Estuda causas reais de lucros/perdas, valida calibrações em 40% de dados inéditos (OOS) e importa CSV/ZIP de Forex, Cripto ou BMV.',
        howToCalibrate: 'Só aceite calibrações promovidas com PF OOS > 1.0 e amostra mínima adequada.',
      },
      {
        alvoId: 'apex-meta-auditor-panel',
        label: 'Meta-Auditor Quantitativo',
        description: 'Identifica automaticamente gargalos de slippage, excesso de vetos, overfitting e concentração de perdas.',
        howToCalibrate: 'Execute após cada bateria de estudos ou ao completar 20+ operações.',
      },
      {
        alvoId: 'apex-hft-ledger',
        label: 'Livro de Execuções',
        description: 'Registra todas as operações multi-ativo com slippage, latência, MFE/MAE e filtros por status/ativo.',
        howToCalibrate: 'Monitore o slippage médio em bps: se subir demais, migre para prazos maiores (15m+).',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Como calibrar o Apex v8.2 para Mercados Reais?', prompt: 'Me guie passo a passo na calibração ideal do Apex HFT Desk v8.2 para Forex e Ouro (15m+ e 20.000 velas) considerando o mercado ao vivo da Deriv agora.' },
      { theme: 'metricas', label: 'Interpretar VR(4), Entropia e 5 Portões', prompt: 'Explique como VR(4), autocorrelação ρ1, Entropia (< 0.99), OFI, Z-Stretch e o filtro de Rollover NY 17h decidem as entradas no Apex v8.2.' },
      { theme: 'estrategias', label: 'Testar ativos da BMV ou CSV offline', prompt: 'Como importar arquivos CSV/ZIP de Forex ou da BMV (WALMEX, AMXL, IPC) no Apex HFT Desk para validar se a estratégia funciona offline?' },
      { theme: 'risco', label: 'Calibrar HWM, Desarme OOS e Stake', prompt: 'Qual a melhor calibração para Stake, Máx. Simultâneas, Pausa por Perdas, Trava HWM 50% e Desarme Automático OOS negativo?' },
    ],
  },
  {
    route: '/backtesting',
    section: 'Suíte Quant Oficial',
    title: 'Backtesting Estatístico & Pesquisa Quant',
    stage: 'Validação & Backtest',
    purpose:
      'Hub quantitativo 100% determinístico (sem P&L inventado por IA). Possui 3 abas: (1) Motor Estatístico com Super Relatório (150–190 regras pré-registradas, erro-padrão agrupado por dia, correção de Holm, walk-forward 70/30, permutação e confirmação OOS); (2) Simulador de Banca Monte Carlo V26 (Stake Fixo vs Kelly Fracionado vs Martingale); (3) Auditoria Estrutural de Código MQL5.',
    inputs: [
      'Fonte de dados: Deriv API (velas 1m paginadas) ou upload CSV/ZIP (Binance, Dukascopy, HistData, MT5)',
      'Símbolo/arquivo de Referência e Alvo',
      'Payout de referência (%), Grade estendida (190 regras), Excluir Rollover FX, Rodar OOS',
      'Premissas Monte Carlo: acerto p (%), payout (%), banca inicial, stake base, apostas, trajetórias, fração de Kelly e passos do Martingale',
    ],
    outputs: [
      'Velas alinhadas e dias cobertos',
      'Sobreviventes após correção de Holm (p_adj < 0.05 + consistência nas 2 metades)',
      'Confirmação Walk-Forward (holdout 30%) e Veredito OOS',
      'Comparação de EV teórico vs empírico, mediana final, risco de ruína (%) e drawdown p95',
    ],
    strategies: [
      'Validação pré-registrada com correção de multiplicidade de Holm',
      'Teste fora da amostra (OOS) e Walk-Forward 70/30',
      'Dimensionamento via Stake Fixo ou Kelly Fracionado (vs alerta matemático de risco de ruína do Martingale)',
    ],
    nextRecommendedRoutes: ['/forex-lab', '/apex-hft-lab', '/ai-quant-terminal-v4', '/deriv-trader-multipliers'],
    calibrationPlaybook:
      'Use pelo menos 14–28 dias de velas 1m, informe o payout REAL sondado na Deriv (ex.: 82%–88% em Forex 15m), mantenha "Excluir Rollover FX" e "Rodar OOS" marcados. No Monte Carlo, use fração de Kelly 0.25 (Quarter Kelly) e nunca confie em Martingale com risco de ruína > 1%.',
    controls: [
      {
        name: 'Abas do Hub Quant',
        alvoId: 'backtest-tabs',
        whatItDoes: 'Alterna entre Motor Estatístico (Holm & OOS), Simulador de Banca Monte Carlo e Auditoria MQL5.',
        howToCalibrate: 'Valide primeiro a vantagem no Motor Estatístico; depois dimensione o stake no Simulador Monte Carlo.',
      },
      {
        name: 'Seletor de Fonte de Dados 1m',
        alvoId: 'backtest-data-source',
        whatItDoes: 'Permite baixar velas reais da Deriv API ou enviar arquivos CSV/ZIP externos.',
        howToCalibrate: 'Para estudos profundos (meses/anos), suba CSV/ZIP da Dukascopy/HistData/Binance.',
      },
      {
        name: 'Botão Executar Super Relatório',
        alvoId: 'backtest-run-btn',
        whatItDoes: 'Roda todas as 150–190 regras pré-registradas com erro-padrão por dia, correção de Holm e holdout 30%.',
        howToCalibrate: 'Ative "Excluir Rollover FX" para pares de moedas e informe o payout real.',
      },
      {
        name: 'Painel de Resultados Auditáveis',
        alvoId: 'backtest-results-panel',
        whatItDoes: 'Mostra Sobreviventes Holm, Top 12 regras, IC Wilson 95%, Walk-Forward OOS e relatório exportável.',
        howToCalibrate: '0 sobreviventes significa que não há vantagem estatística comprovada — economiza sua banca!',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-backtesting-full',
        title: 'Rodar um Super Relatório Estatístico do Zero',
        subtitle: 'Aprenda a baixar velas, calibrar payout real e ler Sobreviventes Holm e OOS.',
        route: '/backtesting',
        estimatedMinutes: 3,
        level: 'Iniciante',
        steps: [
          {
            alvoId: 'backtest-tabs',
            rotaOuAba: '/backtesting',
            titulo: '1. Escolher o Motor Estatístico',
            descricao: 'Mantenha a primeira aba ativa para testar regras de mercado; depois use a segunda aba para simular sua banca em Monte Carlo.',
            dicaCalibracao: 'Nunca dimensione stake antes de comprovar vantagem estatística positiva.',
          },
          {
            alvoId: 'backtest-data-source',
            rotaOuAba: '/backtesting',
            titulo: '2. Carregar Velas Reais 1m',
            descricao: 'Escolha Deriv API para baixar histórico recente ou CSV/ZIP para séries longas de Forex, Cripto ou ações.',
            dicaCalibracao: 'Quanto mais dias cobertos (>= 20 dias), mais confiável o erro-padrão agrupado por dia.',
          },
          {
            alvoId: 'backtest-run-btn',
            rotaOuAba: '/backtesting',
            titulo: '3. Executar Super Relatório com Holm & OOS',
            descricao: 'Clique para rodar a bateria pré-registrada e filtrar falsos positivos via correção de Holm.',
            dicaCalibracao: 'Informe o payout real da corretora (nunca inflado para 95% se o par paga 85%).',
          },
          {
            alvoId: 'backtest-results-panel',
            rotaOuAba: '/backtesting',
            titulo: '4. Interpretar Sobreviventes e Veredito OOS',
            descricao: 'Confira se alguma regra sobreviveu com p_adj < 0.05 e manteve desempenho positivo nos 30% de dados inéditos.',
            dicaCalibracao: 'Só leve para o Apex HFT ou Deriv o que sobreviveu ao OOS.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'backtest-tabs',
        label: 'Abas do Hub Quant',
        description: 'Alterna entre Motor Estatístico (Holm & OOS), Simulador de Banca (Monte Carlo) e Auditoria MQL5.',
        howToCalibrate: 'Use Motor Estatístico primeiro e Monte Carlo em seguida com fração de Kelly 0.25.',
      },
      {
        alvoId: 'backtest-data-source',
        label: 'Fonte de Dados 1m',
        description: 'Escolha entre baixar velas reais de 1m da Deriv API ou importar arquivos CSV/ZIP.',
        howToCalibrate: 'Prefira séries longas (>= 20 dias) para evitar ruído amostral.',
      },
      {
        alvoId: 'backtest-run-btn',
        label: 'Executar Super Relatório',
        description: 'Roda o motor estatístico completo sobre as velas carregadas com correção de Holm.',
        howToCalibrate: 'Mantenha OOS e filtro de rollover FX ativos.',
      },
      {
        alvoId: 'backtest-results-panel',
        label: 'Resultados Auditáveis',
        description: 'Exibe KPIs estatísticos, tabela das Top 12 regras, veredito OOS e relatório exportável.',
        howToCalibrate: 'Exija p_adj < 0.05 e consistência entre amostra de treino e holdout OOS.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Como rodar meu primeiro backtest', prompt: 'Me guie passo a passo na tela para baixar dados e executar um Super Relatório Estatístico aqui no Backtesting.' },
      { theme: 'metricas', label: 'O que significa Sobrevivente Holm?', prompt: 'Explique o que é p_adj (Holm), IC Wilson 95%, Walk-Forward e por que 0 sobreviventes é um resultado útil.' },
      { theme: 'risco', label: 'Kelly vs Stake Fixo vs Martingale', prompt: 'Como usar a aba Simulador de Banca (Monte Carlo) para provar o risco de ruína do Martingale vs Kelly Fracionado?' },
    ],
  },
  {
    route: '/forex-lab',
    section: 'Suíte Quant Oficial',
    title: 'Forex Lab (Pesquisa)',
    stage: 'Pesquisa Estatística',
    purpose:
      'Laboratório estritamente de pesquisa (nunca executa ordens) para pares de moedas usando o Índice do USD ou outro par como referência. Avalia qualidade de dados, fuso horário de fim de semana, 190 regras fixas (incluindo famílias F de sombra e G de sessões), correção de Holm, walk-forward e sondas reais de payout e custo de Multiplier via proposal.',
    inputs: [
      'Upload CSV/ZIP (FSB, Dukascopy, HistData, MetaTrader) com ajuste de fuso UTC e preenchimento de buracos <= 5m',
      'Download paginado da Deriv (~28 dias de 1m por par)',
      'Par de Referência (Índice USD ou par), Par Alvo, duração Rise/Fall (>= 15 min na Deriv), exclusão de rollover 17h NY',
    ],
    outputs: [
      'Diagnóstico de qualidade de dados (buracos, velas planas, alerta de fuso suspeito)',
      'Sondas de payout Rise/Fall (CALL/PUT) e custo em bps do Multiplier',
      'Super Relatório Forex consolidado + contador de rodadas de hipóteses',
    ],
    strategies: [
      'Reversão/continuação a choques do Índice USD',
      'Sazonalidade de sessões Forex (família G) e exclusão de janela de rollover 17h NY',
    ],
    nextRecommendedRoutes: ['/apex-hft-lab', '/backtesting', '/deriv-trader-multipliers'],
    calibrationPlaybook:
      'Verifique sempre o diagnóstico de fuso horário (fechamento sexta ~20h/21h UTC e abertura domingo ~21h/22h UTC). Na Deriv, calibre Rise/Fall Forex com duração >= 15 min (regra oficial da corretora), rode primeiro as sondas de payout real e deixe o rollover NY 17h excluído.',
    controls: [
      {
        name: 'Importar CSV/ZIP Forex',
        alvoId: 'forex-import-files',
        whatItDoes: 'Lê históricos M1 de Dukascopy, HistData, MetaTrader ou FSB com ajuste de fuso UTC e diagnóstico de fim de semana.',
        howToCalibrate: 'Se aparecer "FUSO SUSPEITO", ajuste o campo "horas para somar" até fechamento/abertura coincidirem com 17h NY em UTC.',
      },
      {
        name: 'Baixar Pares da Deriv',
        alvoId: 'forex-download-deriv',
        whatItDoes: 'Baixa velas 1m paginadas diretamente da Deriv (~28 dias) já em UTC oficial.',
        howToCalibrate: 'Baixe pelo menos os pares principais (EURUSD, GBPUSD, USDJPY, USDCHF) para montar o Índice do USD.',
      },
      {
        name: 'Configurar Referência, Sondas e Super Relatório',
        alvoId: 'forex-config-generate',
        whatItDoes: 'Define Referência/Alvo, executa sondas reais de payout/comissão sem comprar contrato e gera o Super Relatório.',
        howToCalibrate: 'Use Índice USD como referência, duração >= 15m e sempre rode a sonda de payout antes do relatório.',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-forex-lab-workflow',
        title: 'Fluxo Científico no Forex Lab',
        subtitle: 'Importe ou baixe pares, audite fuso horário, sonde custos reais e gere o Super Relatório.',
        route: '/forex-lab',
        estimatedMinutes: 3,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'forex-download-deriv',
            rotaOuAba: '/forex-lab',
            titulo: '1. Obter Velas 1m Oficiais (Deriv ou CSV)',
            descricao: 'Baixe ~28 dias de velas 1m direto da Deriv já em UTC, ou use o cartão ao lado para subir anos de histórico CSV/ZIP.',
            dicaCalibracao: 'Mantenha ao menos 3 pares USD carregados para que o Índice USD de referência seja preciso.',
          },
          {
            alvoId: 'forex-import-files',
            rotaOuAba: '/forex-lab',
            titulo: '2. Auditar Fuso Horário e Qualidade (se usar CSV)',
            descricao: 'Confira se não há aviso de FUSO SUSPEITO e quantos buracos curtos foram preenchidos.',
            dicaCalibracao: 'Horário errado invalida regras de sessão (Londres/NY) e o filtro de rollover.',
          },
          {
            alvoId: 'forex-config-generate',
            rotaOuAba: '/forex-lab',
            titulo: '3. Sondar Payout Real e Gerar Relatório',
            descricao: 'Selecione o Par Alvo, rode a sonda de payout/custo (sem executar ordem) e gere o Super Relatório Forex.',
            dicaCalibracao: 'Compare o EV de Rise/Fall 15m+ contra o custo em bps do Multiplier.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'forex-import-files',
        label: 'Importar CSV/ZIP Forex',
        description: 'Carregue arquivos M1 de Dukascopy, HistData, MetaTrader ou FSB ajustando o fuso UTC.',
        howToCalibrate: 'Confirme que o diagnóstico de fim de semana indica fuso compatível com UTC.',
      },
      {
        alvoId: 'forex-download-deriv',
        label: 'Baixar Pares da Deriv',
        description: 'Baixa velas de 1m diretamente da Deriv para os pares listados.',
        howToCalibrate: 'Já vem em UTC exato da corretora, pronto para cruzar com a sonda de payout.',
      },
      {
        alvoId: 'forex-config-generate',
        label: 'Configurar Referência, Sondas e Relatório',
        description: 'Escolha Referência/Alvo, rode as sondas de payout sem comprar e gere o Super Relatório Forex.',
        howToCalibrate: 'Use duração >= 15 min e mantenha a exclusão de rollover 17h NY ligada.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Fluxo correto no Forex Lab', prompt: 'Qual é a ordem exata de passos para importar dados, checar fuso e rodar o Super Relatório no Forex Lab?' },
      { theme: 'metricas', label: 'O que é fuso SUSPEITO e rollover?', prompt: 'Explique o diagnóstico de fuso horário, buracos de velas e por que excluir o rollover de 17h NY.' },
      { theme: 'estrategias', label: 'Calibrar Forex Lab para o mercado hoje', prompt: 'Olhando os pares EUR/USD, GBP/USD, USD/JPY e Ouro na Deriv agora, qual par vale estudar primeiro no Forex Lab?' },
    ],
  },
  {
    route: '/ai-quant-terminal-v4',
    section: 'Suíte Quant Oficial',
    title: 'Crypto Lab V4',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Laboratório quantitativo de criptoativos focado em dinâmica líder-seguidor (cryBTCUSD liderando ETH e altcoins). Combina correlação de Pearson, Beta dinâmico, detecção de Slingshot, cálculo de EV puramente empírico (prior Beta + limite inferior de Wilson quando N >= 20), modo Shadow/Live, sondas de custo e integração com Ollama/IA.',
    inputs: [
      'Lista de símbolos monitorados (watchedSymbols)',
      'Perfil estratégico, limiar de confiança, stake, saldo/meta diária, multiplicador e limite de trades simultâneos',
      'Modo Shadow (simulação) vs Live, Piloto Automático, modelos Ollama',
    ],
    outputs: [
      'Radar multi-ativo com Pearson Corr, Beta Dinâmico, status de rigor (PRONTO PARA LIVE / BLOQUEIO)',
      'Decisões do conselho com EV empírico',
      'Estudos Lead-Lag, OOS, Sondas de Multiplier e P&L da sessão',
    ],
    strategies: [
      'Lead-Lag BTC → ETH/Altcoins com filtro de estabilidade e rigor mínimo',
      'Validação em Shadow Mode antes de qualquer operação real',
    ],
    nextRecommendedRoutes: ['/backtesting', '/deriv-trader-multipliers', '/apex-hft-lab', '/audit-log'],
    calibrationPlaybook:
      'Mantenha Shadow Mode ligado até o selo mudar de BLOQUEIO: RIGOR para PRONTO PARA LIVE (N >= 20 com limite inferior de Wilson acima do breakeven). Use Pearson Corr >= 0.70 entre BTC e o seguidor, stake <= 2% e máximo de 2 posições simultâneas.',
    controls: [
      {
        name: 'Cabeçalho, Conexão e P&L da Sessão',
        alvoId: 'crypto-v4-header',
        whatItDoes: 'Exibe P&L consolidado, modo Shadow vs Live, conexão Deriv e controles globais da sessão cripto.',
        howToCalibrate: 'Valide sempre em Shadow até acumular amostra estatística suficiente.',
      },
      {
        name: 'Radar Líder-Seguidor (Pearson & Beta)',
        alvoId: 'crypto-v4-radar',
        whatItDoes: 'Acompanha BTC como líder e calcula correlação de Pearson, Beta dinâmico, Slingshot e trava de rigor por seguidor.',
        howToCalibrate: 'Priorize seguidores com Pearson >= 0.70 e respeite o selo BLOQUEIO: RIGOR.',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-crypto-v4',
        title: 'Calibração Segura no Crypto Lab V4',
        subtitle: 'Entenda o Radar Líder-Seguidor, a trava de rigor e a passagem do Shadow para Live.',
        route: '/ai-quant-terminal-v4',
        estimatedMinutes: 2,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'crypto-v4-header',
            rotaOuAba: '/ai-quant-terminal-v4',
            titulo: '1. Conferir Modo Shadow e Meta Diária',
            descricao: 'Verifique se a sessão inicia em modo Shadow e se a meta/stop diário respeita sua banca.',
            dicaCalibracao: 'Nunca ative Live em Cripto sem sonda de comissão Multiplier verificada.',
          },
          {
            alvoId: 'crypto-v4-radar',
            rotaOuAba: '/ai-quant-terminal-v4',
            titulo: '2. Auditar Correlação de Pearson e Selo de Rigor',
            descricao: 'Observe quais altcoins seguem o BTC com correlação estável e selo PRONTO PARA LIVE.',
            dicaCalibracao: 'Pearson abaixo de 0.65 indica desacoplamento: evite entradas de Slingshot.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'crypto-v4-radar',
        label: 'Radar Líder-Seguidor',
        description: 'Mostra os ativos monitorados com correlação de Pearson, Beta dinâmico e trava de rigor.',
        howToCalibrate: 'Exija Pearson >= 0.70 e selo PRONTO PARA LIVE antes de operar.',
      },
      {
        alvoId: 'crypto-v4-header',
        label: 'Cabeçalho e P&L da Sessão',
        description: 'Resumo de P&L, status da conexão Deriv e controles principais do Crypto Lab V4.',
        howToCalibrate: 'Comece sempre em Shadow Mode com limite de 1–2 operações simultâneas.',
      },
    ],
    quickSuggestions: [
      { theme: 'metricas', label: 'Entender Pearson, Beta e Rigor', prompt: 'Como interpretar Pearson Corr, Beta Dyn, Slingshot e o selo BLOQUEIO: RIGOR no Crypto Lab V4?' },
      { theme: 'estrategias', label: 'Como estão BTC e ETH agora?', prompt: 'Analise BTC/USD e ETH/USD com os dados ao vivo da Deriv agora e diga como calibrar o Crypto Lab V4 hoje.' },
      { theme: 'risco', label: 'Configurar stake e meta diária', prompt: 'Como dimensionar stake, limite de operações simultâneas e meta diária de forma segura no Crypto Lab V4?' },
    ],
  },
  {
    route: '/ai-quant-terminal-v3',
    section: 'Suíte Quant Oficial',
    title: 'Quant Radar V3',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Laboratório multi-estratégia que combina análise técnica, modelos quantitativos e telemetria de mercado em tempo real na Deriv com modo simulado e logs estruturados.',
    inputs: ['Ativo selecionado', 'Timeframe', 'Parâmetros de risco e estratégia do conselho'],
    outputs: ['Sinais consolidados', 'Gráfico de velas com anotações', 'Log de operações e performance'],
    strategies: ['Consenso multi-indicador', 'Filtros de volatilidade e regime'],
    nextRecommendedRoutes: ['/backtesting', '/apex-hft-lab', '/ai-quant-terminal-v4', '/volatility-analysis'],
    calibrationPlaybook:
      'Use o Radar V3 para triagem visual multi-ativo em conta Demo/Simulada; quando encontrar um ativo com tendência limpa, confirme o edge no Backtesting ou leve-o para o Apex HFT Desk v8.2.',
    tips: [
      {
        alvoId: 'quant-v3-radar',
        label: 'Radar de Oportunidades V3',
        description: 'Monitora múltiplos ativos e permite escolher quais símbolos o radar acompanha em tempo real.',
        howToCalibrate: 'Mantenha de 3 a 5 ativos focados para leitura rápida sem ruído.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Diferença entre V3, Apex HFT e Crypto V4', prompt: 'Quando devo usar o Quant Radar V3 e quando devo preferir o Apex HFT Desk v8.2, o Crypto Lab V4 ou o Forex Lab?' },
      { theme: 'risco', label: 'Boas práticas no Quant Radar V3', prompt: 'Quais travas de risco e validações devo verificar antes de ativar o piloto automático no Quant Radar V3?' },
    ],
  },
  {
    route: '/deriv-trader-accumulators',
    section: 'Laboratórios Deriv',
    title: 'Deriv Accumulators',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Laboratório dedicado a contratos Accumulators na Deriv. Calcula a probabilidade exata de sobrevivência bilateral (First-Passage de movimento browniano entre barreiras ±L), P&L composto (1 + growthRate)^ticks - 1, Arena Virtual com prior neutro (50%) e piloto automático com proteção de volatilidade.',
    inputs: ['Ativo sintético', 'Conta Demo/Real', 'Growth Rate (%)', 'Stake', 'Take Profit / alvo de ticks'],
    outputs: ['Gráfico em tempo real', 'Probabilidade de sobrevivência First-Passage', 'Arena Virtual e Log de Operações'],
    strategies: ['Operar Accumulators apenas em regime lateral (baixa volatilidade)', 'Sair com alvo conservador de ticks antes do decaimento exponencial de sobrevivência'],
    nextRecommendedRoutes: ['/volatility-analysis', '/backtesting', '/deriv-trader-multipliers'],
    calibrationPlaybook:
      'Growth Rate menor (1% a 2%) oferece barreiras mais largas e maior sobrevivência; defina Take Profit curto (5 a 12 ticks) e só ative quando a Análise de Volatilidade marcar regime LOW/lateral.',
    scriptedTours: [
      {
        id: 'tour-accumulators',
        title: 'Calibrar Accumulators com Proteção de Barreira',
        subtitle: 'Ajuste Growth Rate, alvo de ticks e leitura do gráfico sem expor a banca.',
        route: '/deriv-trader-accumulators',
        estimatedMinutes: 2,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'accumulators-header',
            rotaOuAba: '/deriv-trader-accumulators',
            titulo: '1. Selecionar Ativo e Conta Demo',
            descricao: 'Escolha o índice sintético e garanta conta Demo durante a calibragem do Growth Rate.',
            dicaCalibracao: 'Prefira índices com menor volatilidade instantânea (ex.: R_10 ou R_25) para barreiras mais previsíveis.',
          },
          {
            alvoId: 'accumulators-chart',
            rotaOuAba: '/deriv-trader-accumulators',
            titulo: '2. Observar Proximidade das Barreiras no Gráfico',
            descricao: 'Acompanhe o comportamento do preço em relação ao canal superior/inferior do Accumulator.',
            dicaCalibracao: 'Use Growth Rate de 1%–2% e Take Profit curto; nunca deixe correr indefinidamente pois a sobrevivência cai exponencialmente.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'accumulators-header',
        label: 'Seleção de Ativo e Conta',
        description: 'Escolha o índice sintético, verifique a conexão Deriv e alterne entre Demo e Real.',
        howToCalibrate: 'Comece em Demo com índices de menor volatilidade e Growth Rate 1%–2%.',
      },
      {
        alvoId: 'accumulators-chart',
        label: 'Gráfico em Tempo Real',
        description: 'Acompanhe o comportamento do preço em relação às barreiras do Accumulator.',
        howToCalibrate: 'Evite entrar logo após velas de expansão brusca (volatilidade alta).',
      },
    ],
    quickSuggestions: [
      { theme: 'metricas', label: 'Como funciona a sobrevivência bilateral?', prompt: 'Explique a matemática da probabilidade de sobrevivência (First-Passage) nos Accumulators e por que ela cai rápido com muitos ticks.' },
      { theme: 'estrategias', label: 'Melhor regime para Accumulators', prompt: 'Em qual regime de volatilidade devo operar Accumulators e qual Growth Rate escolher?' },
      { theme: 'risco', label: 'Gestão de stake em Accumulators', prompt: 'Como definir stake e alvo de ticks para evitar que um único toque na barreira apague vários ganhos?' },
    ],
  },
  {
    route: '/deriv-trader-multipliers',
    section: 'Laboratórios Deriv',
    title: 'Deriv Multipliers',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Laboratório para contratos Multipliers (MULTUP / MULTDOWN) com Stop Loss, Take Profit, Trailing Stop ativo baseado em ATR, cooldown por fechamento de vela e cálculo de custo realista de comissão (0,15%).',
    inputs: ['Ativo', 'Conta Demo/Real', 'Multiplicador', 'Stake', 'Stop Loss / Take Profit', 'Painel de Indicadores e Piloto'],
    outputs: ['Gráfico com anotações de entrada', 'Painel técnico de indicadores', 'Log de contratos e trailing stop ativo'],
    strategies: ['Seguidor de tendência e rompimento (trending_bull, trending_bear, breakout)', 'Proteção com Stop Loss fixo e Trailing Stop ATR'],
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis', '/forex-lab', '/apex-hft-lab'],
    calibrationPlaybook:
      'Em mercados reais (Forex/Cripto) prefira multiplicadores moderados (x50 a x100 em Cripto, x100 a x200 em Forex) com Stop Loss folgado o suficiente para suportar 1.5× ATR(14) e Take Profit >= 1.8× Stop Loss para superar a comissão com folga.',
    scriptedTours: [
      {
        id: 'tour-multipliers',
        title: 'Calibrar Deriv Multipliers (ATR, Stop & Comissão)',
        subtitle: 'Configure multiplicador moderado, proteção ATR e relação risco/retorno positiva.',
        route: '/deriv-trader-multipliers',
        estimatedMinutes: 2,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'multipliers-header',
            rotaOuAba: '/deriv-trader-multipliers',
            titulo: '1. Escolher Ativo em Tendência e Conta Demo',
            descricao: 'Selecione um ativo com regime persistente (ex.: Forex/Ouro/Cripto em tendência) e valide na conta Demo.',
            dicaCalibracao: 'Multipliers rendem melhor em mercados direcionais (VR4 >= 1.15) e sofrem em mercados laterais por causa da comissão.',
          },
          {
            alvoId: 'multipliers-chart',
            rotaOuAba: '/deriv-trader-multipliers',
            titulo: '2. Calibrar Multiplicador, Stop Loss e Trailing ATR',
            descricao: 'Use o gráfico e os indicadores para ajustar Stop Loss fora do ruído de 1–2 velas.',
            dicaCalibracao: 'Regra prática: Take Profit >= 1.8× Stop Loss e multiplicador moderado para não levar stop-out no spread.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'multipliers-header',
        label: 'Ativo, Conexão e Conta',
        description: 'Selecione o ativo, confira a conexão Deriv e escolha Demo ou Real.',
        howToCalibrate: 'Use em ativos com tendência clara (VR4 >= 1.15); Cripto na Deriv opera nativamente via Multipliers.',
      },
      {
        alvoId: 'multipliers-chart',
        label: 'Gráfico e Indicadores',
        description: 'Visualize preço, velas e entradas executadas no Multiplier.',
        howToCalibrate: 'Configure Stop Loss acima de 1.5× ATR(14) para evitar violino por ruído.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Escolher multiplicador e Stop Loss', prompt: 'Como balancear o nível do multiplicador com Stop Loss e Trailing Stop ATR para evitar stop-out por ruído?' },
      { theme: 'risco', label: 'Impacto da comissão nos Multipliers', prompt: 'Como o custo de comissão afeta a expectativa matemática dos Multipliers em horizontes curtos vs médios?' },
    ],
  },
  {
    route: '/deriv-trader-reset',
    section: 'Laboratórios Deriv',
    title: 'Deriv Reset',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Laboratório para contratos Reset Call / Reset Put. Usa 4 confirmações independentes (RSI, EMA, histograma MACD e fechamento da vela), trava de posição aberta única, limite de perdas consecutivas e Martingale desativado por padrão.',
    inputs: ['Ativo', 'Stake', 'ADX mínimo (padrão 20)', 'Mínimo de confirmações independentes', 'Trava de perdas consecutivas'],
    outputs: ['Sinais Reset Call/Put', 'Status das 4 confirmações independentes', 'Histórico de operações'],
    strategies: ['Entradas em continuidade com confluência independente sem martingale'],
    nextRecommendedRoutes: ['/backtesting', '/deriv-trader-multipliers'],
    calibrationPlaybook:
      'Exija ao menos 3 ou 4 confirmações independentes, ADX >= 22 para filtrar mercado lateral, limite de 2–3 perdas seguidas e mantenha Martingale DESLIGADO.',
    tips: [
      {
        alvoId: 'reset-header',
        label: 'Ativo, Conexão e Conta Reset',
        description: 'Selecione o ativo, confira a conexão Deriv e alterne entre conta Demo e Real.',
        howToCalibrate: 'Mantenha ADX >= 22 e Martingale desligado.',
      },
      {
        alvoId: 'reset-chart',
        label: 'Gráfico em Tempo Real',
        description: 'Acompanhe o preço e as entradas de Reset Call/Put.',
        howToCalibrate: 'Prefira movimentos direcionais limpos onde o ponto de reset trabalha a favor da tendência.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Como funcionam as 4 confirmações?', prompt: 'Explique as 4 confirmações independentes (RSI, EMA, MACD e vela) no Deriv Reset e por que o Martingale vem desligado.' },
      { theme: 'risco', label: 'Ajustar limite de perdas', prompt: 'Como configurar o limite de perdas consecutivas e o ADX mínimo no Deriv Reset?' },
    ],
  },
  {
    route: '/deriv-trader-digits',
    section: 'Laboratórios Deriv',
    title: 'Deriv Digits (Suíte Completa Fases 1–4)',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Suíte estatística completa de contratos de último dígito (Differs, Matches, Over/Under, Even/Odd) com Auditoria Histórica em Web Worker (Historian), validação OOS + Holm-Bonferroni + Teste Controle/Placebo, aprovação válida por 10 minutos a partir do endEpoch (com recalibração sem cache), entrada G0 dinâmica com payout real, recuperação condicional em Demo (desligada por padrão em G0 dinâmica, meta fixa em USD, Matches excluído e exposição máxima exibida antes de iniciar), trava rígida sem G1+ em Conta Real, Arena multi-horizonte, Pulso Adaptativo, Trailing Profit Lock, Monte Carlo e exportação de relatório de estudo CSV/Markdown.',
    inputs: [
      'Ativo sintético (1HZ10V, 1HZ25V, 1HZ50V, 1HZ75V, 1HZ100V, R_100)',
      'Conta (Demo ou Real — Real tem trava estrita sem G1+ e política de servidor maxStakeUsd/dailyLossLimitUsd)',
      'Perfil/Modo de direção (Historian Dinâmico G0, Par/Ímpar, Over/Under, Differs, Matches)',
      'Stake base (>= $0.35), Stop-Loss, Meta de Lucro, Trailing Profit Lock e Modo de Recuperação (em Demo)',
      'Configuração do Historian (sensibilidade, buckets de contrato, teto de house edge, recalibração sem cache)',
    ],
    outputs: [
      'Distribuição observada dos dígitos 0–9 e eficiência do stake',
      'Relatório do Historian (hipóteses aprovadas por Holm-Bonferroni, OOS, modelo Markov de 1ª ordem, status e validade de 10 min a partir de report.endEpoch)',
      'Prévia da escada de recuperação e exposição máxima em USD antes de iniciar',
      'Placar da Arena multi-horizonte por tick, Pulso Adaptativo, Simulação Monte Carlo e Exportação CSV/Markdown',
    ],
    strategies: [
      'Auditar ticks frescos no Historian (Web Worker) antes de operar — nunca operar com aprovação expirada (>10 min desde endEpoch)',
      'Usar payout real do contrato enviado na G0 para calcular a meta do ciclo (sem misturar payout de Par/Ímpar)',
      'Manter recuperação desligada por padrão em G0 dinâmica; em Demo só ligar após revisar a exposição máxima em USD (Matches excluído)',
      'Respeitar a trava absoluta de Conta Real (sem G1+ / sem escalada de Martingale) e limites do gateway de servidor',
    ],
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis', '/audit-log'],
    calibrationPlaybook:
      '1) Comece sempre em Demo e rode a Auditoria do Historian (validade de 10 min contada a partir do último tick auditado, report.endEpoch; ao expirar, clique em "Recalibrar" para baixar ticks novos sem cache). 2) Na G0 dinâmica, a meta usa o payout real do contrato enviado e a recuperação fica desligada por padrão; se ativar em Demo, confira a exposição máxima em USD antes de iniciar (Matches nunca entra em recuperação). 3) Em Conta Real, a trava bloqueia qualquer G1+ — opere apenas com stake conservador dentro do limite diário e Trailing Profit Lock ativo.',
    controls: [
      {
        name: 'Cabeçalho de Ativo, Conta e Segurança',
        alvoId: 'digits-header',
        whatItDoes: 'Seleciona índice sintético (1HZ10V–1HZ100V, R_100), alterna Demo/Real e exibe status de conexão e trava de Conta Real.',
        howToCalibrate: 'Valide em Demo antes de qualquer teste Real; lembre-se de que em Conta Real G1+ é bloqueado por arquitetura.',
      },
      {
        name: 'Auditoria Histórica (Historian & Recalibrar)',
        alvoId: 'digits-historian',
        whatItDoes: 'Executa em Web Worker o teste de 33+ hipóteses + Markov de 1ª ordem com Holm-Bonferroni, OOS e teste placebo. A aprovação vale 10 min a partir de report.endEpoch e exibe motivo + botão "Recalibrar" (sem cache) ao expirar ou invalidar.',
        howToCalibrate: 'Mantenha house edge controlado e só habilite operação guiada quando houver aprovação válida e dentro dos 10 minutos.',
      },
      {
        name: 'Gestor de Stake, Recuperação Dinâmica & Exposição',
        alvoId: 'digits-recovery',
        whatItDoes: 'Calcula a meta do ciclo pelo payout real do contrato G0, desliga recuperação por padrão em G0 dinâmica na Demo, exclui Matches da recuperação e mostra a escada e exposição máxima em USD antes de iniciar.',
        howToCalibrate: 'Use stake base baixo ($0.35–$1.00), Trailing Profit Lock ativo e nunca ultrapasse 2%–5% da banca na exposição máxima.',
      },
      {
        name: 'Arena, Monte Carlo & Relatório de Estudo',
        alvoId: 'digits-controls',
        whatItDoes: 'Acompanha placar multi-horizonte da Arena tick a tick, roda simulação Monte Carlo do risco de ruína e exporta toda a sessão em CSV ou Markdown.',
        howToCalibrate: 'Exporte o relatório de estudo ao final da sessão para comparar EV teórico vs. resultado realizado.',
      },
    ],
    scriptedTours: [
      {
        id: 'tour-deriv-digits-v6',
        title: 'Calibração Segura do Deriv Digits (Fases 1–4)',
        subtitle: 'Como auditar ticks no Historian, respeitar os 10 min de validade e controlar a exposição.',
        route: '/deriv-trader-digits',
        estimatedMinutes: 3,
        level: 'Calibração',
        steps: [
          {
            alvoId: 'digits-header',
            rotaOuAba: '/deriv-trader-digits',
            titulo: '1. Escolha o Ativo Sintético e a Conta Demo',
            descricao: 'Selecione o índice de ticks (ex.: 1HZ10V ou 1HZ100V) e garanta que está em Demo durante estudos e calibrações.',
            dicaCalibracao: 'Em Conta Real, a trava do sistema impede qualquer G1+ (recuperação escalonada).',
          },
          {
            alvoId: 'digits-historian',
            rotaOuAba: '/deriv-trader-digits',
            titulo: '2. Auditar Ticks no Historian (Validade 10 min)',
            descricao: 'Rode a auditoria estatística (Holm + OOS + Markov). A validade de 10 minutos conta a partir do último tick auditado (endEpoch).',
            dicaCalibracao: 'Se expirar ou for invalidada, use "Recalibrar" para baixar ticks frescos ignorando cache.',
          },
          {
            alvoId: 'digits-recovery',
            rotaOuAba: '/deriv-trader-digits',
            titulo: '3. Revisar Payout Real da G0 e Exposição Máxima',
            descricao: 'Em G0 dinâmica, a meta usa o payout real do contrato enviado e a recuperação inicia desligada na Demo; Matches fica sempre fora da recuperação.',
            dicaCalibracao: 'Confira sempre a exposição máxima em USD e ative o Trailing Profit Lock antes de iniciar.',
          },
        ],
      },
    ],
    tips: [
      {
        alvoId: 'digits-header',
        label: 'Ativo, Conta e Trava Real',
        description: 'Selecione o índice sintético de ticks e alterne entre Demo e Real (Conta Real bloqueia G1+).',
        howToCalibrate: 'Use Demo para estudos com Historian e recuperação; em Real opere apenas G0 sem escalada.',
      },
      {
        alvoId: 'digits-historian',
        label: 'Historian & Validade 10 min',
        description: 'Auditoria estatística em Web Worker válida por 10 minutos desde o último tick (endEpoch), com recalibração sem cache.',
        howToCalibrate: 'Nunca opere com aprovação expirada; clique em Recalibrar para baixar ticks novos.',
      },
      {
        alvoId: 'digits-recovery',
        label: 'Recuperação Dinâmica & Exposição',
        description: 'Meta pelo payout real da G0, recuperação desligada por padrão em G0 dinâmica (Demo), Matches excluído e exposição máxima visível.',
        howToCalibrate: 'Valide a exposição máxima em USD na prévia antes de ligar o ciclo.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Como funcionam as Fases 1 a 4 do Digits?', prompt: 'Explique passo a passo como funcionam o Historian (validade 10 min desde endEpoch), a recuperação dinâmica na G0, a exclusão de Matches e a trava de Conta Real no Deriv Digits.' },
      { theme: 'risco', label: 'Por que Matches é excluído da recuperação?', prompt: 'Por que a recuperação dinâmica exclui contratos Matches, como a meta fixa em USD usa o payout real da G0 e por que a Conta Real trava G1+?' },
      { theme: 'metricas', label: 'Interpretar Arena e Monte Carlo', prompt: 'Como ler o placar da Arena, o Pulso Adaptativo, o Trailing Profit Lock e a simulação Monte Carlo no Deriv Digits?' },
    ],
  },
  {
    route: '/volatility-analysis',
    section: 'Laboratórios Deriv',
    title: 'Análise de Volatilidade',
    stage: 'Pesquisa Estatística',
    purpose:
      'Diagnóstico de regime de volatilidade (LOW, NORMAL, HIGH), projeções estocásticas (GBM + Mean Reversion) sem inflação contrarian de acurácia, backtest estocástico com estabilidade por blocos e Master Autopilot com Kelly.',
    inputs: ['Ativo Deriv', 'Horizontes de projeção', 'Parâmetros de backtest e limiares'],
    outputs: ['Regime de volatilidade atual', 'Sinal mais forte (sem inversão artificial)', 'Estabilidade por blocos do backtest'],
    strategies: ['Usar o regime de volatilidade para escolher o contrato compatível (Accumulators em ranging/LOW, Multipliers em trending/breakout)'],
    nextRecommendedRoutes: ['/deriv-trader-accumulators', '/deriv-trader-multipliers', '/apex-hft-lab', '/backtesting'],
    calibrationPlaybook:
      'Use esta tela como bússola de regime: Volatilidade LOW → considere Accumulators com Growth Rate baixo; Volatilidade NORMAL/HIGH direcional → Multipliers com Stop ATR ou Apex HFT; estabilidade por blocos inconsistente → fique fora (HOLD).',
    tips: [
      {
        alvoId: 'volatility-chart',
        label: 'Gráfico de Mercado & Volatilidade',
        description: 'Analise a ação de preço junto às projeções estocásticas e regime de volatilidade.',
        howToCalibrate: 'Compare a estabilidade por blocos antes de confiar em qualquer projeção isolada.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Escolher contrato pelo regime', prompt: 'Como usar o regime de volatilidade (LOW/NORMAL/HIGH) desta tela para decidir entre Accumulators, Multipliers ou ficar fora (HOLD)?' },
      { theme: 'metricas', label: 'Ler estabilidade por blocos', prompt: 'Como interpretar os resultados por bloco e a acurácia real na Análise de Volatilidade?' },
    ],
  },
  {
    route: '/deriv-trader-v2',
    section: 'Laboratórios Deriv',
    title: 'Deriv Trader 2.5',
    stage: 'Execução Deriv & Quant',
    purpose: 'Terminal Deriv Rise/Fall assistido por conselho técnico e IA, integrado à conexão OTP/Secrets.',
    inputs: ['Ativo', 'Duração', 'Stake', 'Conselho/Piloto'],
    outputs: ['Gráfico ao vivo', 'Sinais e log de operações'],
    strategies: ['Rise/Fall direcional com filtro de tendência e gestão de banca'],
    nextRecommendedRoutes: ['/apex-hft-lab', '/backtesting', '/volatility-analysis'],
    calibrationPlaybook:
      'Calibre o breakeven: para payout de 85%, você precisa acertar > 54,1% de forma consistente. Use prazos >= 10 ticks em sintéticos ou >= 15m em Forex e valide sempre em Demo.',
    tips: [
      {
        alvoId: 'trader-v2-header',
        label: 'Seleção de Ativo e Conta V2.5',
        description: 'Escolha o ativo, verifique a conexão Deriv e selecione Demo ou Real.',
        howToCalibrate: 'Opere em conta Demo até confirmar taxa de acerto acima do breakeven do payout.',
      },
      {
        alvoId: 'trader-v2-chart',
        label: 'Gráfico e Painel Técnico',
        description: 'Visualize preço, indicadores do conselho e marcações das operações.',
        howToCalibrate: 'Evite entradas quando os indicadores do conselho estiverem divergentes.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Boas práticas em Rise/Fall', prompt: 'Qual taxa de acerto mínima (breakeven) preciso em Rise/Fall para ter EV positivo na Deriv?' },
    ],
  },
  {
    route: '/analysis',
    section: 'Principal & Finanças',
    title: 'Análise de Despesas',
    stage: 'Gestão Patrimonial',
    purpose: 'Detalhamento visual dos gastos por categoria no mês corrente e tabela completa de transações filtrável.',
    inputs: ['Transações sincronizadas da planilha'],
    outputs: ['Gráfico de despesas por categoria', 'Tabela de extrato com valores e datas'],
    strategies: ['Identificar categorias vilãs do orçamento para aumentar a taxa de poupança'],
    nextRecommendedRoutes: ['/budget', '/goals', '/'],
    calibrationPlaybook: 'Revise semanalmente as 3 maiores categorias de gasto e transforme o valor economizado em meta de aporte mensal.',
    tips: [
      {
        alvoId: 'analysis-add-cta',
        label: 'Lançar via Ajuda IA (Voz/Texto)',
        description: 'Abre a Ajuda IA Claritas para registrar novas receitas, despesas ou ajustar limites por voz ou texto.',
        howToCalibrate: 'Sempre informe valor e categoria na mesma frase para manter o gráfico fiel.',
      },
      {
        alvoId: 'analysis-chart',
        label: 'Gastos por Categoria',
        description: 'Distribuição proporcional das suas despesas no ciclo atual.',
        howToCalibrate: 'Busque manter gastos essenciais até 50% e estilo de vida até 30% da renda.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Como registrar uma nova despesa?', prompt: 'Explique como adicionar e categorizar receitas e despesas para aparecerem corretamente aqui na Análise.' },
      { theme: 'metricas', label: 'Como reduzir gastos fixos?', prompt: 'Como analisar minha distribuição de despesas para liberar mais caixa para metas e investimentos?' },
    ],
  },
  {
    route: '/budget',
    section: 'Principal & Finanças',
    title: 'Orçamento Mensal',
    stage: 'Gestão Patrimonial',
    purpose: 'Definição e acompanhamento de limites mensais de gastos por categoria.',
    inputs: ['Tetos de orçamento por categoria', 'Despesas lançadas'],
    outputs: ['Percentual consumido por categoria', 'Alertas de estouro de teto'],
    strategies: ['Regra 50/30/20 ou orçamento base zero para proteger aportes'],
    nextRecommendedRoutes: ['/analysis', '/goals'],
    calibrationPlaybook: 'Defina tetos realistas com 10% de margem de segurança nas categorias variáveis e revise todo dia 1º.',
    tips: [
      {
        alvoId: 'budget-overview',
        label: 'Limites por Categoria',
        description: 'Acompanhe o consumo mensal por categoria e ajuste seus tetos de gastos.',
        howToCalibrate: 'Quando uma categoria atingir 80% antes do dia 20, freie despesas discricionárias.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Como estruturar meu orçamento?', prompt: 'Sugira uma divisão prática de orçamento mensal integrando reserva de emergência, metas e capital de investimento.' },
    ],
  },
  {
    route: '/goals',
    section: 'Principal & Finanças',
    title: 'Metas Financeiras',
    stage: 'Gestão Patrimonial',
    purpose: 'Criação e acompanhamento de objetivos patrimoniais (reserva de emergência, aportes, compras planejadas).',
    inputs: ['Nome da meta', 'Valor alvo', 'Valor acumulado', 'Prazo'],
    outputs: ['Progresso percentual de cada meta', 'Valor restante'],
    strategies: ['Priorizar reserva de liquidez antes de alocar em estratégias de alta volatilidade'],
    nextRecommendedRoutes: ['/budget', '/'],
    calibrationPlaybook: 'Crie primeiro a meta "Reserva de Emergência (6 meses de custo fixo)" antes de metas de capital de risco.',
    tips: [
      {
        alvoId: 'goals-add-btn',
        label: 'Nova Meta',
        description: 'Crie um novo objetivo financeiro com valor alvo e acompanhamento.',
        howToCalibrate: 'Defina prazo realista e aporte mensal automático.',
      },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Ordem ideal de metas financeiras', prompt: 'Qual ordem de prioridades devo seguir ao criar minhas metas (reserva, renda fixa, estratégias quant)?' },
    ],
  },
  {
    route: '/portfolio',
    section: 'Principal & Finanças',
    title: 'Portfólio de Posições',
    stage: 'Execução Deriv & Quant',
    purpose: 'Snapshot consolidado local de contratos pendentes registrados nos laboratórios Deriv sem abrir novas conexões WebSocket.',
    inputs: ['Logs locais de operações pendentes'],
    outputs: ['Lista unificada de contratos abertos'],
    strategies: ['Monitorar exposição agregada entre múltiplos laboratórios'],
    nextRecommendedRoutes: ['/apex-hft-lab', '/deriv-trader-multipliers', '/audit-log'],
    calibrationPlaybook: 'Garanta que a soma das exposições abertas entre todos os laboratórios nunca ultrapasse 10%–25% da banca total.',
    tips: [
      {
        alvoId: 'portfolio-positions',
        label: 'Posições Abertas Consolidadas',
        description: 'Visualize contratos pendentes registrados nos laboratórios Deriv locais.',
        howToCalibrate: 'Evite manter contratos correlacionados abertos ao mesmo tempo em laboratórios diferentes.',
      },
    ],
    quickSuggestions: [
      { theme: 'risco', label: 'Controlar exposição total aberta', prompt: 'Como monitorar minha exposição simultânea no Portfólio para evitar concentração de risco entre laboratórios?' },
    ],
  },
  {
    route: '/settings',
    section: 'Sistema & Governança',
    title: 'Configurações',
    stage: 'Governança & Infraestrutura',
    purpose: 'Central de integrações e preferências dividida em 3 abas: Integrações & IA (chaves Gemini, NVIDIA NIM, Ollama, Deriv), Planilha & Backup (GAS, Google Drive, histórico de versões) e Aparência (temas e tipografia).',
    inputs: ['URL GAS', 'Testes de conexão NVIDIA/Gemini/Ollama/Deriv', 'Seleção de tema e fonte'],
    outputs: ['Status das integrações', 'Preferências salvas'],
    strategies: ['Manter credenciais sensíveis nos Secrets do servidor e validar conexões antes de operar'],
    nextRecommendedRoutes: ['/status', '/apex-hft-lab', '/backtesting'],
    calibrationPlaybook: 'Valide sempre a conexão Deriv (Demo antes de Real) e o status da planilha GAS nesta página antes de iniciar sessões longas.',
    tips: [
      {
        alvoId: 'settings-tabs',
        label: 'Abas de Configuração',
        description: 'Alterne entre Integrações & IA, Planilha & Backup e Aparência.',
        howToCalibrate: 'Teste as integrações na primeira aba e faça backup periódico na segunda.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Testar minha conexão Deriv e IA', prompt: 'Me mostre como validar se minhas integrações de IA e Deriv estão funcionando corretamente em Configurações.' },
    ],
  },
  {
    route: '/hf-strike-zone',
    section: 'Legado & Experimental',
    title: 'HF Strike Zone',
    stage: 'Laboratórios Legados',
    purpose: 'Laboratório experimental de alta frequência com detector de passeio aleatório via Variance Ratio VR(k=4) e probabilidade GBM analítica fechada com filtro |driftZScore| >= 1.96.',
    inputs: ['Ativo Deriv', 'Velas e ticks em tempo real'],
    outputs: ['Sinal de alta frequência filtrado por Variance Ratio e significância de drift'],
    strategies: ['Filtrar ativos puramente aleatórios antes de avaliar momentum curto'],
    nextRecommendedRoutes: ['/apex-hft-lab', '/backtesting', '/volatility-analysis'],
    calibrationPlaybook: 'Para operação HFT completa e multi-ativo com OOS e Modo Cirúrgico, prefira o Apex HFT Desk v8.2.',
    tips: [],
    quickSuggestions: [
      { theme: 'metricas', label: 'O que é Variance Ratio e driftZScore?', prompt: 'Explique como o Variance Ratio VR(k=4) e o filtro |driftZScore| >= 1.96 evitam entradas em ruído aleatório.' },
    ],
  },
  {
    route: '/audit-log',
    section: 'Sistema & Governança',
    title: 'Auditoria',
    stage: 'Governança & Infraestrutura',
    purpose: 'Registro histórico auditável de operações, eventos e exportação de logs.',
    inputs: ['Filtros de período e tipo de registro'],
    outputs: ['Trilha auditável de decisões e execuções'],
    strategies: ['Revisão periódica de disciplina operacional e aderência ao plano de risco'],
    nextRecommendedRoutes: ['/apex-hft-lab', '/backtesting', '/status'],
    calibrationPlaybook: 'Audite ao final da semana: compare taxa de acerto real, drawdown máximo e aderência aos stops.',
    tips: [
      {
        alvoId: 'audit-tabs',
        label: 'Abas de Versão de Logs',
        description: 'Alterne entre Trader V1, Trader V2.5, Trader V3 e Preditivo.',
        howToCalibrate: 'Selecione o laboratório correspondente ao período que deseja revisar.',
      },
      {
        alvoId: 'audit-filters',
        label: 'Filtros de Auditoria',
        description: 'Filtre o histórico por período, ativo e resultado (Won/Lost/Pending).',
        howToCalibrate: 'Filtre por "Lost" para identificar padrões recorrentes de erro ou horários ruins.',
      },
    ],
    quickSuggestions: [
      { theme: 'risco', label: 'Como fazer revisão pós-sessão?', prompt: 'Quais métricas devo auditar após uma sessão de trading para verificar se segui o plano estatístico?' },
    ],
  },
  {
    route: '/status',
    section: 'Sistema & Governança',
    title: 'Status do Sistema',
    stage: 'Governança & Infraestrutura',
    purpose: 'Diagnóstico operacional dos serviços conectados (Deriv, IA, Ollama, planilha GAS) e matriz de prontidão dos laboratórios.',
    inputs: ['Verificações de saúde'],
    outputs: ['Estado de conectividade dos módulos e matriz de prontidão'],
    strategies: ['Checar integridade da infraestrutura antes de iniciar pesquisa ou execução'],
    nextRecommendedRoutes: ['/settings', '/apex-hft-lab', '/'],
    calibrationPlaybook: 'Confira latência e conexão verde antes de ligar qualquer piloto automático.',
    tips: [
      {
        alvoId: 'status-services',
        label: 'Diagnóstico de Serviços',
        description: 'Verifique a saúde da Deriv, IA (Gemini / NVIDIA NIM), Ollama e Google Sheets.',
        howToCalibrate: 'Se algum serviço falhar, ajuste a configuração na página Configurações.',
      },
      {
        alvoId: 'status-lab-readiness',
        label: 'Prontidão dos Laboratórios',
        description: 'Matriz auditada indicando quais laboratórios estão prontos para pesquisa, Demo ou estudo.',
        howToCalibrate: 'Use esta matriz para escolher os laboratórios oficialmente recomendados.',
      },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Diagnosticar falha de conexão', prompt: 'Como verificar o que está desconectado e resolver problemas de conexão na Deriv ou Planilha?' },
    ],
  },
  {
    route: '/help',
    section: 'Sistema & Governança',
    title: 'Central de Ajuda & Histórico v6.0',
    stage: 'Governança & Infraestrutura',
    purpose:
      'Manual de referência pesquisável do Claritas v6.0, cobrindo Principal & Finanças, Ajuda IA Unificada com conversa natural sem mãos (pausa de 2s), Suíte Quant, Laboratórios Deriv (incluindo Deriv Digits Fases 1–4) e histórico completo de versões (Changelog).',
    inputs: ['Busca por tópico, abas de categoria e leitura do histórico v6.0'],
    outputs: ['Guias interativos, FAQ e Changelog completo até v6.0'],
    strategies: ['Use a Central de Ajuda para consulta detalhada e a Ajuda IA flutuante (voz/texto) para ação imediata em qualquer tela'],
    nextRecommendedRoutes: ['/', '/deriv-trader-digits', '/apex-hft-lab', '/backtesting'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Novidades do Claritas v6.0', prompt: 'Resuma todas as novidades da versão v6.0 do Claritas (Ajuda IA unificada com voz sem mãos, Deriv Digits Fases 1–4 e redesign de Principal & Finanças).' },
    ],
  },
  {
    route: '/ai-quant-terminal',
    section: 'Arquivo & Legado',
    title: 'Terminal Quant V1 (Arquivo)',
    stage: 'Pesquisa Estatística',
    purpose: 'Primeira geração do terminal quantitativo com conselho de sinais e análise técnica histórica. Mantido para referência; para uso atual prefira Crypto Lab V4 ou Apex HFT Desk.',
    inputs: ['Ativo', 'Timeframe', 'Parâmetros técnicos V1'],
    outputs: ['Sinais técnicos e histórico do terminal V1'],
    strategies: ['Referência histórica; migre validações reais para Backtesting e Apex HFT Desk'],
    nextRecommendedRoutes: ['/ai-quant-terminal-v4', '/apex-hft-lab', '/backtesting'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Qual versão usar hoje?', prompt: 'Qual a diferença entre este Terminal Quant V1 arquivado e o Crypto Lab V4 / Apex HFT Desk atuais?' },
    ],
  },
  {
    route: '/ai-quant-terminal-v2',
    section: 'Arquivo & Legado',
    title: 'Quant Radar V2 (Arquivo)',
    stage: 'Pesquisa Estatística',
    purpose: 'Segunda geração do radar quantitativo multi-ativo. Substituído pelo Quant Radar V3 e Crypto Lab V4.',
    inputs: ['Seleção de ativos e filtros V2'],
    outputs: ['Radar de sinais V2'],
    strategies: ['Usar apenas para comparação histórica; prefira Quant Radar V3 ou Crypto Lab V4'],
    nextRecommendedRoutes: ['/ai-quant-terminal-v3', '/ai-quant-terminal-v4'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Diferença para o V3 e V4', prompt: 'O que evoluiu do Quant Radar V2 para o Quant Radar V3 e Crypto Lab V4?' },
    ],
  },
  {
    route: '/deriv-trader',
    section: 'Arquivo & Legado',
    title: 'Deriv Trader V1 (Arquivo)',
    stage: 'Execução Deriv & Quant',
    purpose: 'Fundação cognitiva original do conselho de 22 robôs analistas com Arena Virtual e AssetProfileV1. Mantido para referência; prefira Deriv Trader 2.5 ou Apex HFT Desk.',
    inputs: ['Ativo Deriv', 'Stake', 'Duração', 'Auditoria Cognitiva'],
    outputs: ['Consenso dos 22 robôs, Arena Virtual e logs V1'],
    strategies: ['Referência arquitetural; utilize Deriv Trader 2.5 ou Apex HFT Desk para operações atuais'],
    nextRecommendedRoutes: ['/deriv-trader-v2', '/apex-hft-lab'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Como funciona o V1?', prompt: 'Explique a arquitetura do Deriv Trader V1 e quando devo usar o V2.5 ou Apex HFT Desk em vez dele.' },
    ],
  },
  {
    route: '/deriv-trader-v3',
    section: 'Arquivo & Legado',
    title: 'Deriv Trader 3.0 Lab (Arquivo)',
    stage: 'Execução Deriv & Quant',
    purpose: 'Laboratório experimental com detecção hierárquica de regime (Macro/Meso/Micro). Consolidado na suíte atual.',
    inputs: ['Ativo', 'Parâmetros hierárquicos Macro/Meso/Micro'],
    outputs: ['Leitura de regime em 3 camadas e consenso experimental'],
    strategies: ['Uso experimental/histórico; prefira Apex Omni-Desk v10 ou Apex HFT Desk'],
    nextRecommendedRoutes: ['/apex-omni-desk-v10', '/apex-hft-lab'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Regime Macro/Meso/Micro', prompt: 'Como funciona a detecção de regime em 3 níveis (Macro, Meso e Micro) no Trader 3.0 Lab?' },
    ],
  },
  {
    route: '/trader',
    section: 'Arquivo & Legado',
    title: 'Plataformas Futuras (Arquivo)',
    stage: 'Execução Deriv & Quant',
    purpose: 'Hub legado de acesso a experimentos de trading. Use o menu lateral organizado por Suíte Quant Oficial e Laboratórios Deriv.',
    inputs: ['Navegação entre módulos'],
    outputs: ['Atalhos para laboratórios'],
    strategies: ['Preferir a navegação principal para acessar as suítes oficiais'],
    nextRecommendedRoutes: ['/', '/apex-hft-lab', '/deriv-trader-digits'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Qual laboratório escolher?', prompt: 'Qual laboratório devo escolher hoje de acordo com o mercado aberto agora na Deriv?' },
    ],
  },
  {
    route: '/admin',
    section: 'Sistema & Governança',
    title: 'Admin & Planilha',
    stage: 'Governança & Infraestrutura',
    purpose: 'Painel administrativo de usuários, permissões e inicialização da estrutura da Planilha Google (GAS).',
    inputs: ['Gestão de aprovações e script GAS'],
    outputs: ['Usuários aprovados e logs administrativos'],
    strategies: ['Manter controle de acesso rigoroso e backups regulares'],
    nextRecommendedRoutes: ['/settings', '/status'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Como administrar acessos e planilha?', prompt: 'Explique como gerenciar usuários e manter a planilha Google sincronizada com segurança.' },
    ],
  },
  {
    route: '/profile',
    section: 'Sistema & Governança',
    title: 'Perfil do Usuário',
    stage: 'Governança & Infraestrutura',
    purpose: 'Gerenciamento de dados pessoais de exibição, segurança de senha e preferências da conta.',
    inputs: ['Nome, avatar e senha'],
    outputs: ['Perfil atualizado'],
    strategies: ['Manter senha forte e bloqueio por inatividade configurado'],
    nextRecommendedRoutes: ['/settings', '/'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Atualizar segurança da conta', prompt: 'Quais cuidados de segurança devo manter no meu perfil do Claritas?' },
    ],
  },
];

/**
 * Jornadas roteirizadas multi-página (cross-route) disponíveis em qualquer tela do Claritas.
 */
export const CLARITAS_GLOBAL_JOURNEYS: ScriptedTourDefinition[] = [
  {
    id: 'journey-research-to-apex',
    title: 'Jornada Completa: Pesquisa → Backtest → Apex v8.2',
    subtitle: 'O fluxo profissional completo no Claritas sem pular etapas estatísticas.',
    route: '/forex-lab',
    estimatedMinutes: 5,
    level: 'Calibração',
    steps: [
      {
        alvoId: 'forex-download-deriv',
        rotaOuAba: '/forex-lab',
        titulo: 'Passo 1 · Coletar Dados Reais no Forex Lab',
        descricao: 'Baixe velas 1m oficiais da Deriv ou importe CSV/ZIP para estudar pares reais sem arriscar capital.',
        dicaCalibracao: 'Comece com EUR/USD, GBP/USD e USD/JPY em UTC oficial.',
      },
      {
        alvoId: 'backtest-run-btn',
        rotaOuAba: '/backtesting',
        titulo: 'Passo 2 · Validar com Holm & Monte Carlo',
        descricao: 'No Backtesting Estatístico, valide sobreviventes de Holm e simule o risco de ruína com Kelly Fracionado.',
        dicaCalibracao: 'Rejeite qualquer estratégia com risco de ruína > 1% ou 0 sobreviventes no OOS.',
      },
      {
        alvoId: 'apex-hft-radar',
        rotaOuAba: '/apex-hft-lab',
        titulo: 'Passo 3 · Calibrar Mercados Reais no Apex v8.2',
        descricao: 'Selecione o preset Mercados Reais, rode o estudo de 20.000 velas 1m e deixe ativos OOS negativos desarmados.',
        dicaCalibracao: 'Mantenha Modo Cirúrgico ON (Seca OFF, Rollover NY ON, Desarme OOS ON) e comece em Shadow Paper.',
      },
      {
        alvoId: 'apex-hft-master-report',
        rotaOuAba: '/apex-hft-lab',
        titulo: 'Passo 4 · Auditar com o Relatório Mestre',
        descricao: 'Exporte o Relatório Mestre JSON ao fim da sessão para conferir slippage, vetos e viabilidade real.',
        dicaCalibracao: 'Só avance para Demo Live após consistência comprovada em Shadow.',
      },
    ],
  },
  {
    id: 'journey-finance-to-risk',
    title: 'Jornada Patrimonial: Finanças → Banca Segura',
    subtitle: 'Conecte orçamento e metas à definição matemática da sua banca de risco.',
    route: '/',
    estimatedMinutes: 3,
    level: 'Iniciante',
    steps: [
      {
        alvoId: 'dashboard-kpis',
        rotaOuAba: '/',
        titulo: 'Passo 1 · Medir Margem Livre no Painel',
        descricao: 'Verifique seu Saldo Líquido e Taxa de Poupança no mês atual.',
        dicaCalibracao: 'Busque poupar >= 20% antes de separar capital para laboratórios.',
      },
      {
        alvoId: 'budget-overview',
        rotaOuAba: '/budget',
        titulo: 'Passo 2 · Travar Tetos no Orçamento',
        descricao: 'Garanta que seus custos fixos e variáveis estejam dentro dos tetos mensais.',
        dicaCalibracao: 'Proteja despesas essenciais para nunca operar sob pressão financeira.',
      },
      {
        alvoId: 'goals-add-btn',
        rotaOuAba: '/goals',
        titulo: 'Passo 3 · Blindar Reserva nas Metas',
        descricao: 'Mantenha a reserva de emergência como meta prioritária separada da banca quantitativa.',
        dicaCalibracao: 'Limite a banca de trading a no máximo 5%–10% do patrimônio líquido.',
      },
    ],
  },
];

export function findScreenCatalogItem(pathname: string): ClaritasScreenCatalogItem {
  const exact = CLARITAS_HELP_CATALOG.find((item) => item.route === pathname);
  if (exact) return exact;

  const prefix = CLARITAS_HELP_CATALOG.find(
    (item) => item.route !== '/' && pathname.startsWith(item.route)
  );
  if (prefix) return prefix;

  return {
    route: pathname || '/',
    section: 'Claritas',
    title: 'Área do Aplicativo',
    stage: 'Gestão Patrimonial',
    purpose: 'Módulo do Claritas integrado ao ecossistema de finanças pessoais e pesquisa quantitativa.',
    inputs: [],
    outputs: [],
    strategies: [],
    nextRecommendedRoutes: ['/', '/apex-hft-lab', '/backtesting', '/forex-lab'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Explicar esta tela', prompt: 'Explique o que posso fazer nesta tela e qual laboratório devo usar em seguida.' },
      { theme: 'estrategias', label: 'Fluxo de validação quant', prompt: 'Qual é o fluxo recomendado no Claritas para testar uma estratégia antes de operar?' },
    ],
  };
}

/**
 * Busca metadados de um alvo `data-tip` específico em todo o catálogo (incluindo layout global).
 */
export function findTipAnchorById(alvoId: string, pathname?: string): HelpTipAnchor | null {
  if (!alvoId) return null;
  if (pathname) {
    const current = findScreenCatalogItem(pathname);
    const localHit = current.tips.find((t) => t.alvoId === alvoId);
    if (localHit) return localHit;
  }
  for (const screen of CLARITAS_HELP_CATALOG) {
    const hit = screen.tips.find((t) => t.alvoId === alvoId);
    if (hit) return hit;
  }
  return GLOBAL_LAYOUT_TIPS.find((t) => t.alvoId === alvoId) || null;
}

/**
 * Retorna os roteiros passo a passo disponíveis para a tela atual + jornadas globais.
 */
export function getScriptedToursForRoute(pathname: string): {
  screenTours: ScriptedTourDefinition[];
  globalJourneys: ScriptedTourDefinition[];
} {
  const current = findScreenCatalogItem(pathname);
  const screenTours: ScriptedTourDefinition[] = [...(current.scriptedTours || [])];

  // Se a tela possui tips mas não tem roteiro manual dedicado, sintetiza automaticamente um Tour Completo da Tela!
  if (screenTours.length === 0 && current.tips.length > 0) {
    screenTours.push({
      id: `auto-tour-${current.route.replace(/\W+/g, '-') || 'home'}`,
      title: `Tour Guiado: ${current.title}`,
      subtitle: `Passo a passo pelos ${current.tips.length} principais controles desta tela e como calibrá-los.`,
      route: current.route,
      estimatedMinutes: Math.max(1, Math.ceil(current.tips.length * 0.6)),
      level: 'Iniciante',
      steps: current.tips.map((t, idx) => ({
        alvoId: t.alvoId,
        rotaOuAba: current.route,
        titulo: `${idx + 1}. ${t.label}`,
        descricao: t.description,
        dicaCalibracao: t.howToCalibrate || current.calibrationPlaybook,
      })),
    });
  }

  return {
    screenTours,
    globalJourneys: CLARITAS_GLOBAL_JOURNEYS,
  };
}

/**
 * Gera um resumo completo, estruturado e compacto de TODAS as telas, botões, funções e calibrações
 * do Claritas para o prompt de sistema da Ajuda IA.
 */
export function buildCatalogPromptDigest(currentPathname?: string): string {
  const lines: string[] = [
    'MAPA COMPLETO DO APLICATIVO CLARITAS (todas as páginas, botões, funções e calibrações reais — NUNCA invente rotas ou alvoId fora desta lista):',
  ];

  for (const item of CLARITAS_HELP_CATALOG) {
    const tipsText =
      item.tips.length > 0
        ? ` | data-tip: ${item.tips.map((t) => `${t.alvoId} (${t.label})`).join(', ')}`
        : '';
    const calibText = item.calibrationPlaybook ? ` | Calibração: ${item.calibrationPlaybook}` : '';
    lines.push(
      `- [${item.route}] ${item.title} (${item.section} · ${item.stage}): ${item.purpose}${calibText}${tipsText}`
    );
  }

  // Se soubermos a tela atual do usuário, inclui o detalhamento granular de variáveis, entradas, saídas, estratégias e controles!
  if (currentPathname) {
    const active = findScreenCatalogItem(currentPathname);
    lines.push('');
    lines.push(`DETALHAMENTO COMPLETO DA TELA ATUAL (${active.title} · ${active.route}):`);
    if (active.inputs.length > 0) {
      lines.push(`  • Variáveis e Entradas: ${active.inputs.join(' | ')}`);
    }
    if (active.outputs.length > 0) {
      lines.push(`  • Saídas e Painéis: ${active.outputs.join(' | ')}`);
    }
    if (active.strategies.length > 0) {
      lines.push(`  • Mecânicas e Boas Práticas: ${active.strategies.join(' | ')}`);
    }
    if (active.controls && active.controls.length > 0) {
      lines.push('  • Controles, Botões e Calibração:');
      for (const ctrl of active.controls) {
        const tipRef = ctrl.alvoId ? ` [data-tip="${ctrl.alvoId}"]` : '';
        lines.push(`    * ${ctrl.name}${tipRef}: ${ctrl.whatItDoes} | Como calibrar: ${ctrl.howToCalibrate}`);
      }
    }
  }

  lines.push(
    '- Alvos globais sempre presentes no layout: sidebar-nav (Menu lateral), header-theme-toggle (Tema Claro/Escuro), header-security-bar (Sincronização Nuvem e bloqueio), header-pwa-install (Instalar PWA).'
  );

  return lines.join('\n');
}
