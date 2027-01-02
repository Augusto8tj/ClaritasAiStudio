# Relatório de Estudos — Quant Strike Suite

- **Gerado em:** 02/01/2027, 13:48:37
- **Conta:** DEMO | **Ativo Atual:** 1HZ10V
- **Configuração Atual:** Stake $1 | Janela `auto` | Contrato `auto` | EV Mín 0% | Auto-Scalp OFF
- **Auto-Arena:** Consenso Mín 62% | Quórum 2/5 | Ciclo 6s | Auto-trocar ativo: NÃO

## 1. Resumo Executivo da Sessão

| Métrica | Valor |
|---|---:|
| Operações Liquidadas (Abertas) | 21 (0) |
| Ganhos / Perdas | 11V / 10D (52.4%) |
| Intervalo de Wilson (95%) | 32.4% – 71.7% |
| P&L Líquido | $-0.25 |
| Profit Factor | 0.97 |
| Expectancy por Ordem | $-0.01 |
| Ganho Médio / Perda Média | +$0.89 / -$1.00 |
| Drawdown Máximo | -$3.54 |
| Tempo Médio em Posição | 75s |
| MFE Médio (Pico Favorável) / MAE Médio | +75.0% / -89.1% |
| Saídas por Scalp Antecipado | 0 |

## 2. Diagnóstico & Recomendações de Ajuste

- Amostra insuficiente para recomendações de ajuste (21/100 operações liquidadas; IC Wilson 95%: 32.4%–71.7%). Aguarde pelo menos 100 amostras por grupo antes de alterar consenso, quórum ou scalp.

## 3. Desempenho por Motor da Auto-Arena

| Motor | Acertos | Erros | Assertividade |
|---|---:|---:|---:|
| Conselho dos 12 Especialistas | 0 | 2 | 0.0% |
| HF Strike Ensemble | 0 | 2 | 0.0% |
| Microestrutura & Regime | 0 | 1 | 0.0% |
| Torneio de Backtesting | 0 | 0 | — |
| Radar Multi-Ativos & Forex | 0 | 1 | 0.0% |
| Pesquisa & Porteiro de Preço | 0 | 0 | — |

## 4. Desempenho por Regime de Mercado

| Regime | Ops | Acerto | P&L (USD) | ROI Médio |
|---|---:|---:|---:|---:|
| Tendência Impulsiva | 13 | 61.5% | +$2.05 | +15.8% |
| Ruído / Neutro | 3 | 66.7% | +$0.78 | +26.0% |
| Reversão à Média | 2 | 50.0% | $-0.08 | -4.0% |
| Tendência Contínua | 1 | 0.0% | $-1.00 | -100.0% |
| Compressão | 2 | 0.0% | $-2.00 | -100.0% |

## 5. Desempenho por Ativo

| Ativo | Ops | Acerto | P&L (USD) |
|---|---:|---:|---:|
| 1HZ100V | 4 | 75.0% | +$1.66 |
| 1HZ75V | 3 | 66.7% | +$0.76 |
| 1HZ10V | 8 | 50.0% | $-0.48 |
| R_100 | 6 | 33.3% | $-2.19 |

## 6. Registro Detalhado de Entradas & Saídas

