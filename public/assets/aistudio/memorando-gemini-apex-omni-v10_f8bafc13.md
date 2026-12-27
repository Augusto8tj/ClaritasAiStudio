# Memorando para o Gemini: auditoria do Apex Omni-Desk v10

Você vai corrigir a suite Apex Omni-Desk v10. Arquivos principais:

- `src/engines/omni-v10-quant-engine.ts`
- `src/services/omni-v10-deriv-bridge.ts`
- `src/components/labs/ApexOmniDeskV10.tsx`
- `src/types/omni-desk-v10.ts`

## Regras de trabalho

1. Execute **uma fase por vez**, na ordem. Ao fim de cada uma, mostre o diff e o resultado dos testes, e espere minha aprovação.
2. Escreva primeiro o teste que falha, depois a correção.
3. **Não ajuste limiares para melhorar resultado simulado.** Não altere testes para que passem.
4. Não prometa lucro na interface nem em comentários. "Não operar" é um resultado válido e correto.
5. Se não souber o formato atual da API da Deriv, consulte a documentação. Não invente campos.

## Contexto que muda tudo

- Meu último relatório (37 trades, +US$ 27,71, Shadow Arena com 91–100% de acerto) rodou em `FALLBACK_SIM`, um gerador local com tendências embutidas. **Não vale como evidência.**
- Os índices sintéticos da Deriv são gerados por um gerador aleatório criptográfico. Não presuma que exista padrão explorável. A hipótese padrão é vantagem zero menos custos.

---

## Fase 0: segurança (antes de qualquer conta Demo ou Real)

**0.1 Dados falsos nunca alimentam ordens.**
- Remover o fallback sintético dos modos `DERIV_API_DEMO` e `DERIV_API_REAL` (hoje `subscribeSymbol` usa `generateFallbackSeedCandles` se o histórico falha).
- No Paper, se cair em fallback: desarmar, bloquear "Armar", exibir faixa vermelha "DADOS SIMULADOS" e continuar tentando reconectar (hoje fica preso na simulação).
- Gravar `dataSource` em cada trade. Kelly, métricas, Arena e Caçador ignoram tudo que não for `DERIV_WS`.
- Descobrir por que a conexão pública falhou (URL, `app_id=1089`, restrição do preview) e registrar o erro real no log.

**0.2 API atual.** A ponte envia `symbol` na `proposal`; o resto do projeto já exige `underlying_symbol` (ver `oos-confirmation.test.ts`). Revisar também `contracts_for`, `ticks` e a URL pública.

**0.3 Corretora é a fonte da verdade em Demo/Real.**
- O motor local hoje remove a posição ao ver TP/SL/STOP_OUT sem enviar `sell`. O contrato pode continuar aberto. Só finalizar após `is_sold` ou confirmação do `sell`.
- Kill Switch ignora falha do `sell`. Deve repetir, confirmar e alertar se não fechar.
- Ao reconectar ou recarregar, consultar `portfolio` e reassinar `proposal_open_contract`.
- Usar preço de entrada, comissão e P&L retornados pela corretora.

**0.4 Break-even e trailing reais.** `updateMultiplierLimits` envia sempre `stop_loss = stake * 0.1`, ignorando o nível calculado. Converter o nível de preço no valor correto em USD. Se a API não permitir travar lucro com `stop_loss`, manter o trailing local com `sell` confirmado e dizer isso na interface.

**0.5 Stop coerente.** O `stop_loss` em USD ignora comissão e sofre clamps (mínimo 0,25 e máximo 95% do stake), então o stop da corretora difere do stop do modelo. Calcular incluindo comissão e **recusar** a ordem se o clamp alterar o risco em mais de 5%.

**0.6 Travas persistentes.** P&L diário, trava diária, HWM e cooldown ficam só em memória. Persistir por conta e por dia (UTC), zerar apenas na virada do dia. Recarregar, trocar de modo ou aplicar preset não pode destravar. Incluir risco aberto no limite diário.

**0.7 Troca de ativo com posição aberta.** Hoje o feed antigo é cancelado e a posição fica sem stop no Paper. Bloquear a troca, ou manter a assinatura do ativo da posição.

---

## Fase 1: matemática e estatística

**1.1 Hurst.** O E[R/S] usa o fator aproximado `((n-0.5)/n)/sqrt(nπ/2)`, que erra cerca de 18% em n=8. Em ruído puro a média do H sai 0,42 (deveria ser 0,50) e 64% das janelas parecem "reversão". Usar Anis-Lloyd exato:

