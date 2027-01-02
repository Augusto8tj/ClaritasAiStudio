# Relatório de Estudos — Quant Strike Suite

- **Gerado em:** 02/01/2027, 11:11:04
- **Conta:** DEMO | **Ativo Atual:** 1HZ100V
- **Configuração Atual:** Stake $1 | Janela `auto` | Contrato `auto` | EV Mín 0% | Auto-Scalp OFF
- **Auto-Arena:** Consenso Mín 62% | Quórum 2/5 | Ciclo 6s | Auto-trocar ativo: SIM

## 1. Resumo Executivo da Sessão

| Métrica | Valor |
|---|---:|
| Operações Liquidadas (Abertas) | 35 (0) |
| Ganhos / Perdas | 19V / 16D (54.3%) |
| Intervalo de Wilson (95%) | 38.2% – 69.5% |
| P&L Líquido | +$0.49 |
| Profit Factor | 1.03 |
| Expectancy por Ordem | +$0.01 |
| Ganho Médio / Perda Média | +$0.87 / -$1.00 |
| Drawdown Máximo | -$3.55 |
| Tempo Médio em Posição | 55s |
| MFE Médio (Pico Favorável) / MAE Médio | +75.9% / -86.0% |
| Saídas por Scalp Antecipado | 0 |

## 2. Diagnóstico & Recomendações de Ajuste

- Amostra insuficiente para recomendações de ajuste (35/100 operações liquidadas; IC Wilson 95%: 38.2%–69.5%). Aguarde pelo menos 100 amostras por grupo antes de alterar consenso, quórum ou scalp.

## 3. Desempenho por Motor da Auto-Arena

| Motor | Acertos | Erros | Assertividade |
|---|---:|---:|---:|
| Conselho dos 12 Especialistas | 2 | 2 | 50.0% |
| HF Strike Ensemble | 2 | 2 | 50.0% |
| Microestrutura & Regime | 3 | 1 | 75.0% |
| Torneio de Backtesting | 0 | 0 | — |
| Radar Multi-Ativos & Forex | 0 | 1 | 0.0% |
| Pesquisa & Porteiro de Preço | 0 | 0 | — |

## 4. Desempenho por Regime de Mercado

| Regime | Ops | Acerto | P&L (USD) | ROI Médio |
|---|---:|---:|---:|---:|
| Reversão à Média | 27 | 59.3% | +$3.16 | +11.7% |
| Ruído / Neutro | 2 | 50.0% | $-0.12 | -6.0% |
| Tendência Impulsiva | 3 | 33.3% | $-1.12 | -37.3% |
| Tendência Contínua | 3 | 33.3% | $-1.43 | -47.7% |

## 5. Desempenho por Ativo

| Ativo | Ops | Acerto | P&L (USD) |
|---|---:|---:|---:|
| 1HZ100V | 35 | 54.3% | +$0.49 |

## 6. Registro Detalhado de Entradas & Saídas