| Contrato | Hora Entrada | Ativo | Origem | Contrato/Horizonte | Dir | Regime | Consenso | EV | Entrada → Saída | MFE / MAE | Motivo Saída | P&L |
|---|---|---|---|---|---|---|---:|---:|---|---:|---|---:|
| #25982296799 | 13:47:07 | 1HZ10V | Auto-Arena | CALL 60s | RISE | Compressão | 68% (3/5) | — | 9657.7800 → 9657.8600 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25981589479 | 13:38:43 | 1HZ10V | Auto-Arena | PUT 15s | FALL | Compressão | 73% (3/5) | — | 9659.9900 → 9660.5600 | +53.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25980536539 | 13:26:02 | 1HZ75V | Auto-Arena | PUT 15s | FALL | Reversão à Média | 75% (3/5) | — | 2779.7000 → 2780.4600 | +42.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25977813899 | 12:53:25 | R_100 | Auto-Arena | PUT 5 ticks | FALL | Reversão à Média | 62% (3/5) | — | 332.1500 → 332.0400 | +92.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.92 |
| #25975624259 | 12:28:27 | 1HZ75V | Auto-Arena | PUT 5 ticks | FALL | Ruído / Neutro | 74% (3/5) | — | 2739.8300 → 2739.8400 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25974543199 | 12:16:01 | 1HZ100V | Auto-Arena | CALL 3m | RISE | Tendência Impulsiva | 80% (3/5) | — | 2564.9400 → 2568.0200 | +88.0% / -24.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25974484719 | 12:15:22 | 1HZ100V | Auto-Arena | CALL 30s | RISE | Tendência Impulsiva | 83% (3/5) | — | 2565.6800 → 2564.9800 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25974397339 | 12:14:23 | 1HZ100V | Auto-Arena | CALL 30s | RISE | Tendência Impulsiva | 78% (3/5) | — | 2561.6300 → 2565.0000 | +88.0% / -19.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25973725779 | 12:06:32 | R_100 | Auto-Arena | CALL 5 ticks | RISE | Ruído / Neutro | 63% (3/5) | — | 333.1500 → 333.1700 | +88.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25973408119 | 12:02:44 | R_100 | Auto-Arena | CALL 3m | RISE | Tendência Contínua | 74% (3/5) | — | 333.8600 → 333.7700 | +83.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25973223339 | 12:00:32 | 1HZ100V | Auto-Arena | PUT 5 ticks | FALL | Ruído / Neutro | 64% (3/5) | — | 2537.8400 → 2536.3000 | +90.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.90 |
| #25971892019 | 11:46:02 | R_100 | Auto-Arena | CALL 3m | RISE | Tendência Impulsiva | 74% (3/5) | — | 331.6600 → 331.2900 | +83.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25971859839 | 11:45:40 | R_100 | Auto-Arena | CALL 5 ticks | RISE | Tendência Impulsiva | 73% (3/5) | — | 331.9000 → 331.9200 | +88.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25971645939 | 11:43:26 | R_100 | Auto-Arena | CALL 30s | RISE | Tendência Impulsiva | 74% (3/5) | — | 331.4400 → 331.4700 | +89.0% / -88.0% | Liquidação Deriv (Ganho) | +$0.89 |
| #25970930779 | 11:35:26 | 1HZ75V | Auto-Arena | CALL 15s | RISE | Tendência Impulsiva | 72% (3/5) | — | 2724.6400 → 2726.5400 | +88.0% / -40.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25970162539 | 11:26:27 | 1HZ10V | Auto-Arena | PUT 3m | FALL | Tendência Impulsiva | 79% (3/5) | — | 9667.5300 → 9671.5100 | +0.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25969918419 | 11:23:21 | 1HZ10V | Auto-Arena | PUT 3m | FALL | Tendência Impulsiva | 82% (3/5) | — | 9669.4900 → 9667.5300 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25969864899 | 11:22:43 | 1HZ10V | Auto-Arena | PUT 30s | FALL | Tendência Impulsiva | 90% (3/5) | — | 9668.3900 → 9669.3500 | +0.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25969819579 | 11:22:09 | 1HZ10V | Auto-Arena | PUT 30s | FALL | Tendência Impulsiva | 90% (3/5) | — | 9669.0400 → 9668.4800 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25969557739 | 11:19:01 | 1HZ10V | Auto-Arena | PUT 3m | FALL | Tendência Impulsiva | 84% (3/5) | — | 9673.3400 → 9669.4700 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25969282199 | 11:15:40 | 1HZ10V | Auto-Arena | PUT 3m | FALL | Tendência Impulsiva | 82% (3/5) | — | 9675.9700 → 9672.1900 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |

## 7. Linha do Tempo de Eventos, Vetos & Decisões

