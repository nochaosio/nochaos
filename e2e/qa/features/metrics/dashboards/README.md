# Metrics > Dashboards

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:42 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/metrics/dashboards/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 29 verificações ok, 0 falhas, 0 ressalvas de UX | 93 s

## Objetivo

Verificar que os dashboards provisionados carregam e que o dashboard RED mostra as chamadas do serviço enviado.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 30 requisições (3 com erro) para `qa-dash-<RUN>`
2. Listar `GET /grafana/api/search?type=dash-db` e abrir cada dashboard pela API
3. Consultar `oop_red_calls_total` do serviço (soma em 15 min)
4. Abrir `/dashboards` e `/dashboards?d=oop-red&service=<svc>`

## Entrada (valores exatos)

- `qa-dash-<RUN>-web` -> `qa-dash-<RUN>`, 30 x `GET /api/orders`, 3 com erro

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Pelo menos 1 dashboard, cada um com painéis
2. RED: 30 chamadas
3. Tela do dashboard RED mostra os títulos dos painéis

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | dashboards provisionados | ok | oop-red |
| 4 | API | dashboard oop-red carrega com painéis | ok | 6 painéis |
| 5 | API | RED: 30 chamadas no dashboard | ok | 30 |
| 6 | Tela | Dashboards (lista): renderiza sem erro de tela | ok | 278 chars, em /dashboards |
| 7 | Tela | Dashboards (lista): mostra os dados enviados | ok | /RED/i |
| 8 | UX | Dashboards (lista) [dark]: sem erros no console | ok |  |
| 9 | UX | Dashboards (lista) [dark]: sem chamadas de API falhando | ok |  |
| 10 | UX | Dashboards (lista) [dark]: utilizável em < 5 s | ok | 1.4 s, dados em 2.1 s |
| 11 | UX | Dashboards (lista) [light]: sem erros no console | ok |  |
| 12 | UX | Dashboards (lista) [light]: sem chamadas de API falhando | ok |  |
| 13 | UX | Dashboards (lista) [light]: utilizável em < 5 s | ok | 0.8 s, dados em 1.5 s |
| 14 | UX | Dashboards (lista) [mobile]: sem erros no console | ok |  |
| 15 | UX | Dashboards (lista) [mobile]: sem chamadas de API falhando | ok |  |
| 16 | UX | Dashboards (lista) [mobile]: utilizável em < 5 s | ok | 0.7 s, dados em 1.4 s |
| 17 | UX | Dashboards (lista) [390px]: sem rolagem horizontal | ok | 0px |
| 18 | Tela | Dashboard RED do serviço: renderiza sem erro de tela | ok | 376 chars, em /dashboards |
| 19 | Tela | Dashboard RED do serviço: mostra os dados enviados | ok | Rate (req/s), Errors (%) |
| 20 | UX | Dashboard RED do serviço [dark]: sem erros no console | ok |  |
| 21 | UX | Dashboard RED do serviço [dark]: sem chamadas de API falhando | ok |  |
| 22 | UX | Dashboard RED do serviço [dark]: utilizável em < 5 s | ok | 0.7 s, dados em 1.4 s |
| 23 | UX | Dashboard RED do serviço [light]: sem erros no console | ok |  |
| 24 | UX | Dashboard RED do serviço [light]: sem chamadas de API falhando | ok |  |
| 25 | UX | Dashboard RED do serviço [light]: utilizável em < 5 s | ok | 0.7 s, dados em 1.4 s |
| 26 | UX | Dashboard RED do serviço [mobile]: sem erros no console | ok |  |
| 27 | UX | Dashboard RED do serviço [mobile]: sem chamadas de API falhando | ok |  |
| 28 | UX | Dashboard RED do serviço [mobile]: utilizável em < 5 s | ok | 0.7 s, dados em 1.4 s |
| 29 | UX | Dashboard RED do serviço [390px]: sem rolagem horizontal | ok | 0px |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/dashboards` | desktop, tema escuro | 1.4 s | 2.1 s | sim | 0 | 0 | - |
| `/dashboards` | desktop, tema claro | 0.8 s | 1.5 s | sim | 0 | 0 | - |
| `/dashboards` | celular 390 px | 0.7 s | 1.4 s | sim | 0 | 0 | 0 px |
| `/dashboards?d=oop-red&service=qa-dash-q6aed13a9&range=15m` | desktop, tema escuro | 0.7 s | 1.4 s | sim | 0 | 0 | - |
| `/dashboards?d=oop-red&service=qa-dash-q6aed13a9&range=15m` | desktop, tema claro | 0.7 s | 1.4 s | sim | 0 | 0 | - |
| `/dashboards?d=oop-red&service=qa-dash-q6aed13a9&range=15m` | celular 390 px | 0.7 s | 1.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Lista de dashboards provisionados: [results/01-dashboards-lista.png](results/01-dashboards-lista.png)

  ![Lista de dashboards provisionados](results/01-dashboards-lista.png)
- Lista de dashboards provisionados (tema claro): [results/02-dashboards-lista-light.png](results/02-dashboards-lista-light.png)

  ![Lista de dashboards provisionados (tema claro)](results/02-dashboards-lista-light.png)
- Lista de dashboards provisionados (celular 390 px): [results/03-dashboards-lista-mobile.png](results/03-dashboards-lista-mobile.png)

  ![Lista de dashboards provisionados (celular 390 px)](results/03-dashboards-lista-mobile.png)
- Dashboard RED filtrado por qa-dash-q6aed13a9: [results/04-dashboard-red.png](results/04-dashboard-red.png)

  ![Dashboard RED filtrado por qa-dash-q6aed13a9](results/04-dashboard-red.png)
- Dashboard RED filtrado por qa-dash-q6aed13a9 (tema claro): [results/05-dashboard-red-light.png](results/05-dashboard-red-light.png)

  ![Dashboard RED filtrado por qa-dash-q6aed13a9 (tema claro)](results/05-dashboard-red-light.png)
- Dashboard RED filtrado por qa-dash-q6aed13a9 (celular 390 px): [results/06-dashboard-red-mobile.png](results/06-dashboard-red-mobile.png)

  ![Dashboard RED filtrado por qa-dash-q6aed13a9 (celular 390 px)](results/06-dashboard-red-mobile.png)
- Saída completa: [results/result.json](results/result.json)
