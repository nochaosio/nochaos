# AI > Prices and budget: sobrescrever um preço de lista e restaurar o padrão

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:10 UTC (run `s6af1398c009`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/prices/02-sobrescrever-e-restaurar-preco-de-lista/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 31 verificações ok, 0 falhas, 1 ressalvas de UX | 32 s

## Objetivo

Quem tem desconto negociado ajusta o preço de um modelo do catálogo e vê o custo mudar; ao desfazer, o preço de lista volta e o custo também (restaurar padrão).

## Pré-condições

1. Conta `e2e-tests` com sessão (owner), módulo `llm` ligado
2. Chave no ambiente `qa-scn`
3. Nenhum preço próprio para `mistral-small` (modelo sem uso na conta)

## Passos

1. Enviar 1 chamada `mistral-small` (1 000 000 / 100 000 tokens) sob `qa-s-<RUN>-negociado`
2. Conferir o custo pelo preço de lista
3. Em Prices and budget, buscar `mistral-small` e clicar no lápis "Set your own price"
4. Trocar Input para `1` e Output para `2`, salvar
5. Conferir o custo no overview
6. Voltar, clicar em "Remove your price" e confirmar
7. Conferir o custo de novo

## Entrada (valores exatos)

- 1 x `mistral-small`: 1 000 000 entrada, 100 000 saída
- Lista: $0,10 / $0,30 por milhão = $0,13
- Próprio: $1 / $2 por milhão = $1,20

`<RUN>` nesta execução: `s6af1398c009`.

## Resultado esperado

1. Antes: $0.13
2. Lápis abre "Price of mistral-small" com o modelo preenchido
3. Depois de salvar: 2 linhas `mistral-small` (yours e lista), overview $1.20
4. Depois de remover: aviso "Your price for mistral-small was removed.", só a linha de lista, overview $0.13

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: custo pelo preço de lista = 0.13 | ok | 0.13 |
| 4 | UX | abrir /llm: utilizável em < 5 s | ok | 4.4 s |
| 5 | Tela | antes: Spend $0.13 | ok | $0.13$0.13 per call |
| 6 | UX | abrir /llm-prices: utilizável em < 5 s | ok | 1.8 s |
| 7 | Tela | digitar "mistral-small" em "Model or provider" | ok |  |
| 8 | Tela | busca deixa só a linha do mistral-small | ok | 1 linhas |
| 9 | Tela | clicar em "Set your own price" | ok |  |
| 10 | Tela | lápis abre o formulário do modelo | ok |  |
| 11 | Tela | formulário vem com o modelo preenchido | ok | mistral-small |
| 12 | Tela | digitar "1" em "Input, per" | ok |  |
| 13 | Tela | digitar "2" em "Output, per" | ok |  |
| 14 | Tela | clicar em "Save price" | ok |  |
| 15 | Tela | aviso de preço salvo | ok |  |
| 16 | Tela | digitar "mistral-small" em "Model or provider" | ok |  |
| 17 | Tela | linha do preço próprio (yours, $1.00/$2.00) | ok | ["mistral-smallyours Mistral $1.00 $2.00 as input as input "] |
| 18 | UX | preço de lista continua visível ao lado do próprio | ressalva | 1 linha(s) |
| 19 | API | API: custo com o preço próprio = 1,20 exato | ok | 1.2 |
| 20 | UX | abrir /llm: utilizável em < 5 s | ok | 2.8 s |
| 21 | Tela | overview: Spend $1.20 | ok | $1.20$1.20 per call |
| 22 | UX | abrir /llm-prices: utilizável em < 5 s | ok | 1.7 s |
| 23 | Tela | digitar "mistral-small" em "Model or provider" | ok |  |
| 24 | Tela | clicar em "Remove your price" | ok |  |
| 25 | Tela | aviso de preço removido | ok |  |
| 26 | Tela | só a linha de lista ($0.10/$0.30) sobra | ok | ["mistral-small Mistral $0.10 $0.30 as input as input "] |
| 27 | API | API: custo volta ao preço de lista | ok | 0.13 |
| 28 | UX | abrir /llm: utilizável em < 5 s | ok | 2.8 s |
| 29 | Tela | overview: Spend volta a $0.13 | ok | $0.13$0.13 per call |
| 30 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 31 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 32 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- confirmação: Remove your price for "mistral-small"? It goes back to the list price, if there is one.

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Prices and budget: ao sobrescrever um preço de lista, o preço de lista some da tabela**. Catalog.Entries() omite a entrada de lista quando há uma própria com o mesmo modelo (apps/services/internal/llm/prices.go:94), mas o portal espera as duas: o ícone "desfazer" (Undo2) só aparece se existir a linha de lista (apps/portal/src/pages/LlmPrices.jsx, prices.some(x => !x.custom && x.model === p.model)), condição que nunca é verdadeira. Resultado: não dá para comparar com o preço de lista, e o botão para restaurar o padrão mostra uma lixeira, como se fosse apagar.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Preço próprio sobre o preço de lista: [results/01-sobrescrito.png](results/01-sobrescrito.png)

  ![Preço próprio sobre o preço de lista](results/01-sobrescrito.png)
- Saída completa: [results/result.json](results/result.json)
