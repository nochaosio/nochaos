# Metrics > Dashboards: trocar o intervalo do dashboard

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:50 UTC (run `s6af134fc008`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/dashboards/04-trocar-intervalo-do-dashboard/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 11 verificações ok, 0 falhas, 0 ressalvas de UX | 8 s

## Objetivo

Com o dashboard RED aberto para um serviço, trocar o intervalo no portal recarrega o dashboard com o novo intervalo sem perder o filtro de serviço.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Desktop 1440 px

## Passos

1. Abrir `/dashboards?d=oop-red&service=qa-s-<RUN>-x&range=15m`
2. Abrir "Past 15 minutes" e escolher "Past 6 hours"
3. Conferir URL e o iframe

## Entrada (valores exatos)

- serviço `qa-s-<RUN>-x` (o filtro é só da URL)

`<RUN>` nesta execução: `s6af134fc008`.

## Resultado esperado

1. URL `range=6h` e `service=` mantido
2. iframe `from=now-6h` e `var-service` mantido

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /dashboards: utilizável em < 5 s | ok | 4.9 s |
| 3 | Tela | tela mostra RED by service | ok |  |
| 4 | Tela | abrir o seletor de intervalo | ok |  |
| 5 | Tela | escolher "Past 6 hours" | ok |  |
| 6 | Tela | URL contém /range=6h/ | ok | /dashboards?d=oop-red&service=qa-s-s6af134fc008-x&range=6h&theme=kanagawa |
| 7 | Tela | URL mantém o serviço | ok | /dashboards?d=oop-red&service=qa-s-s6af134fc008-x&range=6h&theme=kanagawa |
| 8 | Tela | iframe com now-6h e o mesmo var-service | ok | https://nochaos.io/grafana/d/oop-red/?orgId=1&from=now-6h&to=now&var-service=qa-s-s6af134fc008-x&theme=dark&kiosk |
| 9 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 10 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 11 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Dashboard RED em 6 horas: [results/01-red-6h.png](results/01-red-6h.png)

  ![Dashboard RED em 6 horas](results/01-red-6h.png)
- Saída completa: [results/result.json](results/result.json)
