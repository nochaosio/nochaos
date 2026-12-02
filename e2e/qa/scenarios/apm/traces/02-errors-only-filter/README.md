# APM > Traces: filtrar só traces com erro

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:26 UTC (run `s6af14b5a002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/traces/02-filtro-so-erros/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 11 s

## Objetivo

No plantão, o primeiro filtro é "só erros": a lista tem que encolher para exatamente os traces que falharam, todos com selo de erro.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `web -> api`: 25 x `GET /api/cart`, 5 com erro (`TimeoutError: upstream timeout`)
2. Abrir `/traces?service=<api>`
3. Conferir "30 traces" e "5 with errors"
4. Clicar em "Errors only"
5. Conferir a URL, "5 traces" e o selo de erro em cada linha
6. Clicar em "All traces"

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`, 25 x `GET /api/cart` 20 ms
- 5 x `GET /api/cart` 250 ms com HTTP 500 e exceção `TimeoutError: upstream timeout`

`<RUN>` nesta execução: `s6af14b5a002`.

## Resultado esperado

1. Sem filtro: "30 traces", dica "5 with errors"
2. Errors only: URL `errors=true`, 5 linhas, todas com selo "error"
3. All traces: 30 linhas de novo

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: 30 traces, 5 com erro | ok | 30 traces, 5 com erro |
| 4 | UX | abrir /traces: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | sem filtro: "30 traces" e "5 with errors" | ok |  |
| 6 | Tela | sem filtro: 30 linhas | ok | 30 linhas |
| 7 | Tela | clicar em "Errors only" | ok |  |
| 8 | Tela | URL contém /errors=true/ | ok | /traces?range=15m&service=qa-s-s6af14b5a002-api&theme=kanagawa&errors=true |
| 9 | Tela | Errors only: "5 traces" | ok |  |
| 10 | Tela | Errors only: 5 linhas, todas com selo de erro | ok | 5 linhas, 5 com selo |
| 11 | Tela | clicar em "All traces" | ok |  |
| 12 | Tela | All traces: "30 traces" de novo | ok |  |
| 13 | Tela | All traces: URL sem errors=true | ok | https://nochaos.io/traces?range=15m&service=qa-s-s6af14b5a002-api&theme=kanagawa |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Errors only: os 5 traces com erro: [results/01-so-erros.png](results/01-so-erros.png)

  ![Errors only: os 5 traces com erro](results/01-so-erros.png)
- Saída completa: [results/result.json](results/result.json)
