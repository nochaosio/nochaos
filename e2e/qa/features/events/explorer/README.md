# Events > Event explorer

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:40 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/events/explorer/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 30 verificações ok, 0 falhas, 0 ressalvas de UX | 17 s

## Objetivo

Verificar busca, filtros, facetas, histograma por nível e os campos convencionais (título, status e origem com fallback) dos eventos de negócio enviados em NDJSON.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 21 eventos NDJSON e testar NDJSON inválido
2. Consultar facetas, busca com filtros de tipo/status/origem, texto livre, limite e ordem
3. Consultar o histograma por nível
4. Abrir `/events?q=<run>` e o detalhe de um evento (clique na linha); estado vazio

## Entrada (valores exatos)

- `run=qaev-<RUN>`
- 10 x `qa.<run>.checkout.completed` (status success, source web 6 / mobile 4, amount 10..100)
- 6 x `user.signup` (source web, title `signup N`)
- 4 x `payment.failed` (status error, source mobile, message `card declined N`, amount 99.9)
- 1 x `deploy.finished` com `level=WARNING`, `service=billing`, `message`
- NDJSON quebrado `{"event_type": "x", broken`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. total 21
2. facetas tipo 10/6/4, status success 10 / error 4, origem web 12 / mobile 8
3. type=payment.failed: 4 com título = message
4. checkout: título = event_type
5. deploy: status warning, source billing
6. status=success&source=mobile: 4
7. texto "card declined 2": 1
8. limite 5
9. mais novo primeiro
10. histograma success 10, error 4, warning 1
11. NDJSON inválido: 400
12. tela lista os eventos; clicar na linha abre detalhe

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 21 eventos NDJSON aceitos (HTTP 200) | ok | HTTP 200  |
| 3 | API | NDJSON inválido recusado (400) | ok | HTTP 400 |
| 4 | API | facetas: total 21 | ok | 21 |
| 5 | API | facetas: tipo 10/6/4 | ok |  |
| 6 | API | facetas: status success 10, error 4 | ok | [{"n":10,"value":"success"},{"n":6,"value":""},{"n":4,"value":"error"},{"n":1,"value":"warning"}] |
| 7 | API | facetas: origem web 12, mobile 8 | ok | [{"n":12,"value":"web"},{"n":8,"value":"mobile"},{"n":1,"value":"billing"}] |
| 8 | API | facetas: ambiente qa-feat (da chave) | ok | [{"n":21,"value":"qa-feat"}] |
| 9 | API | busca por tipo: 4, título = message | ok | 4 card declined 3 |
| 10 | API | título cai para event_type | ok | qa.qaev-q6aed13a9.checkout.completed |
| 11 | API | status de level, origem de service | ok | warning / billing |
| 12 | API | status=success & source=mobile: 4 | ok |  |
| 13 | API | texto livre "card declined 2": 1 | ok | 1 |
| 14 | API | limite 5 | ok |  |
| 15 | API | mais novo primeiro | ok |  |
| 16 | API | histograma: success 10, error 4, warning 1 | ok | {"error":4,"info":6,"success":10,"warning":1} |
| 17 | Tela | Event explorer: renderiza sem erro de tela | ok | 2344 chars, em /events |
| 18 | Tela | Event explorer: mostra os dados enviados | ok | qa.qaev-q6aed13a9.checkout.completed, card declined |
| 19 | UX | Event explorer [dark]: sem erros no console | ok |  |
| 20 | UX | Event explorer [dark]: sem chamadas de API falhando | ok |  |
| 21 | UX | Event explorer [dark]: utilizável em < 5 s | ok | 0.7 s, dados em 0.7 s |
| 22 | UX | Event explorer [light]: sem erros no console | ok |  |
| 23 | UX | Event explorer [light]: sem chamadas de API falhando | ok |  |
| 24 | UX | Event explorer [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 25 | UX | Event explorer [mobile]: sem erros no console | ok |  |
| 26 | UX | Event explorer [mobile]: sem chamadas de API falhando | ok |  |
| 27 | UX | Event explorer [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 28 | UX | Event explorer [390px]: sem rolagem horizontal | ok | 0px |
| 29 | UX | clicar numa linha abre o detalhe do evento | ok | painel aberto |
| 30 | UX | Events sem resultado: estado vazio explicado | ok | EVENTS Events Business and deployment events sent as JSON to /v1/events, stored in your own ClickHouse. All environments Past 15 minutes Open in Grafana EXPLORE |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/events?q=qaev-q6aed13a9&range=15m` | desktop, tema escuro | 0.7 s | 0.7 s | sim | 0 | 0 | - |
| `/events?q=qaev-q6aed13a9&range=15m` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/events?q=qaev-q6aed13a9&range=15m` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Eventos do run: [results/01-events-tabela.png](results/01-events-tabela.png)

  ![Eventos do run](results/01-events-tabela.png)
- Facetas (status, tipo, origem, ambiente): [results/02-events-facetas-status.png](results/02-events-facetas-status.png)

  ![Facetas (status, tipo, origem, ambiente)](results/02-events-facetas-status.png)
- Eventos do run (tema claro): [results/03-events-tabela-light.png](results/03-events-tabela-light.png)

  ![Eventos do run (tema claro)](results/03-events-tabela-light.png)
- Eventos do run (celular 390 px): [results/04-events-tabela-mobile.png](results/04-events-tabela-mobile.png)

  ![Eventos do run (celular 390 px)](results/04-events-tabela-mobile.png)
- Detalhe de um evento payment.failed: [results/05-events-detalhe.png](results/05-events-detalhe.png)

  ![Detalhe de um evento payment.failed](results/05-events-detalhe.png)
- Estado vazio: [results/06-events-vazio.png](results/06-events-vazio.png)

  ![Estado vazio](results/06-events-vazio.png)
- Saída completa: [results/result.json](results/result.json)
