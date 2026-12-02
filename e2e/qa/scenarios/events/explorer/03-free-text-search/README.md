# Events > Event explorer: busca por texto livre

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:52 UTC (run `s6af13553016`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/events/explorer/03-busca-por-texto-livre/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

A busca acha texto em qualquer atributo (mensagem, serviço) e um texto inexistente mostra o estado vazio.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar os 21 eventos com `run=qa-s-<RUN>-evt`
2. Abrir Events (15 min) e buscar `<run>`
3. Filtrar o tipo `payment.failed` e buscar `card declined 2`
4. Buscar `zzz-<run>`

## Entrada (valores exatos)

- `payment.failed` com `message=card declined 0..3`

`<RUN>` nesta execução: `s6af13553016`.

## Resultado esperado

1. `card declined 2` com o tipo: 1 linha
2. `zzz-<run>`: "No events match" e "0 events"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 21 eventos NDJSON aceitos (HTTP 200) | ok | HTTP 200  |
| 3 | API | API: 21 eventos nas facetas | ok | 21 |
| 4 | API | API: "card declined 2" no tipo = 1 | ok | 1 |
| 5 | UX | abrir /events: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | digitar "card declined 2" em "Search events" | ok |  |
| 7 | Tela | tela mostra card declined 2 | ok |  |
| 8 | Tela | 1 linha | ok | 1 |
| 9 | Tela | URL contém /q=card declined 2\|q=card\+declined\+2/ | ok | /events?range=15m&type=qa.qa-s-s6af13553016-evt.payment.failed&theme=kanagawa&q=card+declined+2 |
| 10 | UX | abrir /events: utilizável em < 5 s | ok | 1.6 s |
| 11 | Tela | digitar "zzz-qa-s-s6af13553016-evt" em "Search events" | ok |  |
| 12 | Tela | tela mostra No events match, 0 events | ok |  |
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

- Busca "card declined 2": [results/01-texto-livre.png](results/01-texto-livre.png)

  ![Busca "card declined 2"](results/01-texto-livre.png)
- Busca sem resultado: [results/02-sem-resultado.png](results/02-sem-resultado.png)

  ![Busca sem resultado](results/02-sem-resultado.png)
- Saída completa: [results/result.json](results/result.json)
