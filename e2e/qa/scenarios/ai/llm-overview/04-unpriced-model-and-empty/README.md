# AI > LLM overview: modelo sem preço avisa, e filtro sem dados mostra o estado vazio

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:09 UTC (run `s6af1395b004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/llm-overview/04-modelo-sem-preco-e-vazio/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 14 s

## Objetivo

Um modelo próprio (fine-tune, self-hosted) não pode sumir nem aparecer de graça sem aviso: a tela conta as chamadas, diz que falta o preço e leva a Prices and budget. Um filtro sem chamadas explica como enviar dados.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`
3. Nenhum preço próprio para `qa-s-<RUN>-inhouse-7b`

## Passos

1. Enviar 2 chamadas do modelo `qa-s-<RUN>-inhouse-7b` (provedor `self-hosted`) e 1 `claude-sonnet-5-5` sob `qa-s-<RUN>-interno`
2. Abrir AI > LLM overview filtrado pelo serviço
3. Conferir o aviso "no price in the catalog" com o nome do modelo e a célula Cost "no price"
4. Clicar em "Add prices"
5. Abrir o overview com `service=qa-s-<RUN>-nada`

## Entrada (valores exatos)

- 2 x `qa-s-<RUN>-inhouse-7b`: 3 000 / 500 tokens
- 1 x `claude-sonnet-5-5`: 1 000 / 100 tokens

`<RUN>` nesta execução: `s6af1395b004`.

## Resultado esperado

1. API: 3 chamadas, `unpriced_models` com o modelo, `unpriced_calls` 2
2. Tela: banner com o modelo, linha do modelo com 2 chamadas e Cost "no price"
3. "Add prices" leva a `/llm-prices`
4. Serviço sem dados: "No LLM calls in this range" e o bloco de instalação

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | pré-condição: modelo sem preço no catálogo | ok |  |
| 3 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 4 | API | API: 3 chamadas, 2 sem preço, modelo em unpriced_models | ok | {"calls":3,"unpriced":2,"models":["qa-s-s6af1395b004-inhouse-7b"]} |
| 5 | API | API: tokens do modelo sem preço contam | ok | {"input":7000,"output":1100,"cache_read":0,"cache_write":0} |
| 6 | UX | abrir /llm: utilizável em < 5 s | ok | 2.4 s |
| 7 | Tela | banner avisa que o modelo não tem preço | ok |  |
| 8 | Tela | linha do modelo: 2 chamadas, provedor self-hosted, Cost "no price" | ok | ["qa-s-s6af1395b004-inhouse-7b","self-hosted","2","0%","6.0k","1.0k","0%","1.20 s","1.20 s","no price","0%"] |
| 9 | Tela | clicar em "Add prices" | ok |  |
| 10 | Tela | URL contém /\/llm-prices/ | ok | /llm-prices |
| 11 | Tela | "Add prices" abre Prices and budget | ok |  |
| 12 | UX | abrir /llm: utilizável em < 5 s | ok | 1.6 s |
| 13 | Tela | estado vazio com instruções de instrumentação | ok |  |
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

- Aviso de modelo sem preço: [results/01-sem-preco.png](results/01-sem-preco.png)

  ![Aviso de modelo sem preço](results/01-sem-preco.png)
- Estado vazio explica como enviar spans GenAI: [results/02-vazio.png](results/02-vazio.png)

  ![Estado vazio explica como enviar spans GenAI](results/02-vazio.png)
- Saída completa: [results/result.json](results/result.json)
