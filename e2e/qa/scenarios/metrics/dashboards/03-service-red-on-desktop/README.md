# Metrics > Dashboards: RED do serviço no desktop

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:53 UTC (run `s6af135b1003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/dashboards/03-red-do-servico-no-desktop/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 11 verificações ok, 0 falhas, 1 ressalvas de UX | 56 s

## Objetivo

O link `/dashboards?d=oop-red&service=<svc>` (o que o detalhe do serviço usa) abre o dashboard no Grafana embutido já filtrado; o breadcrumb volta à lista.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Desktop 1440 px

## Passos

1. Enviar 20 requisições `red-web -> red-api`
2. Abrir `/dashboards?d=oop-red&service=<svc>&range=15m`
3. Conferir título "RED by service", iframe com `var-service` e `now-15m`
4. Conferir no iframe os painéis e o endpoint do serviço
5. Clicar em "Dashboards" no breadcrumb

## Entrada (valores exatos)

- 20 x `GET /api/orders` sem erro

`<RUN>` nesta execução: `s6af135b1003`.

## Resultado esperado

1. iframe `/grafana/d/oop-red/?...var-service=<svc>&from=now-15m`
2. painéis Rate/Endpoints e `GET /api/orders` no Grafana
3. breadcrumb leva a `/dashboards`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: 20 chamadas no RED | ok | 20 |
| 4 | UX | abrir /dashboards: utilizável em < 5 s | ressalva | 5.5 s |
| 5 | Tela | tela mostra RED by service | ok |  |
| 6 | Tela | iframe do dashboard com var-service e now-15m | ok | https://nochaos.io/grafana/d/oop-red/?orgId=1&from=now-15m&to=now&var-service=qa-s-s6af135b1003-red-api&theme=dark&kiosk |
| 7 | Tela | Grafana mostra os painéis e o endpoint do serviço | ok |  |
| 8 | Tela | breadcrumb "Dashboards" é link para a lista | ok | /dashboards?range=15m |
| 9 | Tela | voltou para a lista (/dashboards sem d=) | ok | https://nochaos.io/dashboards?range=15m |
| 10 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 11 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 12 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Dashboard RED filtrado por qa-s-s6af135b1003-red-api: [results/01-red-desktop.png](results/01-red-desktop.png)

  ![Dashboard RED filtrado por qa-s-s6af135b1003-red-api](results/01-red-desktop.png)
- Saída completa: [results/result.json](results/result.json)
