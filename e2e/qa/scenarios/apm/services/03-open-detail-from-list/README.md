# APM > Services: abrir o detalhe de um serviço pela lista

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 01:36 UTC (run `s6af1238b003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/services/03-abrir-detalhe-pela-lista/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 14 verificações ok, 0 falhas, 0 ressalvas de UX | 82 s

## Objetivo

Clicar na linha do serviço leva ao detalhe com os mesmos números da lista, os endpoints e o mapa de nível 1.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `app -> pedidos`: 24 x `GET /pedidos` (6 erros) e 12 x `POST /pedidos`
2. Abrir APM > Services, filtrar por `pedidos` do RUN
3. Clicar na linha
4. Conferir a URL, os cartões Requests/Errors/Latency e Top endpoints
5. Clicar em "All endpoints"

## Entrada (valores exatos)

- 24 x `GET /pedidos` 50 ms (6 com HTTP 500, `DbTimeout: pool exhausted`)
- 12 x `POST /pedidos` 120 ms
- total 36 chamadas, 6 erros (16,7 %)

`<RUN>` nesta execução: `s6af1238b003`.

## Resultado esperado

1. URL `/services/qa-s-<RUN>-pedidos`
2. Tela com Requests, Errors, Latency, `GET /pedidos` e `POST /pedidos`
3. Mapa de nível 1 mostra o chamador `app`
4. Sem exceção JS nem 5xx

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: 36 chamadas e 6 erros (16,7 %) | ok | 36 chamadas, erro 0.16666666666666669 |
| 4 | UX | abrir /services: utilizável em < 5 s | ok | 3.9 s |
| 5 | Tela | digitar "qa-s-s6af1238b003-pedidos" em "Filter services" | ok |  |
| 6 | Tela | abrir a linha "qa-s-s6af1238b003-pedidos" | ok |  |
| 7 | Tela | URL contém /\/services\/qa-s-s6af1238b003-pedidos/ | ok | /services/qa-s-s6af1238b003-pedidos?range=15m&env=qa-scn |
| 8 | Tela | tela mostra Requests, Errors, Latency, GET /pedidos, POST /pedidos | ok |  |
| 9 | Tela | mapa de nível 1 mostra o chamador app | ok |  |
| 10 | Tela | clicar em "All endpoints" | ok |  |
| 11 | Tela | "All endpoints" lista os endpoints | ok |  |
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

- Requests, erros e latência do serviço: [results/01-detalhe-kpis.png](results/01-detalhe-kpis.png)

  ![Requests, erros e latência do serviço](results/01-detalhe-kpis.png)
- Top endpoints: GET e POST /pedidos: [results/02-detalhe-endpoints.png](results/02-detalhe-endpoints.png)

  ![Top endpoints: GET e POST /pedidos](results/02-detalhe-endpoints.png)
- Saída completa: [results/result.json](results/result.json)
