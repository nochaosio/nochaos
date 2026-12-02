# Logs > Log explorer: explorer embutido e troca de intervalo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:44 UTC (run `s6af13386004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/explorer/04-explorer-embutido-e-intervalo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 15 verificações ok, 0 falhas, 1 ressalvas de UX | 17 s

## Objetivo

No desktop o explorer é o Grafana embutido: um link com `?q=` abre já filtrado, mostra as linhas, e trocar o intervalo no seletor do portal muda a URL e o intervalo do explorer.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Desktop 1440 px

## Passos

1. Enviar as 50 linhas para `qa-s-<RUN>-grafana`
2. Abrir `/logs?q=service.name:="<svc>" AND "cache miss"&range=15m`
3. Conferir o iframe: consulta e as linhas `cache miss`
4. Abrir o seletor "Past 15 minutes" e escolher "Past 1 hour"
5. Conferir URL `range=1h` e o iframe com `now-1h`

## Entrada (valores exatos)

- 5 x `cache miss for key product:70N` (WARN) entre as 50 linhas

`<RUN>` nesta execução: `s6af13386004`.

## Resultado esperado

1. iframe com `now-15m` e a consulta
2. linhas `cache miss for key product` no explorer
3. Depois da troca: `range=1h` na URL e `now-1h` no iframe, mesma consulta

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: 5 linhas de cache miss | ok | 5 |
| 4 | UX | abrir /logs: utilizável em < 5 s | ressalva | 5.1 s |
| 5 | Tela | tela mostra Log explorer | ok |  |
| 6 | Tela | iframe do Grafana com a consulta e now-15m | ok | {"a":{"datasource":"logs","queries":[{"refId":"A","datasource":{"uid":"logs","type":"victoriametrics-logs-datasource"},"expr":"service.name:=\"qa-s-s6af13386004-grafana\" AND \"cache miss\""}],"range" |
| 7 | Tela | explorer embutido mostra cache miss for key product | ok |  |
| 8 | Tela | abrir o seletor de intervalo | ok |  |
| 9 | Tela | escolher "Past 1 hour" | ok |  |
| 10 | Tela | URL contém /range=1h/ | ok | /logs?q=service.name:="qa-s-s6af13386004-grafana"+AND+"cache+miss"&range=1h&theme=kanagawa |
| 11 | Tela | iframe recarrega com now-1h e a mesma consulta | ok | {"a":{"datasource":"logs","queries":[{"refId":"A","datasource":{"uid":"logs","type":"victoriametrics-logs-datasource"},"expr":"service.name:=\"qa-s-s6af13386004-grafana\" AND \"cache miss\""}],"range" |
| 12 | Tela | linhas continuam no explorer em 1 h | ok |  |
| 13 | Tela | "Open in new tab" leva ao Grafana com a mesma consulta | ok | https://nochaos.io/grafana/explore?schemaVersion=1&orgId=1&panes={"a":{"datasource":"logs","queries":[{"refId":"A", |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Grafana embutido com as linhas de cache miss (15 min): [results/01-explorer-15m.png](results/01-explorer-15m.png)

  ![Grafana embutido com as linhas de cache miss (15 min)](results/01-explorer-15m.png)
- Saída completa: [results/result.json](results/result.json)
