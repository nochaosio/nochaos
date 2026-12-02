# APM > Errors: abrir um grupo e ver o stack trace

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:31 UTC (run `s6af14c9e001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/errors/02-abrir-grupo-stack-trace/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 20 verificações ok, 0 falhas, 0 ressalvas de UX | 42 s

## Objetivo

Quem investiga um erro abre o grupo e precisa do stack trace, de quantas vezes aconteceu e de um trace real para seguir.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `web -> api`: 4 x `GET /api/stock` com `DbTimeout: pool exhausted` e 6 sem erro
2. Abrir APM > Errors, filtrar pelo api
3. Clicar na linha DbTimeout
4. Conferir URL, título, mensagem, Total occurrences 4, Stack trace com `app.js:42`
5. Clicar em "Open" num trace de exemplo

## Entrada (valores exatos)

- `qa-s-<RUN>-api`, 4 x `GET /api/stock` com exceção `DbTimeout: pool exhausted`, stack `at handler (<api>/app.js:42:7)`
- 6 x `GET /api/stock` sem erro

`<RUN>` nesta execução: `s6af14c9e001`.

## Resultado esperado

1. URL `/errors/<fingerprint>`
2. Título DbTimeout, linha sob o título `pool exhausted`
3. Total occurrences 4; Service / operation com o api e `GET /api/stock`
4. Stack trace com `app.js:42:7` e `router.js:10:3`
5. "Open" leva a `/traces/<id>` de um dos 4 traces com erro

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: grupo DbTimeout com 4 | ok | 4 |
| 4 | UX | abrir /errors: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | digitar "qa-s-s6af14c9e001-api" em "Filter by service" | ok |  |
| 6 | Tela | abrir a linha "DbTimeout" | ok |  |
| 7 | Tela | URL contém /\/errors\/1241f7098aff7543/ | ok | /errors/1241f7098aff7543 |
| 8 | Tela | detalhe com título, stack trace e traces de exemplo | ok |  |
| 9 | Tela | linha sob o título: "pool exhausted" | ok | pool exhausted |
| 10 | Tela | Total occurrences 4 | ok | {"Total occurrences":"4","Service / operation":"qa-s-s6af14c9e001-api GET /api/stock","First seen":"2 min ago","Last seen":"2 min ago"} |
| 11 | Tela | Service / operation: api GET /api/stock | ok | qa-s-s6af14c9e001-api GET /api/stock |
| 12 | Tela | stack trace com app.js:42:7 e router.js:10:3 | ok |  |
| 13 | Tela | traces de exemplo são dos 4 com erro | ok | 4 exemplos |
| 14 | UX | trace de exemplo abre na hora (issue #66) | ok |  |
| 15 | Tela | clicar em "Open" | ok |  |
| 16 | Tela | URL contém /\/traces\/[0-9a-f]{32}/ | ok | /traces/194681c7cfd660742da9720ec24d7715 |
| 17 | Tela | trace de exemplo abre com o waterfall do api | ok |  |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Stack trace do grupo DbTimeout: [results/01-stack.png](results/01-stack.png)

  ![Stack trace do grupo DbTimeout](results/01-stack.png)
- Saída completa: [results/result.json](results/result.json)
