# APM > Deployments: detalhe compara a versão anterior com a nova

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:33 UTC (run `s6af14d17002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/deployments/02-detalhe-compara-versoes/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 437 s

## Objetivo

Ao abrir um deploy, a pessoa vê antes x depois: quantas requisições em cada versão, a taxa de erro por operação e o motivo do veredito.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink de deployments ativo

## Passos

1. Enviar 120 req em 1.0.0 sem erro e 80 req em 2.0.0 com 40 erros (`GET /api/items`)
2. Esperar o veredito na API
3. Abrir APM > Deployments, filtrar pelo api e clicar na linha
4. Conferir URL, título, KPIs e a tabela Operations
5. Clicar em "Service <api>"

## Entrada (valores exatos)

- `qa-s-<RUN>-api` v1.0.0: 120 x `GET /api/items` 20 ms sem erro
- v2.0.0: 80 x `GET /api/items` 20 ms, 40 com erro (50 %)

`<RUN>` nesta execução: `s6af14d17002`.

## Resultado esperado

1. URL `/deployments/<id>`
2. Título com `1.0.0 → 2.0.0`
3. KPI "Requests, previous → new" = `120 → 80`
4. Operations: `GET /api/items` com taxa de erro 0% → 50% e um motivo
5. Botão do serviço leva a `/services/<api>`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego 1.0.0 aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do tráfego 2.0.0 aceita (HTTP 200) | ok | 200,200 |
| 4 | API | API: deployment 2.0.0 com veredito | ok | regression |
| 5 | UX | abrir /deployments: utilizável em < 5 s | ok | 2.8 s |
| 6 | Tela | digitar "qa-s-s6af14d17002-api" em "Filter by service or version" | ok |  |
| 7 | Tela | abrir a linha "qa-s-s6af14d17002-api" | ok |  |
| 8 | Tela | URL contém /\/deployments\/9a1f2ecc6c7120f6/ | ok | /deployments/9a1f2ecc6c7120f6 |
| 9 | Tela | detalhe com a transição e a comparação | ok |  |
| 10 | Tela | KPI Requests, previous → new = 120 → 80 | ok | {"Verdict":"Regression latest at 5 min","Compared with":"Baseline (30 min before)","Requests, previous → new":"120 → 80","Traffic on the new version":"100%"} |
| 11 | Tela | Operations: linha GET /api/items | ok | GET /api/items \| Regression \| baseline \| 120 → 80 \| 0% → 50% +50.00 pp \| 18 ms → 18 ms 0% \| 24 ms → 24 ms 0% \| error rate +50.00 pp (0.00% -> 50.00%, z=8.66) \| Traces |
| 12 | Tela | Operations: requisições 120 → 80 | ok | 120 → 80 |
| 13 | Tela | Operations: taxa de erro 0% → 50% | ok | 0% → 50% +50.00 pp |
| 14 | Tela | Operations: motivo do veredito preenchido | ok | error rate +50.00 pp (0.00% -> 50.00%, z=8.66) |
| 15 | Tela | clicar em "Service qa-s-s6af14d17002-api" | ok |  |
| 16 | Tela | URL contém /\/services\/qa-s-s6af14d17002-api/ | ok | /services/qa-s-s6af14d17002-api?env=qa-scn |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Operações: GET /api/items antes x depois: [results/01-detalhe-operacoes.png](results/01-detalhe-operacoes.png)

  ![Operações: GET /api/items antes x depois](results/01-detalhe-operacoes.png)
- Veredito e requisições 120 → 80: [results/02-detalhe-kpis.png](results/02-detalhe-kpis.png)

  ![Veredito e requisições 120 → 80](results/02-detalhe-kpis.png)
- Saída completa: [results/result.json](results/result.json)
