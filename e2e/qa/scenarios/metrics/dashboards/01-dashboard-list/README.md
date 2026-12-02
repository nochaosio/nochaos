# Metrics > Dashboards: lista de dashboards provisionados

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:53 UTC (run `s6af135a9001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/dashboards/01-lista-de-dashboards/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 7 s

## Objetivo

Quem abre Dashboards vê os dashboards prontos da conta (como os "out of the box" do Datadog/New Relic) no desktop e no celular, e tem o atalho para criar um novo.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Listar `GET /grafana/api/search?type=dash-db`
2. Abrir Metrics > Dashboards no desktop e conferir o iframe
3. Conferir o botão "New dashboard"
4. Abrir no celular e conferir a lista própria do portal (título e tags)

## Entrada (valores exatos)

- Nenhuma (dashboards provisionados: `oop-red` "RED by service: metrics and logs")

`<RUN>` nesta execução: `s6af135a9001`.

## Resultado esperado

1. Desktop: iframe `/grafana/dashboards` lista cada título da API
2. "New dashboard" aponta para `/grafana/dashboard/new`
3. Celular: mesma quantidade de itens, com tags

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API: dashboards provisionados | ok | oop-red RED by service: metrics and logs |
| 3 | UX | abrir /dashboards: utilizável em < 5 s | ok | 3.7 s |
| 4 | Tela | tela mostra Dashboards | ok |  |
| 5 | Tela | iframe aponta para a lista do Grafana | ok | https://nochaos.io/grafana/dashboards?orgId=1&theme=dark&kiosk |
| 6 | Tela | lista do Grafana mostra a pasta nochaos | ok |  |
| 7 | Tela | expandir a pasta nochaos | ok |  |
| 8 | Tela | lista do Grafana mostra todos os dashboards da API | ok |  |
| 9 | Tela | "New dashboard" aponta para /grafana/dashboard/new | ok | /grafana/dashboard/new?orgId=1 |
| 10 | UX | abrir /dashboards: utilizável em < 5 s | ok | 1.4 s |
| 11 | Tela | celular lista os mesmos títulos | ok |  |
| 12 | Tela | celular: mesma quantidade da API | ok | 1 de 1 |
| 13 | Tela | tags do dashboard aparecem | ok |  |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- UX: os dashboards provisionados ficam na pasta "nochaos", fechada por padrão: a lista abre sem nenhum dashboard visível

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Lista de dashboards (Grafana embutido): [results/01-lista-desktop.png](results/01-lista-desktop.png)

  ![Lista de dashboards (Grafana embutido)](results/01-lista-desktop.png)
- Lista de dashboards no celular: [results/02-lista-celular.png](results/02-lista-celular.png)

  ![Lista de dashboards no celular](results/02-lista-celular.png)
- Saída completa: [results/result.json](results/result.json)
