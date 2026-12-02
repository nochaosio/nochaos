# Synthetics > Probe modules: usar um módulo custom num probe

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:01 UTC (run `s6af1376d012`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probe-modules/03-usar-modulo-num-probe/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 24 verificações ok, 0 falhas, 0 ressalvas de UX | 39 s

## Objetivo

O módulo criado vira uma opção no formulário de probe ("(custom)"); o probe roda com ele, a tela de módulos mostra quantos probes o usam e impede apagar um módulo em uso.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado
3. Módulo `qa-s-<RUN>-spa` criado pela API (corpo deve conter `<div id="root">`)

## Passos

1. Abrir Synthetics > Probes e clicar em "New probe"
2. Escolher `qa-s-<RUN>-spa (custom)` em Module
3. Preencher Name e Target, desmarcar o alerta, criar
4. Esperar o 1º check
5. Abrir o detalhe (cartão Module)
6. Abrir Probe modules e olhar a linha do módulo

## Entrada (valores exatos)

- módulo: HTTP GET, fail_if_body_not_matches `<div id="root">`, descrição "SPA do portal"
- probe: `qa-s-<RUN>-com-modulo` -> `https://nochaos.io/`, 1 min

`<RUN>` nesta execução: `s6af1376d012`.

## Resultado esperado

1. Opção "(custom)" no grupo HTTP, com a descrição embaixo
2. API: probe com module = o custom; 1º check com sucesso
3. Detalhe: cartão Module com o nome e a tag "custom"
4. Probe modules: coluna Probes = 1 (link) e Delete desabilitado "Used by probes"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | módulo "spa" criado pela API (201) | ok | HTTP 201  |
| 3 | UX | abrir /probes: utilizável em < 5 s | ok | 4.0 s |
| 4 | Tela | clicar em "New probe" | ok |  |
| 5 | Tela | opção "(custom)" no grupo HTTP | ok | {"text":"qa-s-s6af1376d012-spa (custom)","group":"HTTP"} |
| 6 | Tela | escolher "qa-s-s6af1376d012-spa" em "Module" | ok |  |
| 7 | Tela | descrição do módulo aparece embaixo do seletor | ok |  |
| 8 | Tela | digitar o nome | ok |  |
| 9 | Tela | digitar o alvo | ok |  |
| 10 | Tela | desmarcar o alerta | ok |  |
| 11 | Tela | clicar em "Create probe" | ok |  |
| 12 | Tela | tela mostra "qa-s-s6af1376d012-com-modulo" saved | ok |  |
| 13 | API | API: probe com o módulo custom | ok | qa-s-s6af1376d012-spa |
| 14 | API | 1º check com o módulo custom: sucesso | ok | true  |
| 15 | UX | abrir /probes/6cb36ff7-5ef1-4a31-82ed-f31634e21949: utilizável em < 5 s | ok | 2.8 s |
| 16 | Tela | cartão Module: nome, tag custom e descrição | ok |  |
| 17 | UX | abrir /probe-modules: utilizável em < 5 s | ok | 2.6 s |
| 18 | Tela | tela mostra qa-s-s6af1376d012-spa | ok |  |
| 19 | Tela | coluna Probes = 1, como link | ok | {"text":"1","link":true} |
| 20 | Tela | Delete desabilitado com "Used by probes" | ok | {"exists":true,"disabled":true,"title":"Used by probes"} |
| 21 | API | API também recusa apagar o módulo em uso (400) | ok | HTTP 400 the module is used by probes; point them at another module first |
| 22 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 23 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 24 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Cartão Module no detalhe do probe: [results/01-cartao-modulo.png](results/01-cartao-modulo.png)

  ![Cartão Module no detalhe do probe](results/01-cartao-modulo.png)
- Módulo em uso: 1 probe, Delete desabilitado: [results/02-modulo-em-uso.png](results/02-modulo-em-uso.png)

  ![Módulo em uso: 1 probe, Delete desabilitado](results/02-modulo-em-uso.png)
- Saída completa: [results/result.json](results/result.json)
