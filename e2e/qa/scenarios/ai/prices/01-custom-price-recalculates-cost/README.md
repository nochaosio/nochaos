# AI > Prices and budget: preço próprio de um modelo recalcula o custo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:13 UTC (run `s6af13a47001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/prices/01-preco-proprio-recalcula-custo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 27 verificações ok, 0 falhas, 0 ressalvas de UX | 23 s

## Objetivo

Quem roda um modelo próprio (ou paga preço negociado) cadastra o preço por milhão de tokens e o gasto aparece no LLM overview, retroativamente para as chamadas já enviadas.

## Pré-condições

1. Conta `e2e-tests` com sessão (owner), módulo `llm` ligado
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 2 chamadas do modelo `qa-s-<RUN>-ft-modelo` (100 000 / 10 000 tokens) sob `qa-s-<RUN>-ft`
2. Conferir no overview: Cost "no price"
3. Abrir AI > Prices and budget, clicar em "Add a price"
4. Preencher Model, Provider `self-hosted`, Input `1.5`, Output `6` e salvar
5. Conferir o aviso, o filtro "Your prices" com o selo "yours"
6. Voltar ao overview filtrado pelo serviço

## Entrada (valores exatos)

- 2 x `qa-s-<RUN>-ft-modelo`: 100 000 entrada, 10 000 saída
- Preço próprio: $1,50 entrada, $6,00 saída por milhão
- Esperado: 2 x (0,15 + 0,06) = $0,42

`<RUN>` nesta execução: `s6af13a47001`.

## Resultado esperado

1. Antes: Cost "no price" e aviso de modelo sem preço
2. Depois de salvar: "Price of ... saved", linha com "yours", $1.50 e $6.00
3. Overview: Spend $0.42, sem aviso; API cost_usd = 0,42 exato

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API antes: 2 chamadas sem preço, custo 0 | ok | {"calls":2,"errors":0,"error_rate":0,"tokens":{"input":200000,"output":20000,"cache_read":0,"cache_write":0},"cost_usd":0,"cache_ratio":0,"unpriced_calls":2,"av |
| 4 | UX | abrir /llm: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | tela mostra qa-s-s6af13a47001-ft-modelo | ok |  |
| 6 | Tela | antes: Cost "no price" na linha do modelo | ok | ["qa-s-s6af13a47001-ft-modelo","self-hosted","2","0%","200.0k","20.0k","0%","1.20 s","1.20 s","no price","100%"] |
| 7 | UX | abrir /llm-prices: utilizável em < 5 s | ok | 1.6 s |
| 8 | Tela | tela mostra Price catalog, Settings | ok |  |
| 9 | Tela | clicar em "Add a price" | ok |  |
| 10 | Tela | formulário "New price" abre | ok |  |
| 11 | Tela | digitar "qa-s-s6af13a47001-ft-modelo" em "llama" | ok |  |
| 12 | Tela | digitar "self-hosted" em "self-hosted" | ok |  |
| 13 | Tela | digitar "1.5" em "Input, per" | ok |  |
| 14 | Tela | digitar "6" em "Output, per" | ok |  |
| 15 | Tela | clicar em "Save price" | ok |  |
| 16 | Tela | aviso de preço salvo | ok |  |
| 17 | Tela | clicar em "Your prices" | ok |  |
| 18 | Tela | catálogo "Your prices": modelo com selo yours, $1.50 e $6.00, cache "as input" | ok | ["qa-s-s6af13a47001-ft-modeloyours","self-hosted","$1.50","$6.00","as input","as input",""] |
| 19 | API | API: preço próprio gravado (1,5 / 6) | ok | {"model":"qa-s-s6af13a47001-ft-modelo","provider":"self-hosted","input":1.5,"output":6,"custom":true} |
| 20 | API | API depois: custo = 2 x (0,15 + 0,06) = 0,42 exato, nada sem preço | ok | 0.42, sem preço 0 |
| 21 | UX | abrir /llm: utilizável em < 5 s | ok | 2.8 s |
| 22 | Tela | overview: Spend $0.42 | ok | $0.42$0.21 per call |
| 23 | Tela | aviso de modelo sem preço some | ok |  |
| 24 | Tela | linha do modelo com $0.42 | ok | ["qa-s-s6af13a47001-ft-modelo","self-hosted","2","0%","200.0k","20.0k","0%","1.20 s","1.20 s","$0.42","100%"] |
| 25 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 26 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 27 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Formulário de preço próprio preenchido: [results/01-formulario.png](results/01-formulario.png)

  ![Formulário de preço próprio preenchido](results/01-formulario.png)
- "Your prices" com o preço cadastrado: [results/02-seus-precos.png](results/02-seus-precos.png)

  !["Your prices" com o preço cadastrado](results/02-seus-precos.png)
- Saída completa: [results/result.json](results/result.json)
