# Infrastructure > Kubernetes: nós e pods do cluster

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af13826006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/kubernetes/01-nos-e-pods-do-cluster/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

Quem abre a visão de Kubernetes vê quantos nós estão prontos, quantos pods rodam, quais têm problema e quais reiniciaram, com os números exatos do k8s_cluster receiver (como o Kubernetes Overview do Datadog).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 2 nós, 3 pods e 2 deployments
2. Conferir a API
3. Abrir Infrastructure > Kubernetes com `?cluster=<cluster>`
4. Ler KPIs, tabela de nós e de pods
5. Conferir destaque dos restarts, ordem dos pods e alinhamento das colunas

## Entrada (valores exatos)

- `qa-s-<RUN>-cluster`: node-a Ready (CPU 0,5), node-b Not ready (CPU 1,5), memória 2e9 de 8e9
- pods shop/api-7d9f-abcde (Running, 0,25 CPU, 256 MB, 3 restarts), shop/api-7d9f-fghij (Running, 0,15), jobs/migrate-xyz (Failed)
- deployments shop/api 3/2, shop/web 2/2

`<RUN>` nesta execução: `s6af13826006`.

## Resultado esperado

1. KPIs: Nodes ready 1 / 2, Pods running 2, problemas/restarts 1 / 3
2. node-a Ready 500m 25% 2 pods; node-b Not ready 1.50 cores 0 pods
3. migrate-xyz (Failed) na 1ª linha, depois api-7d9f-abcde
4. api-7d9f-abcde: 250m, 244 MB, 3 em vermelho e negrito
5. Cabeçalhos alinhados com as células

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas do cluster cluster aceitas (HTTP 200) | ok | 200,200,200,200,200,200,200,200,200,200 |
| 3 | API | API: node-a ready, node-b not ready | ok | true / false |
| 4 | API | API: resumo 2 nós, 1 pronto, Running 2, Failed 1, 3 restarts | ok | {"nodes":2,"nodes_ready":1,"pods_by_phase":{"Failed":1,"Running":2},"restarts":3} |
| 5 | UX | abrir /infrastructure/kubernetes: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | tela mostra node-a, node-b, api-7d9f-abcde, migrate-xyz | ok |  |
| 7 | Tela | KPI Nodes ready = 1 / 2 | ok | 1 / 2 |
| 8 | Tela | KPI Pods running = 2 | ok | 2 |
| 9 | Tela | KPI problemas / restarts = 1 / 3 | ok | 1 / 3 |
| 10 | Tela | node-a: Ready, 500m, memória 25%, 2 pods | ok | node-a \| qa-s-s6af13826006-cluster \| Ready \| 500m \| 25% \| 2 |
| 11 | Tela | node-b: Not ready, 1.50 cores, 0 pods | ok | node-b \| qa-s-s6af13826006-cluster \| Not ready \| 1.50 cores \| 25% \| 0 |
| 12 | Tela | pods: Failed primeiro, depois o que reiniciou | ok | migrate-xyz, api-7d9f-abcde, api-7d9f-fghij |
| 13 | Tela | api-7d9f-abcde: shop, node-a, Running, 250m, 244 MB, 3 restarts | ok | api-7d9f-abcde \| shop \| node-a \| Running \| 250m \| 244 MB \| 3 |
| 14 | Tela | restarts > 0 destacados (cor diferente e negrito) | ok | {"hot":["rgb(201, 83, 86)","600"],"cold":["rgb(220, 215, 186)","400"]} |
| 15 | Tela | tabela de nós: cabeçalhos alinhados com as células | ok | 6 colunas |
| 16 | Tela | tabela de pods: cabeçalhos alinhados com as células | ok | 7 colunas |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Nós: node-a Ready, node-b Not ready: [results/01-k8s-nos.png](results/01-k8s-nos.png)

  ![Nós: node-a Ready, node-b Not ready](results/01-k8s-nos.png)
- Pods com problema e restarts primeiro: [results/02-k8s-pods.png](results/02-k8s-pods.png)

  ![Pods com problema e restarts primeiro](results/02-k8s-pods.png)
- Saída completa: [results/result.json](results/result.json)
