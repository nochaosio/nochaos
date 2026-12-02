# Telemetry > Schema changes: API e busca com o módulo desligado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:49 UTC (run `s6af134ad004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/telemetry/schema/02-modulo-desligado-api-e-busca/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo schema desligado para a conta (modules.schema=false)) | 9 verificações ok, 0 falhas, 0 ressalvas de UX | 9 s

## Objetivo

Com o módulo `schema` desligado, a API do módulo responde como inexistente (404 com motivo) e a paleta Ctrl+K não oferece a página; nada do módulo vaza.

## Pré-condições

1. Conta `e2e-tests` (Pro) com `modules.schema=false`

## Passos

1. Ler `modules.schema` em `/api/me`
2. Chamar `GET /api/schema/changes?range=1h` e `GET /api/schema/attributes?range=1h`
3. Abrir a Overview, Ctrl+K e digitar "schema"

## Entrada (valores exatos)

- Nenhuma

`<RUN>` nesta execução: `s6af134ad004`.

## Resultado esperado

1. API: 404 `this module is turned off for this account`
2. Ctrl+K sem "Schema changes"
3. Veredito BLOQUEADO

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API /api/schema/changes: 404 com motivo | ok | HTTP 404 {"error":"this module is turned off for this account"}  |
| 3 | API | API /api/schema/attributes: 404 com motivo | ok | HTTP 404 {"error":"this module is turned off for this account"}  |
| 4 | UX | abrir /: utilizável em < 5 s | ok | 4.0 s |
| 5 | Tela | paleta Ctrl+K abre | ok |  |
| 6 | Tela | Ctrl+K não oferece "Schema changes" | ok |  |
| 7 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 8 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 9 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- modules.schema: false

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**BLOQUEADO**

## Evidências

- Ctrl+K buscando "schema": [results/01-paleta.png](results/01-paleta.png)

  ![Ctrl+K buscando "schema"](results/01-paleta.png)
- Saída completa: [results/result.json](results/result.json)