`E[R/S]n = Γ((n-1)/2) / (√π · Γ(n/2)) · Σ(r=1..n-1) √((n-r)/r)` (calcular com log-gamma).

Com isso a média vai a 0,494. Porém, com 120 pontos, ruído puro ainda dá H>0,55 em 28% e H<0,45 em 31% dos casos. Portanto H não pode liberar entrada sozinho: usar janela maior e banda de significância obtida por Monte Carlo.

**1.2 R líquido.** `rMultiple` é bruto (sem comissão). Meu relatório mostra 0,317R; líquido é cerca de 0,18R. Definir `R_liq = pnlUsd / perda_planejada_usd` (incluindo comissão) e usar o mesmo em Kelly, Arena, Caçador e interface. Vitória é `pnl > 0`, não `>= 0`.

**1.3 Filtro de custo.** `custo_R = (comissão + spread + slippage) / distância_do_stop`. Bloquear se `custo_R > 0.10`. Ler a comissão real da resposta da `proposal`, não da tabela estimada.

**1.4 Kelly e stake.**
- Hoje a fração de Kelly (fração de **risco**) é usada como **stake**, e há piso de US$ 1 mesmo com Kelly zero.
- Correto: `perda_frac = multiplicador * (stopPct + comissãoPct)`; `stake = f * banca / perda_frac`.
- Se `f <= 0` ou o stake calculado for menor que o mínimo, **não operar**.
- Usar o limite inferior da expectância líquida, não a média.
- No modo fixo, mostrar o risco real em USD, que hoje varia com ATR e multiplicador.

**1.5 Paridade backtest = ao vivo.**
- Ao vivo, o sinal é avaliado a cada tick na vela em formação; o backtest avalia no fechamento. Avaliar entrada somente em vela fechada.
- Há três simuladores com regras de saída diferentes (ao vivo, `runWalkForwardOosValidation`, `warmStartShadowVariants`). Criar **uma** função de execução usada pelos três, com bid/ask, comissão, slippage na entrada e na saída e o mesmo trailing.

**1.6 Validação do Caçador.**
- Não é walk-forward: não há treino e teste; os 35% iniciais são só pulados.
- 160–180 velas M1 (cerca de 3 h) geram poucos trades. `ELITE` hoje aceita 3.
- Usar no mínimo 20.000 velas paginadas, janelas treino/teste rolantes e holdout final intocado.
- Exigir ao menos 200 trades fora da amostra e limite inferior (bootstrap **por blocos**) da expectância líquida > 0, corrigido pelo número de ativos e variantes testados (Holm ou Deflated Sharpe).
- O atual bootstrap é independente, não por blocos, e não entra no veredito.
- Renomear `oosSharpe` (é uma estatística t) e não exibir PF 3,5 quando não há perdas: exibir "sem perdas (amostra n)".

**1.7 Rótulos.** `tickImbalance` é a direção dos ticks, não fluxo de ordens; bid/ask são estimados quando a API não os envia. Ajustar nomes e textos.

---

## Fase 2: aprendizado adaptativo com controle

Hoje não há aprendizado, só Kelly e promoção manual de variante.

1. Registrar em IndexedDB cada sinal (inclusive os bloqueados) com atributos, custo, resultado líquido e `dataSource`.
2. Campeão x desafiantes em paper com dados reais. Promover só com amostra mínima e limite inferior da diferença > 0.
3. Rebaixar automaticamente o campeão se a expectância móvel cair (CUSUM ou SPRT) e voltar para "não operar".
4. Versionar parâmetros, com histórico e reversão.
5. Nunca afrouxar filtros por falta de trades.
6. Modo Real só liberado se o mesmo parâmetro passar em: validação fora da amostra, depois Demo com amostra suficiente. Para detectar +0,10R com desvio de 1,4R são necessários cerca de 1.200 trades.

## Fase 3: testes obrigatórios

- **Teste do acaso:** em passeio aleatório com custos, a suite deve aprovar no máximo 5% das execuções e não operar em Real.
- **Teste de sinal plantado:** com tendência conhecida injetada, deve detectar.
- Hurst em ruído: média 0,50 ± 0,02.
- Paridade: os mesmos dados geram os mesmos trades no backtest e no replay ao vivo.
- Falha de `sell`, queda de conexão e recarga com contrato aberto.
- Travas sobrevivem ao recarregamento.

Comece pela Fase 0, item 0.1.
