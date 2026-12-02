# APM > Failure patterns: detalhe do retry storm com os números

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:43 UTC (run `s6af14f77001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/failure-patterns/02-detalhe-com-numeros-de-retry/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 18 s

## Objetivo

Ao abrir o episódio, a pessoa precisa das evidências: quantas chamadas, quantas foram repetição, quantas tentativas por requisição, e um caminho para o mapa.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink de failure patterns ativo

## Passos

1. Enviar o retry storm (12 req x 3 tentativas, 2 falham com 503)
2. Esperar o padrão na API
3. Abrir a lista, filtrar pelo api e clicar na linha
4. Conferir URL, título, resumo sob o título e "Retry figures"
5. Clicar em "Service map"

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`: 12 requisições, 36 chamadas `POST /api/payments`, 24 com 503 (66,7 %), 24 repetições (`http.request.resend_count` 1 e 2)

`<RUN>` nesta execução: `s6af14f77001`.

## Resultado esperado

1. URL `/failure-patterns/<id>`
2. Título "Retry storm web → api", resumo da API na linha sob o título
3. Retry figures: Calls 36, Retry calls 24, Retried requests 12, 3.0× tentativas por requisição repetida
4. "Service map" leva a `/service-map?service=<api>`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do retry storm aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: retry storm web -> api detectado | ok | qa-s-s6af14f77001-web retried qa-s-s6af14f77001-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests) |
| 4 | API | API: 36 chamadas, 24 repetições, 12 requisições repetidas | ok | calls 36, retry_calls 24, retried 12 |
| 5 | UX | abrir /failure-patterns: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | digitar "qa-s-s6af14f77001-api" em "Filter by service or text" | ok |  |
| 7 | Tela | clicar na linha do episódio | ok |  |
| 8 | Tela | URL contém /\/failure-patterns\/30372f6f8e355b70/ | ok | /failure-patterns/30372f6f8e355b70 |
| 9 | Tela | detalhe com título, figuras e histograma | ok |  |
| 10 | Tela | resumo da API na linha sob o título | ok | qa-s-s6af14f77001-web retried qa-s-s6af14f77001-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests) |
| 11 | Tela | Retry figures: Calls 36 | ok | {"Peak retry ratio (one minute)":"67%","Retry ratio over the episode":"67%","Attempts per retried request":"3.0×","Retried requests":"12","Retry calls":"24","Calls":"36","Error rate of the calls":"67%","":"24"} |
| 12 | Tela | Retry figures: Retry calls 24 | ok | 24 |
| 13 | Tela | Retry figures: Retried requests 12 | ok | 12 |
| 14 | Tela | Retry figures: 3.0× tentativas por requisição repetida | ok | 3.0× |
| 15 | Tela | clicar em "Service map" | ok |  |
| 16 | Tela | URL contém /\/service-map.*service=qa-s-s6af14f77001-api/ | ok | /service-map?service=qa-s-s6af14f77001-api |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- evidência da API: {"calls":36,"retry_calls":24,"retried_requests":12,"attempts":3,"error_rate":0.667,"explicit_resends":24}

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Figuras do retry storm: [results/01-retry-figures.png](results/01-retry-figures.png)

  ![Figuras do retry storm](results/01-retry-figures.png)
- Tentativas por requisição: [results/02-histograma.png](results/02-histograma.png)

  ![Tentativas por requisição](results/02-histograma.png)
- Saída completa: [results/result.json](results/result.json)
