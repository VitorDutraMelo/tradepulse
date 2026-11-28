# ADR-0007 — Aquecimento da EMA 200 e janela contígua de análise

- **Data:** 28/11/2026 · **Estado:** Aceita para implementação (A.3); o mínimo definitivo de velas continua na decisão N.8 · **Bloco:** A.3/A.4

## Contexto

O motor M5 e o contexto M15 liam 260 velas e calculavam a EMA 200 com semente por média simples
(SMA). Com 260 velas a semente ainda representa `(1 − 2/201)^60 ≈ 54,9%` do último valor. Em uma
simulação (2.000 passeios aleatórios sintéticos, `ATR 14` como escala), o erro mediano da EMA 200
de 260 velas em relação à EMA convergida foi de **0,47 ATR** (p95 1,39 ATR), com 3,8% de inversões
do lado `close × EMA 200` e 3,9% de mudanças no filtro de distância de 0,20 ATR. O erro é do mesmo
tamanho que o próprio limite da regra.

Além disso, a exigência "todas as 260 velas contíguas" vinha do tamanho da leitura, não da regra
documentada ("250 velas fechadas e contíguas").

## Decisão

1. A leitura passa a **999 velas fechadas** (limite do cache; a IQ devolve no máximo 1000 incluindo a aberta), no M5 e no M15.
2. Os indicadores usam **somente a janela contígua mais recente** (`trailing_contiguous_window`). Nenhum cálculo atravessa uma lacuna e nenhum dado é preenchido.
3. O mínimo continua **250 velas contíguas** (`REQUIRED_CLOSED_CANDLES`). Se a janela contígua mais recente tiver menos de 250, o resultado é `DATA_INSUFFICIENT` (M5) ou `NEUTRAL` com `neutralCause = DATA_INSUFFICIENT` (M15).
4. A convergência é **informada**, não filtrada: `indicatorQuality.ema200SeedWeight` e `ema200Convergence` (`CONVERGED` se o peso da semente for ≤ 1%, o que exige 661 velas; `WARMING_UP` caso contrário).

## Consequências

- Com 999 velas contíguas o peso da semente cai para 0,034% (erro mediano ≈ 0,000 ATR na simulação).
- Lacunas antigas (fora das 250 velas mais recentes) deixam de bloquear a análise, porque não entram no cálculo. Antes elas bloqueavam porque o código exigia todas as 260 contíguas. Isso muda a disponibilidade de dados, não uma regra estratégica, e está registrado para ratificação em N.8.
- Uma janela de 250 a 660 velas continua sendo analisada, mas aparece como `WARMING_UP`. A decisão de exigir convergência (por exemplo, 661 velas) fica para a engenharia (N.8). Não foi aplicada aqui porque seria um novo filtro.
- Cada análise M5 lê 999 velas M5 e 999 velas M15, em vez de 261. O impacto na latência real ainda não foi medido (`validate:live`).