| Contrato | Hora Entrada | Ativo | Origem | Contrato/Horizonte | Dir | Regime | Consenso | EV | Entrada → Saída | MFE / MAE | Motivo Saída | P&L |
|---|---|---|---|---|---|---|---:|---:|---|---:|---|---:|
| #25958993259 | 09:15:01 | 1HZ100V | Piloto Automático | CALL 20s | RISE | Tendência Impulsiva | — | — | 2504.9400 → 2503.1400 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25958959239 | 09:14:37 | 1HZ100V | Piloto Automático | RESETCALL 20s | RISE | Tendência Contínua | — | — | 2508.2900 → 2506.4100 | +22.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25958915079 | 09:14:03 | 1HZ100V | Piloto Automático | RESETPUT 30s | FALL | Tendência Contínua | — | — | 2507.5100 → 2508.3400 | +16.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25958881099 | 09:13:39 | 1HZ100V | Piloto Automático | RESETCALL 20s | RISE | Tendência Contínua | — | — | 2507.4300 → 2507.2000 | +57.0% / -68.0% | Liquidação Deriv (Ganho) | +$0.57 |
| #25958845619 | 09:13:14 | 1HZ100V | Piloto Automático | CALL 20s | RISE | Tendência Impulsiva | — | — | 2510.0800 → 2508.4700 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25958577639 | 09:10:09 | 1HZ100V | Piloto Automático | PUT 3m | FALL | Reversão à Média | — | — | 2518.1700 → 2511.0100 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25958546299 | 09:09:46 | 1HZ100V | Piloto Automático | CALL 20s | RISE | Reversão à Média | — | — | 2518.8300 → 2518.2900 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25958499559 | 09:09:11 | 1HZ100V | Piloto Automático | PUT 30s | FALL | Tendência Impulsiva | — | — | 2521.4500 → 2517.9700 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25958395379 | 09:07:59 | 1HZ100V | Piloto Automático | CALL 1m | RISE | Ruído / Neutro | — | — | 2522.3800 → 2523.1600 | +88.0% / -56.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25958299039 | 09:06:55 | 1HZ100V | Piloto Automático | CALL 1m | RISE | Reversão à Média | — | — | 2520.5500 → 2522.7800 | +88.0% / -19.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25958200779 | 09:05:51 | 1HZ100V | Piloto Automático | CALL 15s | RISE | Reversão à Média | — | — | 2522.0800 → 2523.3600 | +88.0% / -25.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25958007079 | 09:03:47 | 1HZ100V | Piloto Automático | CALL 2m | RISE | Reversão à Média | — | — | 2526.5200 → 2522.7200 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25957828899 | 09:01:43 | 1HZ100V | Piloto Automático | PUT 2m | FALL | Reversão à Média | — | — | 2526.1900 → 2526.0400 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25957799519 | 09:01:21 | 1HZ100V | Piloto Automático | PUT 5 ticks | FALL | Reversão à Média | — | — | 2528.0500 → 2527.0500 | +90.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.90 |
| #25957743879 | 09:00:42 | 1HZ100V | Piloto Automático | PUT 36s | FALL | Reversão à Média | — | — | 2527.9700 → 2527.0200 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25957710079 | 09:00:21 | 1HZ100V | Piloto Automático | CALL 5 ticks | RISE | Reversão à Média | — | — | 2527.0200 → 2527.2800 | +90.0% / -10.0% | Liquidação Deriv (Ganho) | +$0.90 |
| #25957626479 | 08:59:27 | 1HZ100V | Piloto Automático | PUT 36s | FALL | Reversão à Média | — | — | 2527.7400 → 2529.2500 | +41.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25957569499 | 08:58:47 | 1HZ100V | Piloto Automático | PUT 36s | FALL | Reversão à Média | — | — | 2529.2000 → 2527.6700 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25957386319 | 08:56:40 | 1HZ100V | Piloto Automático | PUT 2m | FALL | Reversão à Média | — | — | 2533.1800 → 2528.9300 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25957216119 | 08:54:36 | 1HZ100V | Piloto Automático | CALL 2m | RISE | Reversão à Média | — | — | 2535.2600 → 2533.4900 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25957156779 | 08:53:53 | 1HZ100V | Piloto Automático | PUT 15s | FALL | Reversão à Média | — | — | 2533.9400 → 2535.1100 | +15.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25957124199 | 08:53:31 | 1HZ100V | Piloto Automático | PUT 15s | FALL | Reversão à Média | — | — | 2536.2000 → 2534.9200 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25957004339 | 08:52:01 | 1HZ100V | Piloto Automático | PUT 5 ticks | FALL | Reversão à Média | — | — | 2534.1400 → 2533.4800 | +90.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.90 |
| #25956823519 | 08:49:55 | 1HZ100V | Piloto Automático | CALL 2m | RISE | Reversão à Média | — | — | 2541.6900 → 2536.2400 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25956559879 | 08:46:56 | 1HZ100V | Piloto Automático | CALL 2m | RISE | Reversão à Média | — | — | 2534.8300 → 2539.0800 | +88.0% / -12.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25956338259 | 08:44:31 | 1HZ100V | Piloto Automático | PUT 2m | FALL | Reversão à Média | — | — | 2535.5600 → 2530.9600 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25956247599 | 08:43:31 | 1HZ100V | Piloto Automático | CALL 5 ticks | RISE | Ruído / Neutro | — | — | 2538.9500 → 2537.5400 | +85.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25956045339 | 08:41:07 | 1HZ100V | Piloto Automático | CALL 2m | RISE | Reversão à Média | — | — | 2539.8300 → 2539.0700 | +82.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25956014719 | 08:40:46 | 1HZ100V | Piloto Automático | PUT 15s | FALL | Reversão à Média | — | — | 2537.5300 → 2537.8200 | +88.0% / -100.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25955917079 | 08:39:34 | 1HZ100V | Piloto Automático | CALL 1m | RISE | Reversão à Média | — | — | 2535.5000 → 2537.3300 | +88.0% / -41.0% | Liquidação Deriv (Ganho) | +$0.88 |
| #25955658519 | 08:36:31 | 1HZ100V | Piloto Automático | PUT 3m | FALL | Reversão à Média | — | — | 2526.0600 → 2534.8600 | +0.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25955617039 | 08:36:00 | 1HZ100V | Piloto Automático | CALL 5 ticks | RISE | Reversão à Média | — | — | 2525.6100 → 2524.5300 | +85.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25955546199 | 08:35:09 | 1HZ100V | Piloto Automático | CALL 5 ticks | RISE | Reversão à Média | — | — | 2523.7900 → 2525.3200 | +90.0% / -80.0% | Liquidação Deriv (Ganho) | +$0.90 |
| #25955479279 | 08:34:21 | 1HZ100V | Piloto Automático | CALL 5 ticks | RISE | Reversão à Média | — | — | 2525.2800 → 2526.0700 | +85.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |
| #25955449339 | 08:34:00 | 1HZ100V | Piloto Automático | CALL 5 ticks | RISE | Reversão à Média | — | — | 2524.5100 → 2524.1100 | +85.0% / -100.0% | Liquidação Deriv (Perda) | $-1.00 |

