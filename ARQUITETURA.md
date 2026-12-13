# Claritas Copilot - Arquitetura Técnica: Protocolo Supreme V6.5

Este documento detalha a arquitetura do sistema **Claritas Copilot**, um ambiente de trading de alta frequência e laboratório de pesquisa quantitativa impulsionado por um motor cognitivo multicamada.

---

## 1. Filosofia de Design: O Cérebro Quantitativo

O sistema opera sob o modelo de **consenso adaptativo, consciente do contexto de mercado (regime-aware) e em constante evolução**.

**Princípios Fundamentais:**

1.  **Contexto é Rei**: O sistema identifica o **regime de mercado** (Trending, Ranging, Breakout) antes de ativar especialistas.
2.  **Soberania Lead-Lag**: No Crypto Lab, o Bitcoin atua como o líder gravitacional. A tese de arbitragem busca capturar o atraso (lag) de resposta das Altcoins.
3.  **Rigor Estatístico Profissional**: Toda regra é submetida ao "Tribunal Estatístico":
    *   **Wilson Score**: Para limites inferiores de win-rate.
    *   **Holm-Bonferroni**: Para controle de falsos positivos em testes múltiplos.
    *   **Placebo Circular (Permutação)**: Para garantir que o lucro não é fruto da deriva do mercado.
4.  **Governança de Risco (HWM)**: O uso do High Water Mark garante o travamento de lucros, protegendo o capital após atingir metas de performance.

---

## 2. Camada de Segurança (Anti-SSRF)

Implementado na Etapa 29, o **Ollama Host Guard** (`src/lib/ollama-host-guard.ts`) protege o servidor contra exploração de rede interna. O sistema opera em modo **Fail-Closed**, permitindo apenas conexões para hosts autorizados na lista `LOCAL_DEFAULT` ou via variável de ambiente `OLLAMA_ALLOWED_HOSTS`.

---

## 3. Fluxo de Decisão Institucional
1.  **Sinal**: O Sentinel detecta uma anomalia estatística (Score > 75).
2.  **Auditoria**: O Conselho de IA (Ollama) avalia o Dossier de Telemetria (Momentum, Risco, Memória).
3.  **Validação**: O sistema verifica o **Piso de Lucro (HWM)**, o **Alpha Decay (Latência)** e o **Interlock de Calibração**.
4.  **Execução**: Se aprovado, a ordem é enviada com stake ajustado pelo Critério de Kelly.
