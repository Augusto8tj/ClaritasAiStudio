# Claritas Copilot - Registo de Alterações

Este documento regista a jornada de desenvolvimento e as principais funcionalidades implementadas no Claritas Copilot.

---

### v6.5.0 - Protocolo Supreme (Consolidação de Laboratório)

**Marcos das Etapas 16 a 29 (Estado Atual do Projeto):**
- **Etapa 29 (Segurança & Skew)**: Implementação do **Ollama Host Guard** (anti-SSRF) para proteção de endpoints de inferência e coletor de assimetria de payout para arbitragem estatística em Forex.
- **Etapa 27/28 (FX Resilience)**: Filtro de **Rollover (17h NY)** para evitar artefatos de cotação e varredura de payout multi-ativo.
- **Etapa 26 (Bankroll Lab)**: Simulador de Monte Carlo para análise de ruína comparando Stake Fixo, Kelly Fracionado e Martingale.
- **Etapa 21 (Multiplier Econ)**: Motor de cálculo de lucro líquido em bps (basis points) descontando comissões medidas via sonda de proposal.
- **Etapa 19/20 (OOS & Data)**: Validação fora da amostra (Out-of-Sample) e motor de importação de arquivos massivos (Binance Vision/Kaggle) via ZIP.
- **Etapa 18/24 (Super Report)**: Biblioteca de 150 regras pré-registradas avaliadas com correção de Holm-Bonferroni e testes de permutação por blocos (Placebo).
- **Etapa 17 (Tick Study)**: Implementação da grade de 1s (LOCF) para análise de microestrutura. Identificação de Peak Lag e Remaining Response at Latency.

---

### v6.0.0 - Protocolo Supreme (Mesa Quantitativa Institucional)

**Marcos do Crypto Lab V4.2:**
- **Motor Lead-Lag V6**: Implementação final da arbitragem temporal BTC → ETH, validada por testes de permutação e bootstrap em blocos.
- **Alpha Decay Guard**: Trava de segurança que aborta execuções se a latência fim-a-fim (Sinal → Ordem) superar 4 segundos.
- **HWM (High Water Mark)**: Sistema de proteção de lucro diário com piso adaptativo; trava 50% dos ganhos ao atingir 80% da meta.
- **Interlock de Calibração**: O piloto `DEMO_LIVE` agora exige uma calibração estatística válida (14 dias) salva no Firestore via `CalibrationService`.
- **Cálculo de EV Real**: Integração do Valor Esperado (Expected Value) no veredito do Chairman, combinando confiança da IA com win-rate empírica.

---

### v5.5.0 - Robustez Arquitetural e Documentação Definitiva

**Melhorias Estratégicas e Arquiteturais:**
- **Portal de Arquitetura Centralizado:** O `README.md` principal foi transformado num guia completo.
- **Trailing Stop nos Multiplicadores:** Lógica de proteção de lucro movida para o hook de estratégia, permitindo o arraste dinâmico via ATR.
