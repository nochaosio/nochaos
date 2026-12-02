# Infrastructure > Kubernetes: filtrar por namespace

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af1384c009`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/kubernetes/04-filtrar-por-namespace/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 22 verificações ok, 0 falhas, 1 ressalvas de UX | 19 s

## Objetivo

Quem cuida de um time filtra pelo namespace dele; o filtro vale para pods e para workloads e um filtro sem resultado é explicado.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar o cluster (namespaces shop e jobs)
2. Abrir Infrastructure > Kubernetes no cluster
3. Digitar `jobs`
4. Digitar `shop`
5. Trocar para Workloads com `shop` no filtro
6. Digitar `jobs` em Workloads
7. Digitar `zzz-nada`

## Entrada (valores exatos)

- pods: shop/api-7d9f-abcde, shop/api-7d9f-fghij, jobs/migrate-xyz
- workloads: shop/api, shop/web

`<RUN>` nesta execução: `s6af1384c009`.

## Resultado esperado

1. `jobs`: só migrate-xyz
2. `shop`: os 2 pods api-7d9f
3. Workloads com `shop`: api e web (o filtro continua)
4. Workloads com `jobs`: nenhuma linha
5. `zzz-nada`: nenhuma linha, com uma mensagem

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas do cluster cluster aceitas (HTTP 200) | ok | 200,200,200,200,200,200,200,200,200,200 |
| 3 | UX | abrir /infrastructure/kubernetes: utilizável em < 5 s | ok | 2.5 s |
| 4 | Tela | tela mostra migrate-xyz | ok |  |
| 5 | Tela | digitar "jobs" em "Filter by namespace" | ok |  |
| 6 | Tela | `jobs`: só migrate-xyz | ok | migrate-xyz |
| 7 | Tela | digitar "shop" em "Filter by namespace" | ok |  |
| 8 | Tela | `shop`: os 2 pods do namespace | ok | api-7d9f-abcde, api-7d9f-fghij |
| 9 | Tela | digitar "fghij" em "Filter by namespace" | ok |  |
| 10 | Tela | pelo nome do pod: 1 linha | ok | api-7d9f-fghij |
| 11 | Tela | digitar "shop" em "Filter by namespace" | ok |  |
| 12 | Tela | clicar em "Workloads" | ok |  |
| 13 | Tela | filtro continua ao trocar para Workloads | ok | shop |
| 14 | Tela | Workloads com `shop`: api e web | ok | api, web |
| 15 | Tela | digitar "jobs" em "Filter by namespace" | ok |  |
| 16 | Tela | Workloads com `jobs`: nenhuma linha | ok |  |
| 17 | Tela | clicar em "Pods" | ok |  |
| 18 | Tela | digitar "zzz-nada" em "Filter by namespace" | ok |  |
| 19 | Tela | `zzz-nada`: nenhuma linha | ok |  |
| 20 | UX | filtro sem resultado: mensagem explicando o vazio | ressalva | tabela fica só com o cabeçalho |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Kubernetes: filtro sem resultado deixa pods/workloads sem mensagem**. Com um filtro que não casa nada, a tabela de Pods (ou Workloads) mostra só o cabeçalho, sem "No pod matches the filter". Infrastructure.jsx (Kubernetes) não trata `pods.length === 0` / `wl.length === 0`.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Filtro jobs: [results/01-filtro-jobs.png](results/01-filtro-jobs.png)

  ![Filtro jobs](results/01-filtro-jobs.png)
- Filtro sem resultado: [results/02-filtro-vazio.png](results/02-filtro-vazio.png)

  ![Filtro sem resultado](results/02-filtro-vazio.png)
- Saída completa: [results/result.json](results/result.json)
