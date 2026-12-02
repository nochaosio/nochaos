# APM > Traces

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:40 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/apm/traces/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 39 verificações ok, 0 falhas, 1 ressalvas de UX | 29 s

## Objetivo

Verificar a busca de traces (serviço, operação, só erros, duração) e o detalhe de um trace com a árvore de spans exata.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 30 requisições `web -> api` (5 com erro; 3 spans por trace)
2. Listar serviços e operações de trace
3. Buscar traces do api (todas e só erros)
4. Buscar com duração mínima 100 ms
5. Abrir o detalhe de um trace
6. Abrir `/traces` com o filtro de serviço, `/traces/<id>` e o estado vazio

## Entrada (valores exatos)

- `qa-tr-<RUN>-web` -> `qa-tr-<RUN>-api`, 25 x `GET /api/cart` 20 ms + 5 x `GET /api/cart` com erro de 250 ms (exceção `TimeoutError: upstream timeout`), de 3 min atrás em diante
- Spans por trace: CLIENT (web), SERVER (api), `SELECT orders` (db)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. `/api/traces/services` contém web e api
2. operação `GET /api/cart` listada
3. 30 traces do api; 5 com o filtro de erro
4. com duração >= 100 ms: 5 traces
5. detalhe com 3 spans, 2 serviços
6. tela lista os traces e o waterfall mostra `SELECT orders`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | serviços de trace: web e api | ok |  |
| 4 | API | operações do api: GET /api/cart | ok | ["GET /api/cart","SELECT orders"] |
| 5 | API | busca: 30 traces do api | ok | 30 de 30 |
| 6 | API | busca: só erros = 5 | ok | 5 de 5 |
| 7 | API | busca: duração mínima 100ms = 5 | ok | HTTP 200 5 de 5 |
| 8 | API | detalhe: 3 spans | ok | HTTP 200, 3 spans, disponível 12 s depois de aparecer na busca |
| 9 | UX | trace listado na busca abre na hora (sem 404) | ressalva | HTTP 404 "trace not found (it may be older than your retention)"; abriu após 12 s |
| 10 | API | trace id inválido não é 5xx | ok | HTTP 400 |
| 11 | Tela | Traces (busca): renderiza sem erro de tela | ok | 6905 chars, em /traces |
| 12 | Tela | Traces (busca): mostra os dados enviados | ok | GET /api/cart |
| 13 | UX | Traces (busca) [dark]: sem erros no console | ok |  |
| 14 | UX | Traces (busca) [dark]: sem chamadas de API falhando | ok |  |
| 15 | UX | Traces (busca) [dark]: utilizável em < 5 s | ok | 0.8 s, dados em 0.8 s |
| 16 | UX | Traces (busca) [light]: sem erros no console | ok |  |
| 17 | UX | Traces (busca) [light]: sem chamadas de API falhando | ok |  |
| 18 | UX | Traces (busca) [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 19 | UX | Traces (busca) [mobile]: sem erros no console | ok |  |
| 20 | UX | Traces (busca) [mobile]: sem chamadas de API falhando | ok |  |
| 21 | UX | Traces (busca) [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 22 | UX | Traces (busca) [390px]: sem rolagem horizontal | ok | 0px |
| 23 | Tela | Traces (só erros): renderiza sem erro de tela | ok | 4182 chars, em /traces |
| 24 | Tela | Traces (só erros): mostra os dados enviados | ok | GET /api/cart |
| 25 | UX | Traces (só erros) [dark]: sem erros no console | ok |  |
| 26 | UX | Traces (só erros) [dark]: sem chamadas de API falhando | ok |  |
| 27 | UX | Traces (só erros) [dark]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 28 | Tela | Trace detail: renderiza sem erro de tela | ok | 422 chars, em /traces/fe32634e407d829527b633fafdbcc345 |
| 29 | Tela | Trace detail: mostra os dados enviados | ok | SELECT orders, Waterfall |
| 30 | UX | Trace detail [dark]: sem erros no console | ok |  |
| 31 | UX | Trace detail [dark]: sem chamadas de API falhando | ok |  |
| 32 | UX | Trace detail [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 33 | UX | Trace detail [light]: sem erros no console | ok |  |
| 34 | UX | Trace detail [light]: sem chamadas de API falhando | ok |  |
| 35 | UX | Trace detail [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 36 | UX | Trace detail [mobile]: sem erros no console | ok |  |
| 37 | UX | Trace detail [mobile]: sem chamadas de API falhando | ok |  |
| 38 | UX | Trace detail [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 39 | UX | Trace detail [390px]: sem rolagem horizontal | ok | 0px |
| 40 | UX | Traces sem resultado: estado vazio explicado | ok | APM Traces Search distributed traces by service, operation, status and duration. qa-vazio Past 15 minutes Open in Jaeger UI Service apm-r6aea4be9-api apm-r6aea4 |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)
- detalhe logo após a busca listar o trace: HTTP 404 trace not found (it may be older than your retention)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/traces?service=qa-tr-q6aed13a9-api&range=15m` | desktop, tema escuro | 0.8 s | 0.8 s | sim | 0 | 0 | - |
| `/traces?service=qa-tr-q6aed13a9-api&range=15m` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/traces?service=qa-tr-q6aed13a9-api&range=15m` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |
| `/traces?service=qa-tr-q6aed13a9-api&range=15m&errors=true` | desktop, tema escuro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/traces/fe32634e407d829527b633fafdbcc345` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/traces/fe32634e407d829527b633fafdbcc345` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/traces/fe32634e407d829527b633fafdbcc345` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[média] Trace recém-listado na busca abre com 404 "trace not found (it may be older than your retention)"**. O trace aparece em /api/traces/search mas /api/traces/<id> responde 404 por ~12 s; a mensagem culpa a retenção. Reproduzido no run q6aed13a9.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Resultado da busca de traces do api: [results/01-traces-lista.png](results/01-traces-lista.png)

  ![Resultado da busca de traces do api](results/01-traces-lista.png)
- Duração ao longo do tempo: [results/02-traces-histograma.png](results/02-traces-histograma.png)

  ![Duração ao longo do tempo](results/02-traces-histograma.png)
- Resultado da busca de traces do api (tema claro): [results/03-traces-lista-light.png](results/03-traces-lista-light.png)

  ![Resultado da busca de traces do api (tema claro)](results/03-traces-lista-light.png)
- Resultado da busca de traces do api (celular 390 px): [results/04-traces-lista-mobile.png](results/04-traces-lista-mobile.png)

  ![Resultado da busca de traces do api (celular 390 px)](results/04-traces-lista-mobile.png)
- Filtro "Errors only": 5 traces: [results/05-traces-so-erros.png](results/05-traces-so-erros.png)

  ![Filtro "Errors only": 5 traces](results/05-traces-so-erros.png)
- Waterfall do trace: web CLIENT, api SERVER, SELECT orders: [results/06-trace-waterfall.png](results/06-trace-waterfall.png)

  ![Waterfall do trace: web CLIENT, api SERVER, SELECT orders](results/06-trace-waterfall.png)
- Duração, spans e serviços do trace: [results/07-trace-kpis.png](results/07-trace-kpis.png)

  ![Duração, spans e serviços do trace](results/07-trace-kpis.png)
- Waterfall do trace: web CLIENT, api SERVER, SELECT orders (tema claro): [results/08-trace-waterfall-light.png](results/08-trace-waterfall-light.png)

  ![Waterfall do trace: web CLIENT, api SERVER, SELECT orders (tema claro)](results/08-trace-waterfall-light.png)
- Waterfall do trace: web CLIENT, api SERVER, SELECT orders (celular 390 px): [results/09-trace-waterfall-mobile.png](results/09-trace-waterfall-mobile.png)

  ![Waterfall do trace: web CLIENT, api SERVER, SELECT orders (celular 390 px)](results/09-trace-waterfall-mobile.png)
- Estado vazio da busca: [results/10-traces-vazio.png](results/10-traces-vazio.png)

  ![Estado vazio da busca](results/10-traces-vazio.png)
- Saída completa: [results/result.json](results/result.json)