- **[13:48:08] [EXIT]** SAÍDA PERDA #25982296799 · 1HZ10V (-$1.00) — Liquidação Deriv (Perda) · Duração 61s · Preço 9657.7800 → 9657.8600 · MFE +82.0% / MAE -100.0%
- **[13:47:07] [ENTRY]** AUTO-ARENA CALL · 1HZ10V (60s) #25982296799 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[13:38:59] [EXIT]** SAÍDA PERDA #25981589479 · 1HZ10V (-$1.00) — Liquidação Deriv (Perda) · Duração 16s · Preço 9659.9900 → 9660.5600 · MFE +53.0% / MAE -100.0%
- **[13:38:43] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (15s) #25981589479 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[13:37:23] [RESEARCH]** Auto-Arena Unificada iniciada (DEMO) — Competindo Motores + 12 Especialistas · Quórum 2 · Consenso ≥ 62% · Auto-Scalp OFF.
- **[13:27:05] [RESEARCH]** Auto-Arena pausada — Competição e execução unificada desarmadas.
- **[13:26:18] [EXIT]** SAÍDA PERDA #25980536539 · 1HZ75V (-$1.00) — Liquidação Deriv (Perda) · Duração 15s · Preço 2779.7000 → 2780.4600 · MFE +42.0% / MAE -100.0%
- **[13:26:02] [ENTRY]** AUTO-ARENA PUT · 1HZ75V (15s) #25980536539 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[13:10:43] [RESEARCH]** Auto-Arena rotacionou para Volatility 75 (1s) (84 pts) — Superou 1HZ100V (56 pts) · PUT 2m.
- **[13:06:22] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (1s) (50 pts) — Superou 1HZ75V (35 pts) · CALL 1m.
- **[13:01:21] [RESEARCH]** Auto-Arena rotacionou para Volatility 75 (1s) (81 pts) — Superou 1HZ100V (48 pts) · PUT 2m.
- **[12:53:51] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (1s) (52 pts) — Superou R_100 (36 pts) · CALL 1m.
- **[12:53:38] [EXIT]** SAÍDA GANHO #25977813899 · R_100 (+$0.92) — Liquidação Deriv (Ganho) · Duração 10s · Preço 332.1500 → 332.0400 · MFE +92.0% / MAE -100.0%
- **[12:53:25] [ENTRY]** AUTO-ARENA PUT · R_100 (5 ticks) #25977813899 — Conta DEMO · Stake $1.00 · Payout ao vivo 92.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.040 (stake $1.00 · payout 92.0%)
- **[12:48:22] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (85 pts) — Superou 1HZ100V (52 pts) · PUT 2m.
- **[12:39:45] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (1s) (59 pts) — Superou R_100 (34 pts) · PUT 1m.
- **[12:33:33] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (70 pts) — Superou 1HZ75V (24 pts) · CALL 2m.
- **[12:28:33] [EXIT]** SAÍDA GANHO #25975624259 · 1HZ75V (+$0.88) — Liquidação Deriv (Ganho) · Duração 5s · Preço 2739.8300 → 2739.8400 · MFE +88.0% / MAE -100.0%
- **[12:28:27] [ENTRY]** AUTO-ARENA PUT · 1HZ75V (5 ticks) #25975624259 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[12:27:36] [RESEARCH]** Auto-Arena rotacionou para Volatility 75 (1s) (76 pts) — Superou 1HZ100V (57 pts) · CALL 2m.
- **[12:19:03] [EXIT]** SAÍDA GANHO #25974543199 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 181s · Preço 2564.9400 → 2568.0200 · MFE +88.0% / MAE -24.0%
- **[12:16:01] [ENTRY]** AUTO-ARENA CALL · 1HZ100V (3m) #25974543199 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[12:15:54] [EXIT]** SAÍDA PERDA #25974484719 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 30s · Preço 2565.6800 → 2564.9800 · MFE +82.0% / MAE -100.0%
- **[12:15:22] [ENTRY]** AUTO-ARENA CALL · 1HZ100V (30s) #25974484719 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[12:14:55] [EXIT]** SAÍDA GANHO #25974397339 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 31s · Preço 2561.6300 → 2565.0000 · MFE +88.0% / MAE -19.0%
- **[12:14:23] [ENTRY]** AUTO-ARENA CALL · 1HZ100V (30s) #25974397339 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[12:14:21] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (1s) (89 pts) — Superou R_100 (50 pts) · CALL 30s.
- **[12:06:46] [EXIT]** SAÍDA PERDA #25973725779 · R_100 (-$1.00) — Liquidação Deriv (Perda) · Duração 12s · Preço 333.1500 → 333.1700 · MFE +88.0% / MAE -100.0%
- **[12:06:32] [ENTRY]** AUTO-ARENA CALL · R_100 (5 ticks) #25973725779 — Conta DEMO · Stake $1.00 · Payout ao vivo 92.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.040 (stake $1.00 · payout 92.0%)
- **[12:05:48] [EXIT]** SAÍDA PERDA #25973408119 · R_100 (-$1.00) — Liquidação Deriv (Perda) · Duração 181s · Preço 333.8600 → 333.7700 · MFE +83.0% / MAE -100.0%
- **[12:02:44] [ENTRY]** AUTO-ARENA CALL · R_100 (3m) #25973408119 — Conta DEMO · Stake $1.00 · Payout ao vivo 89.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.055 (stake $1.00 · payout 89.0%)
- **[12:02:21] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (73 pts) — Superou 1HZ75V (59 pts) · CALL 5m.
- **[12:00:45] [RESEARCH]** Auto-Arena rotacionou para Volatility 75 (1s) (74 pts) — Superou 1HZ100V (59 pts) · CALL 5m.
- **[12:00:39] [EXIT]** SAÍDA GANHO #25973223339 · 1HZ100V (+$0.90) — Liquidação Deriv (Ganho) · Duração 5s · Preço 2537.8400 → 2536.3000 · MFE +90.0% / MAE -100.0%
- **[12:00:32] [ENTRY]** AUTO-ARENA PUT · 1HZ100V (5 ticks) #25973223339 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[11:57:27] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (1s) (86 pts) — Superou 1HZ75V (58 pts) · CALL 30s.
- **[11:49:09] [RESEARCH]** Auto-Arena rotacionou para Volatility 75 (1s) (94 pts) — Superou R_100 (57 pts) · CALL 30s.
- **[11:49:06] [EXIT]** SAÍDA PERDA #25971892019 · R_100 (-$1.00) — Liquidação Deriv (Perda) · Duração 181s · Preço 331.6600 → 331.2900 · MFE +83.0% / MAE -100.0%
- **[11:46:02] [ENTRY]** AUTO-ARENA CALL · R_100 (3m) #25971892019 — Conta DEMO · Stake $1.00 · Payout ao vivo 89.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.055 (stake $1.00 · payout 89.0%)
- **[11:45:54] [EXIT]** SAÍDA PERDA #25971859839 · R_100 (-$1.00) — Liquidação Deriv (Perda) · Duração 11s · Preço 331.9000 → 331.9200 · MFE +88.0% / MAE -100.0%
- **[11:45:40] [ENTRY]** AUTO-ARENA CALL · R_100 (5 ticks) #25971859839 — Conta DEMO · Stake $1.00 · Payout ao vivo 92.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.040 (stake $1.00 · payout 92.0%)
- **[11:44:00] [EXIT]** SAÍDA GANHO #25971645939 · R_100 (+$0.89) — Liquidação Deriv (Ganho) · Duração 32s · Preço 331.4400 → 331.4700 · MFE +89.0% / MAE -88.0%
- **[11:43:26] [ENTRY]** AUTO-ARENA CALL · R_100 (30s) #25971645939 — Conta DEMO · Stake $1.00 · Payout ao vivo 89.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.055 (stake $1.00 · payout 89.0%)
- **[11:35:45] [RESEARCH]** Auto-Arena rotacionou para Volatility 100 (93 pts) — Superou 1HZ75V (81 pts) · CALL 30s.
- **[11:35:43] [EXIT]** SAÍDA GANHO #25970930779 · 1HZ75V (+$0.88) — Liquidação Deriv (Ganho) · Duração 16s · Preço 2724.6400 → 2726.5400 · MFE +88.0% / MAE -40.0%
- **[11:35:26] [ENTRY]** AUTO-ARENA CALL · 1HZ75V (15s) #25970930779 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[11:30:20] [RESEARCH]** Auto-Arena rotacionou para Volatility 75 (1s) (82 pts) — Superou 1HZ10V (47 pts) · PUT 30s.
- **[11:29:30] [EXIT]** SAÍDA PERDA #25970162539 · 1HZ10V (-$1.00) — Liquidação Deriv (Perda) · Duração 182s · Preço 9667.5300 → 9671.5100 · MFE +0.0% / MAE -100.0%
- **[11:26:27] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (3m) #25970162539 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[11:26:23] [EXIT]** SAÍDA GANHO #25969918419 · 1HZ10V (+$0.88) — Liquidação Deriv (Ganho) · Duração 182s · Preço 9669.4900 → 9667.5300 · MFE +88.0% / MAE -100.0%
- **[11:23:21] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (3m) #25969918419 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[11:23:15] [EXIT]** SAÍDA PERDA #25969864899 · 1HZ10V (-$1.00) — Liquidação Deriv (Perda) · Duração 32s · Preço 9668.3900 → 9669.3500 · MFE +0.0% / MAE -100.0%
- **[11:22:43] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (30s) #25969864899 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[11:22:41] [EXIT]** SAÍDA GANHO #25969819579 · 1HZ10V (+$0.88) — Liquidação Deriv (Ganho) · Duração 31s · Preço 9669.0400 → 9668.4800 · MFE +88.0% / MAE -100.0%
- **[11:22:09] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (30s) #25969819579 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[11:22:03] [EXIT]** SAÍDA GANHO #25969557739 · 1HZ10V (+$0.88) — Liquidação Deriv (Ganho) · Duração 182s · Preço 9673.3400 → 9669.4700 · MFE +88.0% / MAE -100.0%
- **[11:19:01] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (3m) #25969557739 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[11:18:42] [EXIT]** SAÍDA GANHO #25969282199 · 1HZ10V (+$0.88) — Liquidação Deriv (Ganho) · Duração 182s · Preço 9675.9700 → 9672.1900 · MFE +88.0% / MAE -100.0%
- **[11:15:40] [ENTRY]** AUTO-ARENA PUT · 1HZ10V (3m) #25969282199 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)