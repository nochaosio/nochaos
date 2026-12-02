# Synthetics > Probe modules: criar um módulo pela tela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:00 UTC (run `s6af13762011`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probe-modules/02-criar-modulo-pela-ui/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 19 s

## Objetivo

Quem precisa checar mais que o status 2xx cria um módulo com a expressão que o corpo tem que conter e o testa contra um alvo real antes de salvar, como uma assertion de corpo no Datadog ou no Checkly.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado

## Passos

1. Abrir Synthetics > Probe modules e clicar em "New module"
2. Preencher Name e Description
3. Em "Body must match", digitar `texto-que-nao-existe-<RUN>`
4. Em "Try it on a target", digitar `https://nochaos.io/` e clicar em "Test module"
5. Trocar a expressão por `<div id="root">` e testar de novo
6. Clicar em "Create module"

## Entrada (valores exatos)

- Name: `qa-s-<RUN>-portal-html`; prober HTTP, GET
- Description: "O portal responde com o HTML da SPA"
- Body must match: `<div id="root">`

`<RUN>` nesta execução: `s6af13762011`.

## Resultado esperado

1. 1º teste: Down, erro dizendo que o corpo não casou
2. 2º teste: Up, status 200
3. Aviso `Module "qa-s-<RUN>-portal-html" saved`
4. "Your modules" com a linha: "GET, expects 2xx, 1 content check"
5. API: config.http.fail_if_body_not_matches = [`<div id="root">`]

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /probe-modules: utilizável em < 5 s | ok | 2.6 s |
| 3 | Tela | clicar em "New module" | ok |  |
| 4 | Tela | tela mostra New module, Body must match | ok |  |
| 5 | Tela | digitar o nome | ok |  |
| 6 | Tela | digitar a descrição | ok |  |
| 7 | Tela | digitar uma expressão que não casa | ok |  |
| 8 | Tela | digitar o alvo do teste | ok |  |
| 9 | Tela | clicar em "Test module" | ok |  |
| 10 | Tela | 1º teste: Down | ok |  |
| 11 | Tela | 1º teste: erro fala do corpo | ok | the body does not match "texto-que-nao-existe-qa-s-s6af13762011-portal-html" |
| 12 | Tela | trocar pela expressão que casa | ok |  |
| 13 | Tela | clicar em "Test module" | ok |  |
| 14 | Tela | 2º teste: Up, status 200 | ok |  |
| 15 | Tela | clicar em "Create module" | ok |  |
| 16 | Tela | tela mostra Module "qa-s-s6af13762011-portal-html" saved | ok |  |
| 17 | Tela | cartão "Your modules" | ok |  |
| 18 | Tela | linha: descrição e "GET, expects 2xx, 1 content check" | ok | qa-s-s6af13762011-portal-html HTTP O portal responde com o HTML da SPA GET, expects 2xx, 1 content check 0 Duplicate |
| 19 | API | API: módulo HTTP com a expressão do corpo | ok | {"http":{"method":"GET","fail_if_body_not_matches":["<div id=\"root\">"]}} |
| 20 | API | API: descrição salva | ok | O portal responde com o HTML da SPA |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Corpo que não casa: Down: [results/01-teste-down.png](results/01-teste-down.png)

  ![Corpo que não casa: Down](results/01-teste-down.png)
- Corpo que casa: Up: [results/02-teste-up.png](results/02-teste-up.png)

  ![Corpo que casa: Up](results/02-teste-up.png)
- Módulo novo em "Your modules": [results/03-seus-modulos.png](results/03-seus-modulos.png)

  ![Módulo novo em "Your modules"](results/03-seus-modulos.png)
- Saída completa: [results/result.json](results/result.json)
