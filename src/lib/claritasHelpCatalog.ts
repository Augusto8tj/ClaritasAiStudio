// /src/lib/claritasHelpCatalog.ts
// Catálogo real e auditado de todas as telas, laboratórios, indicadores, estratégias
// e alvos interativos (data-tip) do Claritas para a Ajuda IA Contextual e Tour Guiado.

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
  tips: HelpTipAnchor[];
  quickSuggestions: HelpQuickSuggestion[];
}

export const CLARITAS_HELP_CATALOG: ClaritasScreenCatalogItem[] = [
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
    nextRecommendedRoutes: ['/analysis', '/budget', '/backtesting', '/forex-lab'],
    tips: [
      { alvoId: 'dashboard-kpis', label: 'Indicadores Financeiros', description: 'Faixa com Saldo Líquido, Receitas, Despesas e Taxa de Poupança do mês.' },
      { alvoId: 'dashboard-quant-suite', label: 'Acesso à Suíte Quant', description: 'Atalhos diretos para Forex Lab, Crypto Lab V4, Quant Radar V3 e Backtesting Estatístico.' },
      { alvoId: 'dashboard-new-entry', label: 'Novo Lançamento', description: 'Abre o Chat Claritas para lançar receitas ou despesas em linguagem natural.' },
      { alvoId: 'dashboard-backtest-cta', label: 'Atalho Backtesting', description: 'Abre o motor determinístico de backtest e simulador de banca Monte Carlo.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Por onde começar no Claritas?', prompt: 'Explique o fluxo ideal no Claritas entre finanças pessoais, pesquisa estatística e laboratórios de trading.' },
      { theme: 'metricas', label: 'Interpretar taxa de poupança', prompt: 'Como interpretar os indicadores do Painel Executivo e definir quanto do meu saldo pode ir para capital de risco?' },
      { theme: 'risco', label: 'Separar reserva e trading', prompt: 'Como estruturar gestão de risco entre minhas metas financeiras e a banca usada nos laboratórios Deriv/Crypto?' },
    ],
  },
  {
    route: '/apex-hft-lab',
    section: 'Suíte Quant Oficial',
    title: 'Apex HFT Desk',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Suíte HFT proprietária multi-ativo do Claritas desenhada para consistência matemática em alta frequência. Monitora e opera até 8 ativos da Deriv simultaneamente em ticks ao vivo por meio de um pipeline determinístico de 4 camadas: (1) Gate Anti-Ruído por ativo via Variance Ratio VR(2/4/8), autocorrelação ρ1, entropia e Vol-of-Vol; (2) 2 estratégias ortogonais acopladas ao regime (Continuação de Impulso vs Snapback Reversivo); (3) gestão convexa Anti-Martingale até 1.6x, corte em perdas, trava de exposição simultânea <= 25% da banca e Trava High-Water-Mark (HWM 50%); (4) Shadow Paper multi-ativo, Demo Live e Replay Histórico em lote sobre 1.200 velas.',
    inputs: [
      'Radar Multi-Ativo: seleção livre de até 8 ativos Deriv, presets rápidos e chave individual Operar/Silenciar',
      'Limite de Posições Simultâneas (1 a 8) + Modo Shadow Paper vs Demo Live (bloqueado em Real)',
      'Perfil Equilibrado vs Arrojado HFT, Stake Base ($), Expiração em ticks, Stop-Loss Diário, Meta Diária, Payout e Latência (%)',
      'Chaves de Anti-Martingale Convexo e Trava High-Water-Mark (HWM)',
    ],
    outputs: [
      'Tabela ao vivo do Radar Multi-Ativo com VR4, ρ1, OFI, Z-Stretch, EV e posição em curso por ativo',
      'Checklist auditável de 5 portões pré-execução para o ativo focado no gráfico',
      'P&L Global, Piso HWM, Acerto Empírico, IC Wilson 95% e Curva de Equity',
      'Replay Histórico individual ou em lote para todos os ativos do radar',
      'Livro de execuções filtrável por status e por ativo',
    ],
    strategies: [
      'Varredura simultânea Multi-Ativo com teto de exposição agregada <= 25% da banca',
      'Continuação de Impulso (somente em Persistência Direcional com VR4 >= 1.12 e alinhamento OFI/Z-Stretch)',
      'Snapback Reversivo (somente em Reversão Elástica com VR4 <= 0.88, extremo |Z| e desaceleração de fluxo)',
      'Anti-Martingale Convexo limitado (até 1.6x em ganhos) + Trava HWM 50%',
    ],
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis', '/status'],
    tips: [
      { alvoId: 'apex-hft-header', label: 'Cabeçalho, Ativo e Kill-Switch', description: 'Escolha o ativo em foco, conecte à Deriv e controle Pausa Perdas, Iniciar/Pausar ou Kill-Switch imediato.' },
      { alvoId: 'apex-hft-loss-pause', label: 'Pausa por Prejuízo Sequencial (Por Ativo)', description: 'Ative/desative e defina individualmente por ativo quantas perdas seguidas pausam apenas aquele ativo sem parar os demais.' },
      { alvoId: 'apex-hft-kpis', label: 'Faixa de KPIs Globais', description: 'Mostra P&L global, piso HWM, acerto vs Wilson 95%, operações simultâneas abertas e regime do ativo em foco.' },
      { alvoId: 'apex-hft-radar', label: 'Radar Multi-Ativo Simultâneo', description: 'Adicione até 8 ativos, ative ou silencie cada um individualmente e acompanhe sinais/posições paralelas em tempo real.' },
      { alvoId: 'apex-hft-telemetry', label: 'Telemetria & 5 Portões Pré-Ordem', description: 'Exibe VR(2/4/8), OFI, Z-Stretch, Vol-of-Vol, os 5 portões do ativo em foco e a curva de equity.' },
      { alvoId: 'apex-hft-controls', label: 'Mesa de Risco & Convexidade', description: 'Configure Shadow vs Demo Live, Máx. Simultâneas, perfil Equilibrado/Arrojado, stake, stop/meta, Anti-Martingale e HWM.' },
      { alvoId: 'apex-hft-backtest', label: 'Replay Histórico Individual ou em Lote', description: 'Testa 1.200 velas 1m no ativo focado ou em todos os ativos do radar de uma só vez.' },
      { alvoId: 'apex-hft-autopsy', label: 'Laboratório de Autópsia & Auto-Regulação', description: 'Estuda os motivos reais de lucros e prejuízos, ajusta limiares em corredores seguros e só promove calibrações de lote que vencem 30% de velas inéditas (anti-overfitting).' },
      { alvoId: 'apex-hft-ledger', label: 'Livro de Execuções', description: 'Registra todas as operações multi-ativo com filtros por ativo/status e cópia rápida do resumo.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Como montar minha cesta no Radar?', prompt: 'Me guie na tela para escolher ativos no Radar Multi-Ativo, rodar o Replay em lote e ativar o motor em Shadow.' },
      { theme: 'metricas', label: 'Interpretar VR(4), OFI e Z-Stretch', prompt: 'Explique como VR(4), autocorrelação ρ1, Order-Flow OFI, Z-Stretch e Vol-of-Vol definem quando o Apex HFT entra ou bloqueia ruído.' },
      { theme: 'risco', label: 'Gerenciar posições simultâneas e HWM', prompt: 'Como definir Máx. Simultâneas, teto de 5%/25% da banca, Anti-Martingale e Trava High-Water-Mark sem sobre-expor a conta?' },
    ],
  },
  {
    route: '/backtesting',
    section: 'Suíte Quant Oficial',
    title: 'Backtesting Estatístico & Pesquisa Quant',
    stage: 'Validação & Backtest',
    purpose:
      'Hub quantitativo 100% determinístico (sem P&L inventado por IA). Possui 3 abas: (1) Motor Estatístico com Super Relatório (150–190 regras pré-registradas, erro-padrão agrupado por dia, correção de Holm, walk-forward 70/30, permutação e confirmação OOS H3_ALTA @ 15m); (2) Simulador de Banca Monte Carlo V26 (Stake Fixo vs Kelly Fracionado vs Martingale); (3) Auditoria Estrutural de Código MQL5.',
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
    nextRecommendedRoutes: ['/forex-lab', '/ai-quant-terminal-v4', '/deriv-trader-multipliers'],
    tips: [
      { alvoId: 'backtest-tabs', label: 'Abas do Hub Quant', description: 'Alterna entre Motor Estatístico (Holm & OOS), Simulador de Banca (Monte Carlo) e Auditoria MQL5.' },
      { alvoId: 'backtest-data-source', label: 'Fonte de Dados 1m', description: 'Escolha entre baixar velas reais de 1m da Deriv API ou importar arquivos CSV/ZIP.' },
      { alvoId: 'backtest-run-btn', label: 'Executar Super Relatório', description: 'Roda o motor estatístico completo sobre as velas carregadas com correção de Holm.' },
      { alvoId: 'backtest-results-panel', label: 'Resultados Auditáveis', description: 'Exibe KPIs estatísticos, tabela das Top 12 regras, veredito OOS e relatório exportável.' },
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
      'Laboratório estritamente de pesquisa (nunca executa ordens) para pares de moedas usando o Índice do USD ou outro par como referência. Avalia qualidade de dados, fuso horário, 190 regras fixas (incluindo famílias F de sombra e G de sessões), correção de Holm, walk-forward e sondas reais de payout e custo de Multiplier via proposal.',
    inputs: [
      'Upload CSV/ZIP (FSB, Dukascopy, HistData, MetaTrader) com ajuste de fuso UTC e preenchimento de buracos <= 5m',
      'Download paginado da Deriv (~28 dias de 1m por par)',
      'Par de Referência (Índice USD ou par), Par Alvo, duração Rise/Fall (min), exclusão de rollover 17h NY',
    ],
    outputs: [
      'Diagnóstico de qualidade de dados (buracos, velas planas, alerta de fuso suspeito)',
      'Sondas de payout Rise/Fall (CALL/PUT) e custo em bps do Multiplier',
      'Super Relatório Forex consolidado + contador de rodadas de hipóteses',
    ],
    strategies: [
      'Reversão/continuação a choques do Índice USD',
      'Sazonalidade de sessões Forex (família G) e exclusão de janela de rollover',
    ],
    nextRecommendedRoutes: ['/backtesting', '/deriv-trader-multipliers', '/volatility-analysis'],
    tips: [
      { alvoId: 'forex-import-files', label: 'Importar CSV/ZIP Forex', description: 'Carregue arquivos M1 de Dukascopy, HistData, MetaTrader ou FSB ajustando o fuso UTC.' },
      { alvoId: 'forex-download-deriv', label: 'Baixar Pares da Deriv', description: 'Baixa velas de 1m diretamente da Deriv para os pares listados.' },
      { alvoId: 'forex-config-generate', label: 'Configurar Referência, Sondas e Relatório', description: 'Escolha Referência/Alvo, rode as sondas de payout sem comprar e gere o Super Relatório Forex.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Fluxo correto no Forex Lab', prompt: 'Qual é a ordem exata de passos para importar dados, checar fuso e rodar o Super Relatório no Forex Lab?' },
      { theme: 'metricas', label: 'O que é fuso SUSPEITO e rollover?', prompt: 'Explique o diagnóstico de fuso horário, buracos de velas e por que excluir o rollover de 17h NY.' },
      { theme: 'estrategias', label: 'Rise/Fall vs Multiplier em Forex', prompt: 'Como comparar a viabilidade econômica de Rise/Fall e Multiplier usando as sondas de payout/custo do Forex Lab?' },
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
    nextRecommendedRoutes: ['/backtesting', '/deriv-trader-multipliers', '/audit-log'],
    tips: [
      { alvoId: 'crypto-v4-radar', label: 'Radar Líder-Seguidor', description: 'Mostra os ativos monitorados com correlação de Pearson, Beta dinâmico e trava de rigor.' },
      { alvoId: 'crypto-v4-header', label: 'Cabeçalho e P&L da Sessão', description: 'Resumo de P&L, status da conexão Deriv e controles principais do Crypto Lab V4.' },
    ],
    quickSuggestions: [
      { theme: 'metricas', label: 'Entender Pearson, Beta e Rigor', prompt: 'Como interpretar Pearson Corr, Beta Dyn, Slingshot e o selo BLOQUEIO: RIGOR no Crypto Lab V4?' },
      { theme: 'estrategias', label: 'Quando sair do Shadow Mode?', prompt: 'Quais critérios estatísticos devo cumprir no Shadow Mode e no Backtesting antes de operar Live no Crypto Lab V4?' },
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
    nextRecommendedRoutes: ['/backtesting', '/ai-quant-terminal-v4', '/volatility-analysis'],
    tips: [
      { alvoId: 'quant-v3-radar', label: 'Radar de Oportunidades V3', description: 'Monitora múltiplos ativos e permite escolher quais símbolos o radar acompanha em tempo real.' },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Diferença entre V3 e Crypto Lab V4', prompt: 'Quando devo usar o Quant Radar V3 e quando devo preferir o Crypto Lab V4 ou o Forex Lab?' },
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
    tips: [
      { alvoId: 'accumulators-header', label: 'Seleção de Ativo e Conta', description: 'Escolha o índice sintético, verifique a conexão Deriv e alterne entre Demo e Real.' },
      { alvoId: 'accumulators-chart', label: 'Gráfico em Tempo Real', description: 'Acompanhe o comportamento do preço em relação às barreiras do Accumulator.' },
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
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis', '/forex-lab'],
    tips: [
      { alvoId: 'multipliers-header', label: 'Ativo, Conexão e Conta', description: 'Selecione o ativo, confira a conexão Deriv e escolha Demo ou Real.' },
      { alvoId: 'multipliers-chart', label: 'Gráfico e Indicadores', description: 'Visualize preço, velas e entradas executadas no Multiplier.' },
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
    tips: [
      { alvoId: 'reset-header', label: 'Ativo, Conexão e Conta Reset', description: 'Selecione o ativo, confira a conexão Deriv e alterne entre conta Demo e Real.' },
      { alvoId: 'reset-chart', label: 'Gráfico em Tempo Real', description: 'Acompanhe o preço e as entradas de Reset Call/Put.' },
    ],
    quickSuggestions: [
      { theme: 'estrategias', label: 'Como funcionam as 4 confirmações?', prompt: 'Explique as 4 confirmações independentes (RSI, EMA, MACD e vela) no Deriv Reset e por que o Martingale vem desligado.' },
      { theme: 'risco', label: 'Ajustar limite de perdas', prompt: 'Como configurar o limite de perdas consecutivas e o ADX mínimo no Deriv Reset?' },
    ],
  },
  {
    route: '/deriv-trader-digits',
    section: 'Laboratórios Deriv',
    title: 'Deriv Digits',
    stage: 'Execução Deriv & Quant',
    purpose:
      'Laboratório de contratos de último dígito (Matches/Differs, Over/Under, Even/Odd). Possui distribuição estatística de dígitos, detector de repetições e Smart Stake Manager com bloqueio de escalada em contratos de payout assimétrico (como DIGITDIFF) e teto de risco <= 5% da banca.',
    inputs: ['Ativo sintético', 'Tipo de contrato de dígito', 'Dígito alvo / barreira', 'Stake base e travas do gestor'],
    outputs: ['Frequência observada dos dígitos 0–9', 'Dashboard de anomalias/repetições', 'Log de operações'],
    strategies: ['Entender independência dos dígitos em índices sintéticos e respeitar o teto estrito de stake'],
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis'],
    tips: [
      { alvoId: 'digits-header', label: 'Ativo e Conta Digits', description: 'Selecione o índice sintético de ticks e escolha Demo ou Real.' },
    ],
    quickSuggestions: [
      { theme: 'risco', label: 'Perigo do payout assimétrico (DIGITDIFF)', prompt: 'Por que contratos como DIGITDIFF têm risco extremo em recuperação de perdas e como o Smart Stake Manager protege minha banca?' },
      { theme: 'metricas', label: 'Interpretar frequência de dígitos', prompt: 'Uma sequência de dígitos repetidos muda a probabilidade do próximo tick? Como interpretar o gráfico de dígitos sem cair na falácia do apostador?' },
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
    nextRecommendedRoutes: ['/deriv-trader-accumulators', '/deriv-trader-multipliers', '/backtesting'],
    tips: [
      { alvoId: 'volatility-chart', label: 'Gráfico de Mercado & Volatilidade', description: 'Analise a ação de preço junto às projeções estocásticas e regime de volatilidade.' },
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
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis'],
    tips: [
      { alvoId: 'trader-v2-header', label: 'Seleção de Ativo e Conta V2.5', description: 'Escolha o ativo, verifique a conexão Deriv e selecione Demo ou Real.' },
      { alvoId: 'trader-v2-chart', label: 'Gráfico e Painel Técnico', description: 'Visualize preço, indicadores do conselho e marcações das operações.' },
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
    nextRecommendedRoutes: ['/budget', '/goals', '/chat-insights'],
    tips: [
      { alvoId: 'analysis-add-cta', label: 'Adicionar via Chat', description: 'Abra o Chat Claritas para registrar novas receitas e despesas rapidamente.' },
      { alvoId: 'analysis-chart', label: 'Gastos por Categoria', description: 'Distribuição proporcional das suas despesas no ciclo atual.' },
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
    tips: [
      { alvoId: 'budget-overview', label: 'Limites por Categoria', description: 'Acompanhe o consumo mensal por categoria e ajuste seus tetos de gastos.' },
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
    tips: [
      { alvoId: 'goals-add-btn', label: 'Nova Meta', description: 'Crie um novo objetivo financeiro com valor alvo e acompanhamento.' },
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
    nextRecommendedRoutes: ['/deriv-trader-multipliers', '/audit-log'],
    tips: [
      { alvoId: 'portfolio-positions', label: 'Posições Abertas Consolidadas', description: 'Visualize contratos pendentes registrados nos laboratórios Deriv locais.' },
    ],
    quickSuggestions: [
      { theme: 'risco', label: 'Controlar exposição total aberta', prompt: 'Como monitorar minha exposição simultânea no Portfólio para evitar concentração de risco entre laboratórios?' },
    ],
  },
  {
    route: '/copilot',
    section: 'Principal & Finanças',
    title: 'AI Copilot',
    stage: 'Gestão Patrimonial',
    purpose: 'Painel dedicado de consultoria financeira e estratégica com IA.',
    inputs: ['Perguntas estratégicas e perfil financeiro'],
    outputs: ['Planos e orientações personalizadas'],
    strategies: ['Alinhamento entre patrimônio pessoal e perfil de risco'],
    nextRecommendedRoutes: ['/chat-insights', '/backtesting'],
    tips: [
      { alvoId: 'copilot-dashboard', label: 'Painel AI Copilot', description: 'Consultoria estratégica dedicada para finanças pessoais e trading.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Diferença para a Ajuda IA flutuante', prompt: 'Qual a diferença entre o AI Copilot, o Chat Claritas e esta Ajuda IA Flutuante?' },
    ],
  },
  {
    route: '/chat-insights',
    section: 'Principal & Finanças',
    title: 'Chat Claritas',
    stage: 'Gestão Patrimonial',
    purpose: 'Interface conversacional para registrar transações financeiras na planilha Google e consultar insights sobre seus gastos.',
    inputs: ['Comandos em linguagem natural (ex.: "Adicione uma despesa de R$50 com transporte")'],
    outputs: ['Lançamento registrado e respostas financeiras'],
    strategies: ['Registro diário rápido para manter os indicadores do Painel sempre precisos'],
    nextRecommendedRoutes: ['/', '/analysis', '/budget'],
    tips: [
      { alvoId: 'chat-insights-panel', label: 'Chat Claritas', description: 'Envie comandos em linguagem natural para lançar receitas/despesas e obter insights.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Exemplos de comandos para lançar gastos', prompt: 'Dê exemplos de frases prontas para registrar receitas, contas fixas e despesas no Chat Claritas.' },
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
    nextRecommendedRoutes: ['/status', '/backtesting', '/'],
    tips: [
      { alvoId: 'settings-tabs', label: 'Abas de Configuração', description: 'Alterne entre Integrações & IA, Planilha & Backup e Aparência.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Testar minha chave NVIDIA e Deriv', prompt: 'Me mostre como validar se minhas chaves NVIDIA, Ollama e Deriv estão funcionando corretamente em Configurações.' },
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
    nextRecommendedRoutes: ['/backtesting', '/volatility-analysis'],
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
    nextRecommendedRoutes: ['/backtesting', '/status'],
    tips: [
      { alvoId: 'audit-tabs', label: 'Abas de Versão de Logs', description: 'Alterne entre Trader V1, Trader V2.5, Trader V3 e Preditivo.' },
      { alvoId: 'audit-filters', label: 'Filtros de Auditoria', description: 'Filtre o histórico por período, ativo e resultado (Won/Lost/Pending).' },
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
    purpose: 'Diagnóstico operacional dos serviços conectados (planilha GAS, IA, APIs).',
    inputs: ['Verificações de saúde'],
    outputs: ['Estado de conectividade dos módulos'],
    strategies: ['Checar integridade da infraestrutura antes de iniciar pesquisa ou execução'],
    nextRecommendedRoutes: ['/settings', '/'],
    tips: [
      { alvoId: 'status-services', label: 'Diagnóstico de Serviços', description: 'Verifique a saúde da Deriv, NVIDIA NIM, Gemini, Ollama e Google Sheets.' },
      { alvoId: 'status-lab-readiness', label: 'Prontidão dos Laboratórios', description: 'Matriz auditada indicando quais laboratórios estão prontos para pesquisa, Demo ou estudo.' },
    ],
    quickSuggestions: [
      { theme: 'uso', label: 'Diagnosticar falha de conexão', prompt: 'Como verificar o que está desconectado e resolver problemas de conexão na Deriv ou Planilha?' },
    ],
  },
];

export function findScreenCatalogItem(pathname: string): ClaritasScreenCatalogItem {
  const exact = CLARITAS_HELP_CATALOG.find((item) => item.route === pathname);
  if (exact) return exact;

  // Fallback para rotas legadas ou sub-rotas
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
    nextRecommendedRoutes: ['/', '/backtesting', '/forex-lab'],
    tips: [],
    quickSuggestions: [
      { theme: 'uso', label: 'Explicar esta tela', prompt: 'Explique o que posso fazer nesta tela e qual laboratório devo usar em seguida.' },
      { theme: 'estrategias', label: 'Fluxo de validação quant', prompt: 'Qual é o fluxo recomendado no Claritas para testar uma estratégia antes de operar?' },
    ],
  };
}

/**
 * Gera um resumo compacto e estruturado de todo o Claritas para o prompt de sistema
 * do backend NVIDIA NIM, listando exclusivamente rotas e alvos `data-tip` reais.
 */
export function buildCatalogPromptDigest(): string {
  const lines: string[] = [
    'MAPA REAL DO APLICATIVO CLARITAS (NUNCA invente rotas, abas ou alvoId fora desta lista):',
  ];

  for (const item of CLARITAS_HELP_CATALOG) {
    const tipsText =
      item.tips.length > 0
        ? ` | alvos data-tip: ${item.tips.map((t) => `${t.alvoId} (${t.label})`).join(', ')}`
        : '';
    lines.push(
      `- [${item.route}] ${item.title} (${item.section} · ${item.stage}): ${item.purpose}${tipsText}`
    );
  }

  lines.push(
    '- Alvos globais sempre presentes no layout: sidebar-nav (Menu lateral com todas as camadas), header-theme-toggle (Alternar tema Claro/Escuro), header-security-bar (Sincronização Nuvem e bloqueio por inatividade).'
  );

  return lines.join('\n');
}
