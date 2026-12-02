# APM > Traces: abrir um trace com erro e ver o waterfall e a exceção

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:28 UTC (run `s6af14bd8001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/traces/03-abrir-trace-waterfall-excecao/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 20 verificações ok, 0 falhas, 1 ressalvas de UX | 30 s

## Objetivo

Da lista ao detalhe com um clique: o trace mostra seu id, a árvore de spans exata e a exceção no span que falhou, como no APM do New Relic/Datadog.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `web -> api`: 1 x `GET /api/cart` com erro (`TimeoutError: upstream timeout`) e 4 sem erro
2. Abrir `/traces?service=<api>&errors=true`
3. Clicar na linha
4. Conferir URL `/traces/<id>`, id e Copy na linha sob o título, Spans 3, Services 2
5. Conferir o waterfall com `SELECT orders`
6. Clicar no span SERVER do api e conferir a exceção em Events

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 1 x `GET /api/cart` 250 ms com HTTP 500 e exceção `TimeoutError: upstream timeout`
- 4 x `GET /api/cart` 20 ms sem erro
- spans por trace: CLIENT (web), SERVER (api), `SELECT orders` (postgresql)

`<RUN>` nesta execução: `s6af14bd8001`.

## Resultado esperado

1. URL `/traces/<id do trace com erro>`
2. Linha sob o título: `Trace <id>` e botão Copy
3. Spans 3, Services 2, selo "2 errors" (o CLIENT do web e o SERVER do api têm status de erro)
4. Waterfall com web, api e `SELECT orders`
5. Painel do span api: badge error, `exception.type=TimeoutError`, `upstream timeout`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: busca lista o trace com erro | ok | cd47bab7724a9c178057125b395e6a16 |
| 4 | API | API: detalhe do trace disponível | ok | 19 s |
| 5 | API | API: resumo do detalhe com 2 spans de erro (CLIENT do web e SERVER do api, como a busca) | ok | summary.errors=2, busca errors=2 |
| 6 | UX | trace listado na busca abre na hora (issue #66) | ressalva | HTTP 404 na 1ª tentativa; abriu após 19 s |
| 7 | UX | abrir /traces: utilizável em < 5 s | ok | 2.5 s |
| 8 | Tela | Errors only lista o trace com erro | ok |  |
| 9 | Tela | abrir a linha "GET /api/cart" | ok |  |
| 10 | Tela | URL contém /\/traces\/cd47bab7724a9c178057125b395e6a16/ | ok | /traces/cd47bab7724a9c178057125b395e6a16?range=15m |
| 11 | Tela | detalhe abre com o waterfall | ok |  |
| 12 | Tela | linha sob o título: "Trace <id>" e Copy | ok | Trace cd47bab7724a9c178057125b395e6a16 Copy |
| 13 | Tela | selo de erro ao lado do título ("2 errors": CLIENT e SERVER falharam) | ok | 2 errors |
| 14 | Tela | KPIs: Spans 3 e Services 2 | ok | {"Duration":"254 ms","Spans":"3","Services":"2","Started":"01:26:39"} |
| 15 | Tela | waterfall: web, api e SELECT orders | ok |  |
| 16 | Tela | clicar no span SERVER do api | ok |  |
| 17 | Tela | painel do span: evento de exceção TimeoutError | ok |  |
| 18 | Tela | painel do span com badge error | ok | error |
| 19 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 20 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 21 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Waterfall: web CLIENT, api SERVER, SELECT orders: [results/01-waterfall.png](results/01-waterfall.png)

  ![Waterfall: web CLIENT, api SERVER, SELECT orders](results/01-waterfall.png)
- Span do api com a exceção TimeoutError: [results/02-span-excecao.png](results/02-span-excecao.png)

  ![Span do api com a exceção TimeoutError](results/02-span-excecao.png)
- Saída completa: [results/result.json](results/result.json)
