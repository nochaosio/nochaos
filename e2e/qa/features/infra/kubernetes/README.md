# Infrastructure > Kubernetes

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/infra/kubernetes/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 22 s

## Objetivo

Verificar que um cluster enviado no formato dos receivers k8s_cluster/kubeletstats aparece com nós (ready/not ready), pods por fase, CPU/memória, restarts e o deployment com desired/available exatos.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar métricas de 2 nós, 3 pods, contêineres e 1 deployment
2. Consultar `GET /api/infra/kubernetes?range=15m&cluster=<cluster>`
3. Abrir `/infrastructure/kubernetes?cluster=<cluster>`; estado vazio

## Entrada (valores exatos)

- `k8s.cluster.name=qa-cluster-<RUN>`
- node-a ready (1), cpu 0,5, working set 2e9, available 6e9; node-b not ready (0), cpu 1,5
- pods: shop/api-7d9f-abcde (Running, node-a, cpu 0,25, 256 MB, 3 restarts), shop/api-7d9f-fghij (Running, node-a), jobs/migrate-xyz (Failed, node-b)
- deployment shop/api desired 3, available 2

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. cluster listado
2. node-a ready, node-b not ready
3. pods Running 2, Failed 1; pods por nó 2/0
4. restarts 3
5. deployment 3/2
6. tela mostra node-a e api-7d9f-abcde

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas k8s aceitas | ok | 200,200,200,200,200,200,200,200,200 |
| 3 | API | cluster listado | ok |  |
| 4 | API | node-a ready, node-b not ready | ok | true / false |
| 5 | API | CPU dos nós 0,5 / 1,5 | ok | 0.5 / 1.5 |
| 6 | API | memória node-a 2e9 / 8e9 | ok | 2000000000 / 8000000000 |
| 7 | API | pods Running por nó 2 / 0 | ok | 2 / 0 |
| 8 | API | resumo: 2 nós, 1 ready, Running 2, Failed 1 | ok | {"nodes":2,"nodes_ready":1,"pods_by_phase":{"Failed":1,"Running":2},"restarts":3} |
| 9 | API | pod: CPU 0,25, memória 256 MB, 3 restarts | ok | 0.25 / 256000000 / 3 |
| 10 | API | deployment api 3 desejados / 2 disponíveis | ok | {"cluster":"qa-cluster-q6aed13a9","namespace":"shop","kind":"Deployment","name":"api","desired":3,"available":2} |
| 11 | Tela | Kubernetes: renderiza sem erro de tela | ok | 642 chars, em /infrastructure/kubernetes |
| 12 | Tela | Kubernetes: mostra os dados enviados | ok | node-a, api-7d9f-abcde |
| 13 | UX | Kubernetes [dark]: sem erros no console | ok |  |
| 14 | UX | Kubernetes [dark]: sem chamadas de API falhando | ok |  |
| 15 | UX | Kubernetes [dark]: utilizável em < 5 s | ok | 0.6 s, dados em 0.6 s |
| 16 | UX | Kubernetes [light]: sem erros no console | ok |  |
| 17 | UX | Kubernetes [light]: sem chamadas de API falhando | ok |  |
| 18 | UX | Kubernetes [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 19 | UX | Kubernetes [mobile]: sem erros no console | ok |  |
| 20 | UX | Kubernetes [mobile]: sem chamadas de API falhando | ok |  |
| 21 | UX | Kubernetes [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 22 | UX | Kubernetes [390px]: sem rolagem horizontal | ok | 0px |
| 23 | UX | Kubernetes sem dados: estado vazio explicado | ok | INFRASTRUCTURE Kubernetes Nodes, pods and workloads from the kubeletstats and k8s_cluster receivers. qa-vazio Past 15 minutes No Kubernetes cluster reporting De |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/infrastructure/kubernetes?cluster=qa-cluster-q6aed13a9&range=15m` | desktop, tema escuro | 0.6 s | 0.6 s | sim | 0 | 0 | - |
| `/infrastructure/kubernetes?cluster=qa-cluster-q6aed13a9&range=15m` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/infrastructure/kubernetes?cluster=qa-cluster-q6aed13a9&range=15m` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Nós: node-a ready, node-b not ready: [results/01-k8s-nos.png](results/01-k8s-nos.png)

  ![Nós: node-a ready, node-b not ready](results/01-k8s-nos.png)
- Pods com fase, CPU, memória e restarts: [results/02-k8s-pods.png](results/02-k8s-pods.png)

  ![Pods com fase, CPU, memória e restarts](results/02-k8s-pods.png)
- Nós: node-a ready, node-b not ready (tema claro): [results/03-k8s-nos-light.png](results/03-k8s-nos-light.png)

  ![Nós: node-a ready, node-b not ready (tema claro)](results/03-k8s-nos-light.png)
- Nós: node-a ready, node-b not ready (celular 390 px): [results/04-k8s-nos-mobile.png](results/04-k8s-nos-mobile.png)

  ![Nós: node-a ready, node-b not ready (celular 390 px)](results/04-k8s-nos-mobile.png)
- Estado vazio: [results/05-k8s-vazio.png](results/05-k8s-vazio.png)

  ![Estado vazio](results/05-k8s-vazio.png)
- Saída completa: [results/result.json](results/result.json)
