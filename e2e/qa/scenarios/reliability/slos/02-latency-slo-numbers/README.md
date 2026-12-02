# Reliability > SLOs: números do SLO de latência

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:08 UTC (run `s6af13939008`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/reliability/slos/02-slo-de-latencia-numeros/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 14 verificações ok, 0 falhas, 0 ressalvas de UX | 41 s

## Objetivo

Um SLO "90 % das requisições em até 250 ms" sobre 200 requisições com 30 lentas (400 ms) mostra SLI 85 %, orçamento -50 %, burn rate e a definição do evento bom, como o SLO de latência do Datadog/Dynatrace.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink de SLI por minuto ativo

## Passos

1. Enviar 200 requisições `web -> busca` (30 com 400 ms, 170 com 20 ms, 10 erros rápidos)
2. Criar pela API o SLO de latência (250 ms, 90 %, 7 dias) e esperar contar 200
3. Abrir `/slos/<id>?range=1h`
4. Conferir KPIs, definição e alertas multiwindow

## Entrada (valores exatos)

- `qa-s-<RUN>-busca`: 200 x `GET /api/cart`, 30 com 400 ms
- SLO `qa-s-<RUN>-busca-latencia`: latency, limiar 250 ms, objetivo 90 %, 7 dias
- Esperado: 170/200 = 85 %; orçamento 10 % = 20 lentas permitidas, 30 lentas = 1,5x consumido, restante -50 %

`<RUN>` nesta execução: `s6af13939008`.

## Resultado esperado

1. API: total 200, good 170, SLI 0,85, restante -0,5, burn rate 1h > 1
2. Tela: SLI 85% / 90%, orçamento -50%, "Latency ≤ 250 ms" e "span duration ≤ 250 ms" na definição
3. Tabela de burn-rate alerts presente

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | preview do SLO conta 200 requisições | ok | 200 (HTTP 200) |
| 4 | API | criar o SLO pela API | ok | HTTP 201  |
| 5 | API | API: 170 bons de 200, SLI 0,85, restante -0,5 | ok | 170/200 sli 0.85 rest -0.5 |
| 6 | API | API: burn rate 1h acima de 1x | ok | {"1d":1.5,"1h":1.5,"2h":1.5,"30m":1.5,"3d":1.5,"5m":1.5,"6h":1.5,"window":1.5} |
| 7 | UX | abrir /slos/23179522f439af3e: utilizável em < 5 s | ok | 2.7 s |
| 8 | Tela | KPIs: SLI 85% / 90% e orçamento -50% | ok |  |
| 9 | Tela | definição com o limiar de 250 ms | ok |  |
| 10 | Tela | tabelas de burn rate | ok |  |
| 11 | Tela | KPI "Burn rate (1 hour)" igual à API | ok | tela 1.50× / API 1.50× |
| 12 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 13 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 14 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- SLO de latência: SLI 85%, orçamento -50%: [results/01-kpis.png](results/01-kpis.png)

  ![SLO de latência: SLI 85%, orçamento -50%](results/01-kpis.png)
- Definição do evento bom: [results/02-definicao.png](results/02-definicao.png)

  ![Definição do evento bom](results/02-definicao.png)
- Saída completa: [results/result.json](results/result.json)
