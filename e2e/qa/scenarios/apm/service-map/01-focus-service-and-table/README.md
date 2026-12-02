# APM > Service map: focar um serviço e ver as dependências em tabela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:22 UTC (run `s6af14a83001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/service-map/01-focar-servico-e-tabela/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 22 verificações ok, 0 falhas, 0 ressalvas de UX | 41 s

## Objetivo

Num mapa com muitos serviços, quem investiga escolhe o serviço em "Focus" e vê só os vizinhos; a visão em tabela dá os números exatos da aresta.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 30 requisições `web -> api` (6 com erro, com span PostgreSQL) e 10 `zed -> zz` sem relação
2. Abrir APM > Service map
3. Escolher `<RUN>-api` em "Focus" e profundidade 1
4. Conferir a URL e os nós desenhados
5. Clicar em "Table"
6. Conferir a linha `web -> api`

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 30 x `GET /api/orders`, 6 com HTTP 500, 30 ms, horário atual (cada um com `SELECT orders` em postgresql)
- `qa-s-<RUN>-zed` -> `qa-s-<RUN>-zz`, 10 x `GET /x` (fora da vizinhança do api)

`<RUN>` nesta execução: `s6af14a83001`.

## Resultado esperado

1. API: aresta web -> api com 30 chamadas e 6 erros
2. URL com `service=qa-s-<RUN>-api&depth=1`
3. Mapa focado desenha web e api, sem zed
4. Tabela: linha web -> api, 30 calls, 6 errors, 20%

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do tráfego sem relação aceita (HTTP 200) | ok | 200,200 |
| 4 | API | API: aresta web -> api com 30 chamadas | ok | 30 de 30 |
| 5 | API | API: 6 erros na aresta | ok | 6 de 6 |
| 6 | UX | abrir /service-map: utilizável em < 5 s | ok | 2.4 s |
| 7 | Tela | mapa completo desenha o serviço sem relação (zed) | ok | 9 nós |
| 8 | Tela | escolher qa-s-s6af14a83001-api em "Focus" | ok |  |
| 9 | Tela | clicar na profundidade 1 | ok |  |
| 10 | Tela | URL contém /service=qa-s-s6af14a83001-api.*depth=1\|depth=1.*service=qa-s-s6af14a83001-api/ | ok | /service-map?range=15m&theme=kanagawa&service=qa-s-s6af14a83001-api&depth=1&direction=both |
| 11 | Tela | mapa focado desenha web e api | ok | qa-s-s6af14a83001-a…, postgresql:shop, qa-s-s6af14a83001-w… |
| 12 | Tela | mapa focado não desenha o serviço sem relação | ok | qa-s-s6af14a83001-a…, postgresql:shop, qa-s-s6af14a83001-w… |
| 13 | Tela | profundidade 1: só web, api e o banco (3 nós) | ok | 3 nós: qa-s-s6af14a83001-a…, postgresql:shop, qa-s-s6af14a83001-w… |
| 14 | Tela | clicar em "Table" | ok |  |
| 15 | Tela | URL contém /view=table/ | ok | /service-map?range=15m&theme=kanagawa&service=qa-s-s6af14a83001-api&depth=1&direction=both&view=table |
| 16 | Tela | tabela tem a linha web -> api | ok | qa-s-s6af14a83001-web \| qa-s-s6af14a83001-api \| request \| 30 \| 0.03 \| 6 \| 20% \| 49 ms \| 49 ms \| 34 ms \| 30 ms |
| 17 | Tela | tabela: 30 calls | ok | 30 |
| 18 | Tela | tabela: 6 errors | ok | 6 |
| 19 | Tela | tabela: taxa de erro 20% | ok | 20% |
| 20 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 21 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 22 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- origem do grafo: stream

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Mapa focado em qa-s-s6af14a83001-api, profundidade 1: [results/01-mapa-focado.png](results/01-mapa-focado.png)

  ![Mapa focado em qa-s-s6af14a83001-api, profundidade 1](results/01-mapa-focado.png)
- Visão em tabela: web -> api com 30 chamadas e 6 erros: [results/02-tabela-arestas.png](results/02-tabela-arestas.png)

  ![Visão em tabela: web -> api com 30 chamadas e 6 erros](results/02-tabela-arestas.png)
- Saída completa: [results/result.json](results/result.json)
