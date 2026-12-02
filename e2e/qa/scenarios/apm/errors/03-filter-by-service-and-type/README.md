# APM > Errors: filtrar grupos por serviço, tipo e mensagem

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:31 UTC (run `s6af14c9e002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/errors/03-filtrar-por-servico-e-tipo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 17 verificações ok, 0 falhas, 2 ressalvas de UX | 43 s

## Objetivo

Com erros de vários serviços, o filtro tem que isolar o serviço, o tipo ou um trecho da mensagem, e explicar quando nada casa.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `web -> pag` com 3 x `CardError: expired card` e `web -> est` com 2 x `StockError: warehouse offline` e 2 x `TimeoutError: carrier api timeout`
2. Abrir APM > Errors
3. Filtrar pelo nome do `est`
4. Filtrar pelo RUN e depois por `expired card`
5. Filtrar por `zzz-<RUN>`

## Entrada (valores exatos)

- `qa-s-<RUN>-pag`: 3 x `CardError` / `expired card`
- `qa-s-<RUN>-est`: 2 x `StockError` / `warehouse offline`, 2 x `TimeoutError` / `carrier api timeout`

`<RUN>` nesta execução: `s6af14c9e002`.

## Resultado esperado

1. Filtro `est`: 2 linhas (StockError, TimeoutError), todas do est
2. Filtro RUN: 3 linhas
3. Filtro `expired card`+RUN: só CardError com 3
4. Filtro sem resultado: tabela vazia e mensagem que fale do filtro

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego do pag aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do tráfego do est aceita (HTTP 200) | ok | 200,200 |
| 4 | API | API: grupos do pag (CardError 3) e do est (StockError 2, TimeoutError 2) | ok | 1 + 2 grupos |
| 5 | UX | abrir /errors: utilizável em < 5 s | ok | 2.5 s |
| 6 | Tela | digitar "qa-s-s6af14c9e002-est" em "Filter by service" | ok |  |
| 7 | Tela | filtro est: 2 linhas, todas do est | ok | TimeoutError@qa-s-s6af14c9e002-est, StockError@qa-s-s6af14c9e002-est |
| 8 | Tela | filtro est: StockError e TimeoutError | ok | TimeoutError, StockError |
| 9 | Tela | digitar "qa-s-s6af14c9e002" em "Filter by service" | ok |  |
| 10 | Tela | filtro RUN: os 3 grupos do pag e do est | ok | 3 (6 linhas ao todo) |
| 11 | Tela | digitar "expired card" em "Filter by service" | ok |  |
| 12 | Tela | filtro "expired card": só o CardError do pag com 3 | ok | [{"type":"CardError","message":"expired card","service":"qa-s-s6af14c9e002-pag","count":"3"}] |
| 13 | UX | filtro fica na URL (link compartilhável) | ressalva | /errors?range=1h&theme=kanagawa |
| 14 | Tela | digitar "zzz-qa-s-s6af14c9e002" em "Filter by service" | ok |  |
| 15 | Tela | filtro sem resultado: nenhuma linha | ok |  |
| 16 | UX | vazio por filtro explica que é o filtro | ressalva | mostra "No errors in this range" mesmo havendo grupos no período |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- grupos do chamador web (spans CLIENT com status de erro): Error: POST /pay (3); Error: GET /ship (2); Error: GET /stock (2)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Errors: filtro sem resultado diz "No errors in this range"**. Com grupos no período, digitar um filtro que não casa mostra o mesmo estado vazio de "não há erros", em vez de "nenhum grupo casa com o filtro" (Services diz "No service matches the filter"). Causa: Errors.jsx usa um único Empty para rows.length === 0, sem distinguir data vazio de filtro.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Filtro por trecho da mensagem: expired card: [results/01-filtro-mensagem.png](results/01-filtro-mensagem.png)

  ![Filtro por trecho da mensagem: expired card](results/01-filtro-mensagem.png)
- Filtro sem resultado: [results/02-filtro-vazio.png](results/02-filtro-vazio.png)

  ![Filtro sem resultado](results/02-filtro-vazio.png)
- Saída completa: [results/result.json](results/result.json)
