# Infrastructure > Kubernetes: escolher o cluster

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:40 UTC (run `s6af140ba002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/kubernetes/02-seletor-de-cluster/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 25 verificações ok, 0 falhas, 0 ressalvas de UX | 20 s

## Objetivo

Com vários clusters (prod, staging), o usuário escolhe um no seletor e só vê os nós e pods dele; a escolha fica na URL para compartilhar, e "All clusters" volta a juntar tudo.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar o cluster `prod` (2 nós, 1 pod) e o `stg` (1 nó, 2 pods, 1 Pending)
2. Abrir Infrastructure > Kubernetes sem cluster
3. Escolher `prod` no seletor
4. Escolher `stg`
5. Escolher "All clusters"

## Entrada (valores exatos)

- `qa-s-<RUN>-prod`: prod-node-1, prod-node-2 (Ready); pod shop/checkout-1 Running
- `qa-s-<RUN>-stg`: stg-node-1 (Ready); pods checkout-stg-1 Running, checkout-stg-2 Pending

`<RUN>` nesta execução: `s6af140ba002`.

## Resultado esperado

1. Os 2 clusters no seletor
2. prod: URL `cluster=qa-s-<RUN>-prod`, KPI Nodes ready 2 / 2, sem stg-node-1
3. stg: KPI Nodes ready 1 / 1, Pods running 1, problemas 1, sem prod-node-1
4. "All clusters": `cluster` sai da URL e os nós dos dois aparecem

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas do cluster prod aceitas (HTTP 200) | ok | 200,200,200,200 |
| 3 | API | métricas do cluster stg aceitas (HTTP 200) | ok | 200,200,200,200,200 |
| 4 | API | API: os 2 clusters listados sem filtro | ok | qa-s-s6af140ba002-prod, qa-s-s6af140ba002-stg |
| 5 | UX | abrir /infrastructure/kubernetes: utilizável em < 5 s | ok | 2.8 s |
| 6 | Tela | seletor oferece os 2 clusters e "All clusters" | ok | 3 opções |
| 7 | Tela | URL com cluster=prod | ok | /infrastructure/kubernetes?range=15m&theme=kanagawa&cluster=qa-s-s6af140ba002-prod |
| 8 | Tela | escolher o cluster mantém o range (15m) na URL | ok | /infrastructure/kubernetes?range=15m&theme=kanagawa&cluster=qa-s-s6af140ba002-prod |
| 9 | Tela | com prod escolhido, o seletor ainda oferece o stg | ok | , qa-s-s6af140ba002-prod, qa-s-s6af140ba002-stg |
| 10 | Tela | tela mostra prod-node-1, prod-node-2, checkout-1 | ok |  |
| 11 | Tela | nó do stg some com prod escolhido | ok |  |
| 12 | Tela | prod: Nodes ready 2 / 2 | ok | 2 / 2 |
| 13 | Tela | URL com cluster=stg | ok | /infrastructure/kubernetes?range=15m&theme=kanagawa&cluster=qa-s-s6af140ba002-stg |
| 14 | Tela | tela mostra stg-node-1, checkout-stg-2, Pending | ok |  |
| 15 | Tela | nó do prod some com stg escolhido | ok |  |
| 16 | Tela | stg: Nodes ready 1 / 1 | ok | 1 / 1 |
| 17 | Tela | stg: Pods running 1 | ok | 1 |
| 18 | Tela | stg: 1 pod com problema (Pending), 0 restarts | ok | 1 / 0 |
| 19 | Tela | "All clusters": cluster sai da URL | ok | /infrastructure/kubernetes?range=15m&theme=kanagawa |
| 20 | Tela | nós dos dois clusters de volta | ok |  |
| 21 | UX | abrir /infrastructure/kubernetes: utilizável em < 5 s | ok | 1.6 s |
| 22 | Tela | URL com cluster abre com o seletor já no cluster | ok | qa-s-s6af140ba002-stg |
| 23 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 24 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 25 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Só os nós do cluster prod: [results/01-cluster-prod.png](results/01-cluster-prod.png)

  ![Só os nós do cluster prod](results/01-cluster-prod.png)
- Saída completa: [results/result.json](results/result.json)
