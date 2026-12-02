# Telemetry > Telemetry flow: API e busca com o módulo desligado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:49 UTC (run `s6af134a5002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/telemetry/flow/02-modulo-desligado-api-e-busca/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo flow desligado para a conta (modules.flow=false)) | 8 verificações ok, 0 falhas, 0 ressalvas de UX | 8 s

## Objetivo

Com o módulo `flow` desligado, a API do módulo responde como inexistente (404 com motivo) e a paleta Ctrl+K não oferece a página; nada do módulo vaza.

## Pré-condições

1. Conta `e2e-tests` (Pro) com `modules.flow=false`

## Passos

1. Ler `modules.flow` em `/api/me`
2. Chamar `GET /flow/` (proxy do lab)
3. Abrir a Overview, Ctrl+K e digitar "flow"

## Entrada (valores exatos)

- Nenhuma

`<RUN>` nesta execução: `s6af134a5002`.

## Resultado esperado

1. API: 404 `this module is turned off for this account`
2. Ctrl+K sem "Telemetry flow"
3. Veredito BLOQUEADO

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | /flow/ não serve o lab para conta sem o módulo | ok | HTTP 200 |
| 3 | UX | abrir /: utilizável em < 5 s | ok | 3.6 s |
| 4 | Tela | paleta Ctrl+K abre | ok |  |
| 5 | Tela | Ctrl+K não oferece "Telemetry flow" | ok |  |
| 6 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 7 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 8 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- modules.flow: false
- GET /flow/api/health: HTTP 200 text/html (index.html do portal)
- observação: /flow/* responde o index.html do portal (200), não o 404 "module turned off" do BFF: na borda /flow/ não chega ao BFF (telemetry_routes.go:37); não dá para verificar o lab com o módulo desligado

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**BLOQUEADO**

## Evidências

- Ctrl+K buscando "flow": [results/01-paleta.png](results/01-paleta.png)

  ![Ctrl+K buscando "flow"](results/01-paleta.png)
- Saída completa: [results/result.json](results/result.json)
