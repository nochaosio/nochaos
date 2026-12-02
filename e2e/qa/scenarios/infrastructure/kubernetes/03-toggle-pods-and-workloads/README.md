# Infrastructure > Kubernetes: alternar entre pods e workloads

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af1383a008`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/kubernetes/03-alternar-pods-e-workloads/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 19 verificações ok, 0 falhas, 1 ressalvas de UX | 18 s

## Objetivo

Depois de ver os pods, o usuário troca para Workloads e acha de cara o deployment que não tem todas as réplicas, como o "Deployments" do Datadog ou o workload view do Dynatrace.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar o cluster com os deployments shop/api (3 desejados, 2 disponíveis) e shop/web (2/2)
2. Abrir Infrastructure > Kubernetes no cluster
3. Clicar em "Workloads"
4. Ler as linhas, a ordem e as cores
5. Clicar em "Pods"

## Entrada (valores exatos)

- `qa-s-<RUN>-cluster` (mesmo cluster do cenário 01)
- deployments: shop/api desired 3 available 2; shop/web desired 2 available 2

`<RUN>` nesta execução: `s6af1383a008`.

## Resultado esperado

1. Título do cartão muda para "Workloads", colunas Workload, Kind, Namespace, Available / desired
2. api: Deployment, shop, "2 / 3" com selo de erro, na 1ª linha
3. web: "2 / 2" com selo ok
4. De volta em "Pods": pods aparecem de novo

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas do cluster cluster aceitas (HTTP 200) | ok | 200,200,200,200,200,200,200,200,200,200 |
| 3 | API | API: deployment api 3 desejados / 2 disponíveis | ok | {"cluster":"qa-s-s6af1383a008-cluster","namespace":"shop","kind":"Deployment","name":"api","desired":3,"available":2} |
| 4 | UX | abrir /infrastructure/kubernetes: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | tela mostra api-7d9f-abcde | ok |  |
| 6 | Tela | clicar em "Workloads" | ok |  |
| 7 | Tela | tela mostra Available / desired, Deployment | ok |  |
| 8 | Tela | título do cartão vira "Workloads" | ok | Nodes \| Workloadsdegraded firstPodsWorkloads |
| 9 | Tela | colunas de workloads | ok | Workload \| Kind \| Namespace \| Available / desired |
| 10 | Tela | api (degradado) na 1ª linha | ok | api |
| 11 | Tela | api: Deployment, shop, 2 / 3 | ok | api \| Deployment \| shop \| 2 / 3 |
| 12 | Tela | web: Deployment, shop, 2 / 2 | ok | web \| Deployment \| shop \| 2 / 2 |
| 13 | Tela | selo vermelho no degradado e verde no completo | ok | badge error, badge ok |
| 14 | Tela | pods somem na aba Workloads | ok |  |
| 15 | Tela | clicar em "Pods" | ok |  |
| 16 | Tela | de volta em Pods: pods e coluna Restarts | ok |  |
| 17 | UX | a aba escolhida fica na URL (compartilhável) | ressalva | /infrastructure/kubernetes?cluster=qa-s-s6af1383a008-cluster&range=15m&theme=kanagawa |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Workloads: api degradado primeiro: [results/01-workloads.png](results/01-workloads.png)

  ![Workloads: api degradado primeiro](results/01-workloads.png)
- Saída completa: [results/result.json](results/result.json)
