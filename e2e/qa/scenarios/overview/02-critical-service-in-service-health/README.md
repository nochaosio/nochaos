# Overview: serviço crítico na saúde dos serviços

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:44 UTC (run `s6af133a1002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/overview/02-servico-critico-na-saude-dos-servicos/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 38 s

## Objetivo

Quem está de plantão abre a Overview e enxerga de cara o serviço quebrado: contagem de críticos na faixa de saúde, o serviço no topo do "Service health" (pior taxa de erro primeiro) e um clique para o detalhe (drill-down).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 80 requisições `erp -> faturamento`, todas com erro
2. Esperar o faturamento no RED
3. Abrir `/?env=qa-scn&range=15m`
4. Comparar os contadores healthy/degraded/critical com a classificação dos serviços da API (`/api/red/services`)
5. Conferir o faturamento no cartão "Service health" com 100%
6. Clicar na linha do faturamento

## Entrada (valores exatos)

- `qa-s-<RUN>-faturamento`: 80 x `POST /faturas`, 100 % HTTP 500 (`InvoiceError: sefaz offline`)
- Regra de saúde do portal: erro >= 5 % ou Apdex < 0,7 = crítico; >= 1 % ou Apdex < 0,85 = degradado

`<RUN>` nesta execução: `s6af133a1002`.

## Resultado esperado

1. RED: faturamento com error_rate 1
2. Contadores da faixa de saúde iguais aos da API
3. Faturamento listado no "Service health" com 100%
4. Clique leva a `/services/qa-s-<RUN>-faturamento?range=15m&env=qa-scn`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | RED: faturamento com 80 chamadas e 100 % de erro | ok | 80 chamadas, erro 1 |
| 4 | UX | abrir /: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | tela mostra Service health | ok |  |
| 6 | Tela | contador "critical" igual à API (e >= 1) | ok | tela 2 / API 2 |
| 7 | Tela | contadores healthy e degraded iguais à API | ok | tela 3/0 / API 3/0 |
| 8 | Tela | manchete fala em serviço crítico | ok | 2 services critical |
| 9 | API | API: faturamento entre os 6 piores (o cartão mostra 6) | ok | qa-s-s6af133a1002-faturamento, qa-s-s6af133a1001-checkout, qa-s-s6af1337c003-checkout, qa-s-s6af132fb001-estoque, qa-s-s6af13384003-pagamentos |
| 10 | Tela | "Service health" lista o faturamento com 100% | ok | qa-s-s6af133a1002-faturamento qa-scn 0.09 100% 45 ms — |
| 11 | Tela | abrir a linha "qa-s-s6af133a1002-faturamento" | ok |  |
| 12 | Tela | URL contém /\/services\/qa-s-s6af133a1002-faturamento\?.*env=qa-scn/ | ok | /services/qa-s-s6af133a1002-faturamento?range=15m&env=qa-scn |
| 13 | Tela | detalhe do faturamento abre com o endpoint | ok |  |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- faixa de saúde: 3 healthy | 0 degraded | 2 critical | 0 firing / API {"ok":3,"warn":0,"error":2}

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Faixa de saúde com os serviços críticos: [results/01-faixa-saude.png](results/01-faixa-saude.png)

  ![Faixa de saúde com os serviços críticos](results/01-faixa-saude.png)
- Service health: faturamento com 100% de erro: [results/02-service-health.png](results/02-service-health.png)

  ![Service health: faturamento com 100% de erro](results/02-service-health.png)
- Saída completa: [results/result.json](results/result.json)