## 7. Linha do Tempo de Eventos, Vetos & Decisões

- **[09:19:13] [GATE]** Disparo bloqueado (MANUAL) — Limite de 3 perdas seguidas atingido.
- **[09:18:29] [RESEARCH]** Piloto Automático armado (DEMO) — Janela auto · Contrato auto · Auto-Scalp OFF.
- **[09:15:22] [EXIT]** SAÍDA PERDA #25958993259 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 21s · Preço 2504.9400 → 2503.1400 · MFE +82.0% / MAE -100.0%
- **[09:15:01] [ENTRY]** AUTO CALL · 1HZ100V (20s) #25958993259 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:14:59] [EXIT]** SAÍDA PERDA #25958959239 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 22s · Preço 2508.2900 → 2506.4100 · MFE +22.0% / MAE -100.0%
- **[09:14:37] [ENTRY]** AUTO RESETCALL · 1HZ100V (20s) #25958959239 — Conta DEMO · Stake $1.00 · Payout ao vivo 57.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.215 (stake $1.00 · payout 57.0%)
- **[09:14:35] [EXIT]** SAÍDA PERDA #25958915079 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 31s · Preço 2507.5100 → 2508.3400 · MFE +16.0% / MAE -100.0%
- **[09:14:03] [ENTRY]** AUTO RESETPUT · 1HZ100V (30s) #25958915079 — Conta DEMO · Stake $1.00 · Payout ao vivo 57.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.215 (stake $1.00 · payout 57.0%)
- **[09:14:01] [EXIT]** SAÍDA GANHO #25958881099 · 1HZ100V (+$0.57) — Liquidação Deriv (Ganho) · Duração 22s · Preço 2507.4300 → 2507.2000 · MFE +57.0% / MAE -68.0%
- **[09:13:39] [ENTRY]** AUTO RESETCALL · 1HZ100V (20s) #25958881099 — Conta DEMO · Stake $1.00 · Payout ao vivo 57.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.215 (stake $1.00 · payout 57.0%)
- **[09:13:36] [EXIT]** SAÍDA PERDA #25958845619 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 22s · Preço 2510.0800 → 2508.4700 · MFE +82.0% / MAE -100.0%
- **[09:13:14] [ENTRY]** AUTO CALL · 1HZ100V (20s) #25958845619 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:13:11] [EXIT]** SAÍDA GANHO #25958577639 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 182s · Preço 2518.1700 → 2511.0100 · MFE +88.0% / MAE -100.0%
- **[09:10:09] [ENTRY]** AUTO PUT · 1HZ100V (3m) #25958577639 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:10:08] [EXIT]** SAÍDA PERDA #25958546299 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 22s · Preço 2518.8300 → 2518.2900 · MFE +82.0% / MAE -100.0%
- **[09:09:46] [ENTRY]** AUTO CALL · 1HZ100V (20s) #25958546299 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:09:43] [EXIT]** SAÍDA GANHO #25958499559 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 32s · Preço 2521.4500 → 2517.9700 · MFE +88.0% / MAE -100.0%
- **[09:09:11] [ENTRY]** AUTO PUT · 1HZ100V (30s) #25958499559 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:09:01] [EXIT]** SAÍDA GANHO #25958395379 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 62s · Preço 2522.3800 → 2523.1600 · MFE +88.0% / MAE -56.0%
- **[09:07:59] [ENTRY]** AUTO CALL · 1HZ100V (1m) #25958395379 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:07:57] [EXIT]** SAÍDA GANHO #25958299039 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 61s · Preço 2520.5500 → 2522.7800 · MFE +88.0% / MAE -19.0%
- **[09:06:55] [ENTRY]** AUTO CALL · 1HZ100V (1m) #25958299039 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:06:08] [EXIT]** SAÍDA GANHO #25958200779 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 17s · Preço 2522.0800 → 2523.3600 · MFE +88.0% / MAE -25.0%
- **[09:05:51] [ENTRY]** AUTO CALL · 1HZ100V (15s) #25958200779 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:05:49] [EXIT]** SAÍDA PERDA #25958007079 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 122s · Preço 2526.5200 → 2522.7200 · MFE +82.0% / MAE -100.0%
- **[09:03:47] [ENTRY]** AUTO CALL · 1HZ100V (2m) #25958007079 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:03:45] [EXIT]** SAÍDA GANHO #25957828899 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 121s · Preço 2526.1900 → 2526.0400 · MFE +88.0% / MAE -100.0%
- **[09:01:43] [ENTRY]** AUTO PUT · 1HZ100V (2m) #25957828899 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:01:28] [EXIT]** SAÍDA GANHO #25957799519 · 1HZ100V (+$0.90) — Liquidação Deriv (Ganho) · Duração 7s · Preço 2528.0500 → 2527.0500 · MFE +90.0% / MAE -100.0%
- **[09:01:21] [ENTRY]** AUTO PUT · 1HZ100V (5 ticks) #25957799519 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[09:01:20] [EXIT]** SAÍDA GANHO #25957743879 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 38s · Preço 2527.9700 → 2527.0200 · MFE +88.0% / MAE -100.0%
- **[09:00:42] [ENTRY]** AUTO PUT · 1HZ100V (36s) #25957743879 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[09:00:41] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (1s restantes).
- **[09:00:40] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (2s restantes).
- **[09:00:38] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (3s restantes).
- **[09:00:30] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (11s restantes).
- **[09:00:27] [EXIT]** SAÍDA GANHO #25957710079 · 1HZ100V (+$0.90) — Liquidação Deriv (Ganho) · Duração 6s · Preço 2527.0200 → 2527.2800 · MFE +85.0% / MAE -10.0%
- **[09:00:21] [ENTRY]** AUTO CALL · 1HZ100V (5 ticks) #25957710079 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[09:00:05] [EXIT]** SAÍDA PERDA #25957626479 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 37s · Preço 2527.7400 → 2529.2500 · MFE +41.0% / MAE -100.0%
- **[08:59:27] [ENTRY]** AUTO PUT · 1HZ100V (36s) #25957626479 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:59:25] [EXIT]** SAÍDA GANHO #25957569499 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 37s · Preço 2529.2000 → 2527.6700 · MFE +88.0% / MAE -100.0%
- **[08:58:47] [ENTRY]** AUTO PUT · 1HZ100V (36s) #25957569499 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:58:41] [EXIT]** SAÍDA GANHO #25957386319 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 122s · Preço 2533.1800 → 2528.9300 · MFE +88.0% / MAE -100.0%
- **[08:56:40] [ENTRY]** AUTO PUT · 1HZ100V (2m) #25957386319 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:56:38] [EXIT]** SAÍDA PERDA #25957216119 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 122s · Preço 2535.2600 → 2533.4900 · MFE +82.0% / MAE -100.0%
- **[08:54:36] [ENTRY]** AUTO CALL · 1HZ100V (2m) #25957216119 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:54:11] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (3s restantes).
- **[08:54:10] [EXIT]** SAÍDA PERDA #25957156779 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 16s · Preço 2533.9400 → 2535.1100 · MFE +15.0% / MAE -100.0%
- **[08:53:53] [ENTRY]** AUTO PUT · 1HZ100V (15s) #25957156779 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:53:48] [EXIT]** SAÍDA GANHO #25957124199 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 16s · Preço 2536.2000 → 2534.9200 · MFE +88.0% / MAE -100.0%
- **[08:53:31] [ENTRY]** AUTO PUT · 1HZ100V (15s) #25957124199 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:52:08] [EXIT]** SAÍDA GANHO #25957004339 · 1HZ100V (+$0.90) — Liquidação Deriv (Ganho) · Duração 6s · Preço 2534.1400 → 2533.4800 · MFE +90.0% / MAE -100.0%
- **[08:52:01] [ENTRY]** AUTO PUT · 1HZ100V (5 ticks) #25957004339 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[08:51:57] [EXIT]** SAÍDA PERDA #25956823519 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 121s · Preço 2541.6900 → 2536.2400 · MFE +82.0% / MAE -100.0%
- **[08:49:55] [ENTRY]** AUTO CALL · 1HZ100V (2m) #25956823519 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:48:58] [EXIT]** SAÍDA GANHO #25956559879 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 121s · Preço 2534.8300 → 2539.0800 · MFE +88.0% / MAE -12.0%
- **[08:46:56] [ENTRY]** AUTO CALL · 1HZ100V (2m) #25956559879 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:46:33] [EXIT]** SAÍDA GANHO #25956338259 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 121s · Preço 2535.5600 → 2530.9600 · MFE +88.0% / MAE -100.0%
- **[08:44:31] [ENTRY]** AUTO PUT · 1HZ100V (2m) #25956338259 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:43:43] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (9s restantes).
- **[08:43:41] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (11s restantes).
- **[08:43:40] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (12s restantes).
- **[08:43:39] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (13s restantes).
- **[08:43:38] [EXIT]** SAÍDA PERDA #25956247599 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 6s · Preço 2538.9500 → 2537.5400 · MFE +85.0% / MAE -100.0%
- **[08:43:31] [ENTRY]** AUTO CALL · 1HZ100V (5 ticks) #25956247599 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[08:43:09] [EXIT]** SAÍDA PERDA #25956045339 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 122s · Preço 2539.8300 → 2539.0700 · MFE +82.0% / MAE -100.0%
- **[08:41:07] [ENTRY]** AUTO CALL · 1HZ100V (2m) #25956045339 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:41:03] [EXIT]** SAÍDA GANHO #25956014719 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 17s · Preço 2537.5300 → 2537.8200 · MFE +88.0% / MAE -100.0%
- **[08:40:46] [ENTRY]** AUTO PUT · 1HZ100V (15s) #25956014719 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:40:36] [EXIT]** SAÍDA GANHO #25955917079 · 1HZ100V (+$0.88) — Liquidação Deriv (Ganho) · Duração 61s · Preço 2535.5000 → 2537.3300 · MFE +88.0% / MAE -41.0%
- **[08:39:34] [ENTRY]** AUTO CALL · 1HZ100V (1m) #25955917079 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:39:33] [EXIT]** SAÍDA PERDA #25955658519 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 182s · Preço 2526.0600 → 2534.8600 · MFE +0.0% / MAE -100.0%
- **[08:36:31] [ENTRY]** AUTO PUT · 1HZ100V (3m) #25955658519 — Conta DEMO · Stake $1.00 · Payout ao vivo 88.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.060 (stake $1.00 · payout 88.0%)
- **[08:36:12] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (8s restantes).
- **[08:36:11] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (9s restantes).
- **[08:36:10] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (10s restantes).
- **[08:36:10] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (11s restantes).
- **[08:36:07] [EXIT]** SAÍDA PERDA #25955617039 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 7s · Preço 2525.6100 → 2524.5300 · MFE +85.0% / MAE -100.0%
- **[08:36:00] [ENTRY]** AUTO CALL · 1HZ100V (5 ticks) #25955617039 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[08:35:23] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (7s restantes).
- **[08:35:20] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (9s restantes).
- **[08:35:19] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (10s restantes).
- **[08:35:18] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (11s restantes).
- **[08:35:17] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (12s restantes).
- **[08:35:16] [EXIT]** SAÍDA GANHO #25955546199 · 1HZ100V (+$0.90) — Liquidação Deriv (Ganho) · Duração 7s · Preço 2523.7900 → 2525.3200 · MFE +90.0% / MAE -80.0%
- **[08:35:09] [ENTRY]** AUTO CALL · 1HZ100V (5 ticks) #25955546199 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[08:34:28] [EXIT]** SAÍDA PERDA #25955479279 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 7s · Preço 2525.2800 → 2526.0700 · MFE +85.0% / MAE -100.0%
- **[08:34:21] [ENTRY]** AUTO CALL · 1HZ100V (5 ticks) #25955479279 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[08:34:16] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (4s restantes).
- **[08:34:16] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (5s restantes).
- **[08:34:14] [GATE]** Disparo bloqueado (AUTO) — Cooldown ativo (6s restantes).
- **[08:34:07] [EXIT]** SAÍDA PERDA #25955449339 · 1HZ100V (-$1.00) — Liquidação Deriv (Perda) · Duração 7s · Preço 2524.5100 → 2524.1100 · MFE +85.0% / MAE -100.0%
- **[08:34:00] [ENTRY]** AUTO CALL · 1HZ100V (5 ticks) #25955449339 — Conta DEMO · Stake $1.00 · Payout ao vivo 90.0% · sem vantagem comprovada · custo esperado desta ordem: -$0.050 (stake $1.00 · payout 90.0%)
- **[08:33:52] [RESEARCH]** Piloto Automático armado (DEMO) — Janela auto · Contrato auto · Auto-Scalp OFF.