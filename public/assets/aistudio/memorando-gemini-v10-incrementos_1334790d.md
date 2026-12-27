# Memorando 2 para o Gemini: destravar o Apex Omni-Desk v10 sem perder o rigor

Base: commit `777fea9` e o relatório `cryBTCUSD` de 27/12/2026 (Demo, `DERIV_WS`).

## Diagnóstico

- Custo/stop em M1: BTC 0,71; outros sinais registrados entre 0,38 e 0,60. O limite é 0,10.
- Kelly com zero trades devolve stake zero. Paper e Demo nunca juntam amostra.
- Caçador: 23 ativos com 0 trades; usa 180 velas e exige 200 trades.
- Backtest usa spread fixo (BTC: 4,5 bps); o medido foi 0,55 bps.

## Regras

1. Uma fase por vez. Teste que falha primeiro, depois a correção. Mostre o diff e espere minha aprovação.
2. **Não altere** o limite de custo (0,10), as exigências estatísticas nem o gate da conta Real.
3. Não enfraqueça testes. `npm test` e `npm run typecheck` devem passar.
4. Não prometa lucro. "Não operar" continua sendo um resultado válido.

## Fase A: modo coleta (Paper e Demo)

- Sem amostra suficiente no trio (versão, ativo, estratégia), usar stake fixo mínimo aceito pela Deriv, sem bloqueio por Kelly.
- Continuam valendo: filtro de custo, filtro de regime, perda diária, cooldown, risco coerente e dado `DERIV_WS`.
- Marcar o trade como `sizingMode: 'COLETA'` e mostrar um selo na tela.
- Nunca disponível em `DERIV_API_REAL`.
- Definir quando o Kelly assume (número mínimo de trades em configuração, padrão 30). Se depois disso o Kelly for zero, parar de operar esse trio.

Aceite: em Demo, com zero trades e sinal válido, a ordem abre; em Real, não abre.

## Fase B: timeframe por ativo

- Opções: M5, M15, H1 e H4, além de M1.
- O mesmo timeframe vale para feed, indicadores, sinal ao vivo, Shadow, Caçador, validação e saídas. Hoje `granularity: 60` está fixo em três pontos da ponte.
- Incluir o timeframe na chave de amostra e de validação: (versão, ativo, estratégia, timeframe). Aprovação em um não vale para outro.
- Mostrar o custo/stop de cada timeframe e marcar os que passam de 0,10. Não trocar sozinho para o que teve melhor backtest.
- Com stop maior, escolher multiplicador que mantenha o risco coerente; se nenhum servir, não operar.
- Revisar cooldowns e janelas medidos em segundos ou em número de velas.

Aceite: nenhum indicador mistura velas de timeframes diferentes; há teste de paridade em H1.

## Fase C: custos reais

- Registrar o spread medido por ativo (mediana e percentil 75) e usar o percentil 75 no backtest e no Caçador.
- Ler a comissão da resposta da Deriv e comparar com a estimada. Registrar a diferença.
- Sem medição, manter a estimativa atual e avisar na tela.

## Fase D: Caçador honesto

- Baixar histórico paginado no timeframe escolhido.
- Separar três estados: `AMOSTRA INSUFICIENTE`, `SEM VANTAGEM` e `APROVADO`.
- Informar quantas velas e que período a Deriv entregou de fato.
- Contar ativos, timeframes e estratégias testados na correção de múltiplas comparações.

## Fase E: painel "por que não operei"

- Contagem por filtro (custo, regime, Kelly, entropia, spike, trava de risco, conexão), por ativo e timeframe.
- Mostrar o valor medido ao lado do limite, por exemplo "custo 0,71 / máximo 0,10".
- Incluir esses totais no relatório exportado.

## Fase F: gate da conta Real (só estudo, não implementar)

Com poucos trades por ano em H4, 1.200 trades Demo são inalcançáveis. Um teste sequencial (SPRT, H0: E ≤ 0; H1: E ≥ +0,10R; desvio 1,4R) ainda pediria em média cerca de 750 trades se a vantagem existir. Apresente alternativas, como agrupar ativos definidos antes do teste, com as contas e os riscos de cada uma. O gate atual permanece até eu decidir.

## Testes finais

- Passeio aleatório com custos, em cada timeframe: aprovação em no máximo 5% das execuções.
- Vantagem plantada e conhecida: a suite deve detectá-la.
- Modo coleta nunca envia ordem Real.

Comece pela Fase A.
