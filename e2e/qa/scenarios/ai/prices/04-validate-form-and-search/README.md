# AI > Prices and budget: validação do formulário e busca no catálogo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:10 UTC (run `s6af139ac011`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/prices/04-validar-formulario-e-buscar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 31 verificações ok, 0 falhas, 0 ressalvas de UX | 19 s

## Objetivo

Erros de digitação (espaço no id, preço negativo, atributo inválido) são barrados com mensagem antes de salvar, e quem procura um modelo no catálogo de 30+ entradas filtra por nome ou provedor.

## Pré-condições

1. Conta `e2e-tests` com sessão (owner), módulo `llm` ligado

## Passos

1. Abrir AI > Prices and budget, clicar em "Add a price"
2. Digitar `bad model` no Model e 1/1 nos preços
3. Trocar para `qa-ok` e Input `-1`
4. Clicar em "Cancel"
5. Buscar `gemini`, depois `Google Gemini` (nome do provedor), depois `zzz-nada`
6. Clicar em "Your prices"
7. Digitar `app team` em "Charge costs back by"
8. Chamar `PUT /api/llm/prices` com preço negativo

## Entrada (valores exatos)

- Model `bad model`, `qa-ok`; Input `-1`
- Buscas `gemini`, `Google Gemini`, `zzz-nada`
- Atributo `app team`

`<RUN>` nesta execução: `s6af139ac011`.

## Resultado esperado

1. Espaço no id: "no spaces or quotes" e "Save price" desabilitado
2. Preço negativo: "Input price must be a number between 0 and 100000." e botão desabilitado
3. Cancel fecha o formulário
4. `gemini` e `Google Gemini`: só as linhas Gemini do catálogo; `zzz-nada`: "No model matches"
5. "Your prices" sem preços próprios: "No prices of your own yet"
6. Atributo com espaço: mensagem e "Save settings" desabilitado
7. API recusa preço negativo com 400

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /llm-prices: utilizável em < 5 s | ok | 2.6 s |
| 3 | Tela | clicar em "Add a price" | ok |  |
| 4 | Tela | digitar "bad model" em "llama" | ok |  |
| 5 | Tela | digitar "1" em "Input, per" | ok |  |
| 6 | Tela | digitar "1" em "Output, per" | ok |  |
| 7 | Tela | id com espaço: mensagem explica | ok |  |
| 8 | Tela | id com espaço: "Save price" desabilitado | ok |  |
| 9 | Tela | digitar "qa-ok" em "llama" | ok |  |
| 10 | Tela | digitar "-1" em "Input, per" | ok |  |
| 11 | Tela | preço negativo: mensagem explica | ok |  |
| 12 | Tela | preço negativo: "Save price" desabilitado | ok |  |
| 13 | Tela | clicar em "Cancel" | ok |  |
| 14 | Tela | Cancel fecha o formulário | ok |  |
| 15 | Tela | digitar "gemini" em "Model or provider" | ok |  |
| 16 | Tela | busca "gemini": 4 linhas, todas Gemini | ok | 4 linhas |
| 17 | Tela | digitar "Google Gemini" em "Model or provider" | ok |  |
| 18 | Tela | busca pelo nome do provedor ("Google Gemini") também acha | ok | 4 linhas |
| 19 | Tela | digitar "zzz-nada" em "Model or provider" | ok |  |
| 20 | Tela | busca sem resultado explica | ok |  |
| 21 | Tela | digitar "" em "Model or provider" | ok |  |
| 22 | Tela | clicar em "Your prices" | ok |  |
| 23 | Tela | "Your prices" vazio explica | ok |  |
| 24 | Tela | clicar em "All" | ok |  |
| 25 | Tela | digitar "app team" em "app.team" | ok |  |
| 26 | Tela | atributo com espaço: mensagem | ok |  |
| 27 | Tela | atributo inválido: "Save settings" desabilitado | ok |  |
| 28 | API | API recusa preço negativo (400) | ok | HTTP 400 input price must be between 0 and 100000 US dollars per million tokens |
| 29 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 30 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 31 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Formulário recusa preço negativo: [results/01-validacao.png](results/01-validacao.png)

  ![Formulário recusa preço negativo](results/01-validacao.png)
- Atributo de chargeback inválido barrado: [results/02-atributo.png](results/02-atributo.png)

  ![Atributo de chargeback inválido barrado](results/02-atributo.png)
- Saída completa: [results/result.json](results/result.json)
