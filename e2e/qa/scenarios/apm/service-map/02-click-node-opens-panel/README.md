# APM > Service map: clicar num nó abre o painel do serviço

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:23 UTC (run `s6af14acc001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/service-map/02-clicar-no-no-abre-painel/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 69 s

## Objetivo

Como no Service Map do Datadog/Dynatrace, clicar num nó mostra quem chama, quem é chamado e atalhos para o serviço, traces e erros.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 20 requisições `web -> api` (sem erro, com span PostgreSQL)
2. Abrir APM > Service map focado no api
3. Clicar no nó do api
4. Conferir o painel: título, "1 callers", Inbound com o web, botões Service/Traces/Errors/Focus
5. Clicar em "Service"

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 20 x `GET /api/items`, 25 ms, sem erro, horário atual

`<RUN>` nesta execução: `s6af14acc001`.

## Resultado esperado

1. Painel com o nome completo do api e "1 callers"
2. Tabela Inbound lista o web
3. Taxa de erro 0%
4. "Service" leva a `/services/qa-s-<RUN>-api` mantendo o range

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: aresta web -> api com 20 chamadas | ok | 20 de 20 |
| 4 | UX | abrir /service-map: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | clicar no nó do api no mapa | ok |  |
| 6 | Tela | painel mostra o api, 1 chamador e o web em Inbound | ok |  |
| 7 | Tela | painel mostra taxa de erro 0% | ok |  |
| 8 | Tela | painel tem atalhos Service, Traces, Errors e Focus | ok | Service, Traces, Errors, Focus |
| 9 | Tela | clicar em "Service" | ok |  |
| 10 | Tela | URL contém /\/services\/qa-s-s6af14acc001-api/ | ok | /services/qa-s-s6af14acc001-api?range=15m |
| 11 | Tela | link do painel mantém o range 15m | ok | /services/qa-s-s6af14acc001-api?range=15m |
| 12 | Tela | detalhe do serviço abre com o endpoint enviado | ok |  |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Painel do nó api: números, chamador e atalhos: [results/01-painel-no.png](results/01-painel-no.png)

  ![Painel do nó api: números, chamador e atalhos](results/01-painel-no.png)
- Saída completa: [results/result.json](results/result.json)
