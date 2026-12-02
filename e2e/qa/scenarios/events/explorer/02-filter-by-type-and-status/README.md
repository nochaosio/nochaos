# Events > Event explorer: filtrar por tipo, status e origem

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:51 UTC (run `s6af1354d015`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/events/explorer/02-filtrar-por-tipo-e-status/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 26 verificações ok, 0 falhas, 0 ressalvas de UX | 11 s

## Objetivo

As facetas mostram as contagens exatas por tipo/status/origem; clicar num valor filtra a lista e vai para a URL; "clear" desfaz.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar os 21 eventos com `run=qa-s-<RUN>-evf`
2. Abrir `/events?q=<run>&range=15m`
3. Conferir as contagens das facetas
4. Clicar em `payment.failed` (Event type)
5. Clicar em "clear" e depois em `success` (Status) e `mobile` (Source)

## Entrada (valores exatos)

- tipos 10/6/4/1; status success 10, error 4, warning 1; origem web 12, mobile 8, billing 1

`<RUN>` nesta execução: `s6af1354d015`.

## Resultado esperado

1. Facetas com 10/6/4, success 10, error 4, web 12, mobile 8
2. `type=` na URL e 4 linhas
3. success + mobile: 4 linhas (`status=success&source=mobile`)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 21 eventos NDJSON aceitos (HTTP 200) | ok | HTTP 200  |
| 3 | API | API: 21 eventos nas facetas | ok | 21 |
| 4 | UX | abrir /events: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | tela mostra 21 events | ok |  |
| 6 | Tela | faceta checkout.completed = 10 | ok | qa.qa-s-s6af1354d015-evf.checkout.completed 10 |
| 7 | Tela | faceta user.signup = 6 | ok | qa.qa-s-s6af1354d015-evf.user.signup 6 |
| 8 | Tela | faceta payment.failed = 4 | ok | qa.qa-s-s6af1354d015-evf.payment.failed 4 |
| 9 | Tela | faceta success = 10 | ok | success 10 |
| 10 | Tela | faceta error = 4 | ok | error 4 |
| 11 | Tela | faceta web = 12 | ok | web 12 |
| 12 | Tela | faceta mobile = 8 | ok | mobile 8 |
| 13 | Tela | clicar em "qa.qa-s-s6af1354d015-evf.payment.failed" | ok |  |
| 14 | Tela | URL contém /type=qa\.qa-s-s6af1354d015-evf\.payment\.failed/ | ok | /events?q=qa-s-s6af1354d015-evf&range=15m&theme=kanagawa&type=qa.qa-s-s6af1354d015-evf.payment.failed |
| 15 | Tela | tela mostra 4 events | ok |  |
| 16 | Tela | tipo payment.failed: 4 linhas | ok | 4 |
| 17 | Tela | clicar em "clear" | ok |  |
| 18 | Tela | tela mostra 21 events | ok |  |
| 19 | Tela | clicar em "success" | ok |  |
| 20 | Tela | clicar em "mobile" | ok |  |
| 21 | Tela | URL contém /status=success.*source=mobile\|source=mobile.*status=success/ | ok | /events?q=qa-s-s6af1354d015-evf&range=15m&theme=kanagawa&status=success&source=mobile |
| 22 | Tela | tela mostra 4 events | ok |  |
| 23 | Tela | success + mobile: 4 linhas | ok | 4 |
| 24 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 25 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 26 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Facetas com contagens: [results/01-facetas.png](results/01-facetas.png)

  ![Facetas com contagens](results/01-facetas.png)
- Status success + origem mobile: [results/02-filtro-status-origem.png](results/02-filtro-status-origem.png)

  ![Status success + origem mobile](results/02-filtro-status-origem.png)
- Saída completa: [results/result.json](results/result.json)
