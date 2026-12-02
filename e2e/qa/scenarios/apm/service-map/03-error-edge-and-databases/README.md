# APM > Service map: aresta com erro marcada e filtro de bancos

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:23 UTC (run `s6af14acc002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/service-map/03-aresta-com-erro-e-bancos/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 41 s

## Objetivo

Quem olha o mapa precisa enxergar onde está o erro: a aresta com falhas tem cor de erro, o painel dela dá a taxa exata, e esconder os bancos limpa o mapa.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 20 requisições `web -> api`, 10 com HTTP 500 (com span PostgreSQL)
2. Abrir o mapa focado no api, profundidade 1, visão Table
3. Conferir a cor da taxa de erro da linha web -> api
4. Clicar na linha e conferir o painel da aresta
5. Voltar para Map e clicar em "Databases"

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 20 x `POST /api/pay`, 10 com HTTP 500 (50 %), 40 ms, horário atual
- cada requisição tem `SELECT orders` (db.system.name=postgresql) sob o api

`<RUN>` nesta execução: `s6af14acc002`.

## Resultado esperado

1. Tabela: 10 errors, 50%, célula em cor de erro
2. Painel da aresta: Error rate 50%, gráficos de latência e erros, atalho Traces
3. Map com bancos: 3 nós; sem bancos: 2 nós (web e api)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: aresta web -> api com 20 chamadas e 10 erros | ok | 20 chamadas, 10 erros |
| 4 | UX | abrir /service-map: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | tabela: web -> api com 10 errors e 50% | ok | qa-s-s6af14acc002-web \| qa-s-s6af14acc002-api \| request \| 20 \| 0.02 \| 10 \| 50% \| 49 ms \| 49 ms \| 44 ms \| 40 ms |
| 6 | Tela | taxa de erro da aresta em cor de erro | ok | color: var(--error); |
| 7 | Tela | clicar na linha web -> api | ok |  |
| 8 | Tela | painel da aresta com taxa 50% e gráficos | ok |  |
| 9 | Tela | clicar em "Map" | ok |  |
| 10 | Tela | Map com bancos: web, api e o banco (3 nós) | ok | qa-s-s6af14acc002-a…, postgresql:shop, qa-s-s6af14acc002-w… |
| 11 | Tela | clicar em "Databases" | ok |  |
| 12 | Tela | "Databases" desligado: só web e api | ok | qa-s-s6af14acc002-a…, qa-s-s6af14acc002-w… |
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

- Painel da aresta web -> api com 50% de erro: [results/01-painel-aresta.png](results/01-painel-aresta.png)

  ![Painel da aresta web -> api com 50% de erro](results/01-painel-aresta.png)
- Mapa sem o nó do banco: [results/02-mapa-sem-bancos.png](results/02-mapa-sem-bancos.png)

  ![Mapa sem o nó do banco](results/02-mapa-sem-bancos.png)
- Saída completa: [results/result.json](results/result.json)
