# Events > Event explorer: eventos listados e detalhe

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:51 UTC (run `s6af13548014`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/events/explorer/01-eventos-listados-e-detalhe/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 11 s

## Objetivo

Os 21 eventos enviados em NDJSON aparecem com total exato, título, tipo, origem e ambiente; clicar na linha abre o detalhe com atributos e JSON.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 21 eventos NDJSON com `run=qa-s-<RUN>-ev`
2. Abrir Events e buscar `qa-s-<RUN>-ev` (Search)
3. Conferir "21 events", 21 linhas e a URL
4. Clicar na linha de um `payment.failed`
5. Conferir o painel: Type, Status error, Source mobile, Environment qa-scn, atributo `amount` 99.9

## Entrada (valores exatos)

- 10 x `checkout.completed`, 6 x `user.signup`, 4 x `payment.failed` (`card declined N`, amount 99.9, source mobile), 1 x `deploy.finished`

`<RUN>` nesta execução: `s6af13548014`.

## Resultado esperado

1. "21 events" e 21 linhas
2. URL `q=qa-s-<RUN>-ev`
3. Painel com os campos e o JSON do evento

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 21 eventos NDJSON aceitos (HTTP 200) | ok | HTTP 200  |
| 3 | API | API: 21 eventos nas facetas | ok | 21 |
| 4 | UX | abrir /events: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | digitar "qa-s-s6af13548014-ev" em "Search events" | ok |  |
| 6 | Tela | URL contém /q=qa-s-s6af13548014-ev/ | ok | /events?range=15m&theme=kanagawa&q=qa-s-s6af13548014-ev |
| 7 | Tela | tela mostra 21 events | ok |  |
| 8 | Tela | 21 linhas na tabela | ok | 21 |
| 9 | Tela | tela mostra qa.qa-s-s6af13548014-ev.checkout.completed, card declined, qa-scn | ok |  |
| 10 | Tela | abrir a linha "card declined" | ok |  |
| 11 | Tela | clicar na linha abre o painel de detalhe | ok | card declined 0 11/8/2026, 11:51:53 PM Type qa.qa-s-s6af13548014-ev.payment.fail |
| 12 | Tela | painel: tipo, status error, origem mobile, ambiente qa-scn | ok | card declined 0 11/8/2026, 11:51:53 PM Type qa.qa-s-s6af13548014-ev.payment.failed Status error Source mobile Environment qa-scn Attributes amount 99.9 event_type qa.qa-s-s6af13548014-ev.payment.faile |
| 13 | Tela | painel: atributo amount 99.9 e JSON | ok |  |
| 14 | Tela | clicar em "Close" | ok |  |
| 15 | Tela | fechar remove o painel | ok |  |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Os 21 eventos do run: [results/01-lista-eventos.png](results/01-lista-eventos.png)

  ![Os 21 eventos do run](results/01-lista-eventos.png)
- Detalhe de um payment.failed: [results/02-detalhe-evento.png](results/02-detalhe-evento.png)

  ![Detalhe de um payment.failed](results/02-detalhe-evento.png)
- Saída completa: [results/result.json](results/result.json)
