# Metrics > Metrics explorer: explorer embutido e troca de intervalo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:51 UTC (run `s6af13541013`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/explorer/05-explorer-embutido-e-intervalo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 14 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

No desktop, um link `/metrics?q=` abre o Grafana embutido já com a consulta e o resultado; trocar o intervalo no portal muda o do explorer.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Desktop 1440 px

## Passos

1. Enviar a gauge com 2 filas
2. Abrir `/metrics?q=qa_s_<RUN>_fila_tamanho&range=15m`
3. Conferir o iframe (consulta, now-15m) e as séries `emails`/`sms` na legenda
4. Escolher "Past 1 hour" no seletor de intervalo

## Entrada (valores exatos)

- gauge com rótulo `queue` = emails / sms

`<RUN>` nesta execução: `s6af13541013`.

## Resultado esperado

1. iframe com a consulta e `now-15m`
2. legenda do Grafana mostra emails e sms
3. `range=1h` na URL e `now-1h` no iframe

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas aceitas (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: séries no VictoriaMetrics (2 filas, contador 2700) | ok |  |
| 4 | UX | abrir /metrics: utilizável em < 5 s | ok | 4.2 s |
| 5 | Tela | tela mostra Metrics explorer | ok |  |
| 6 | Tela | iframe com a consulta e now-15m | ok | {"a":{"datasource":"metrics","queries":[{"refId":"A","datasource":{"uid":"metrics","type":"prometheus"},"expr":"qa_s_s6af13541013_fila_tamanho"}],"range":{"from":"now-15m","to":"now"}}}&theme=dark&kio |
| 7 | Tela | legenda do explorer mostra as 2 filas | ok |  |
| 8 | Tela | abrir o seletor de intervalo | ok |  |
| 9 | Tela | escolher "Past 1 hour" | ok |  |
| 10 | Tela | URL contém /range=1h/ | ok | /metrics?q=qa_s_s6af13541013_fila_tamanho&range=1h&theme=kanagawa |
| 11 | Tela | iframe recarrega com now-1h e a mesma consulta | ok | {"a":{"datasource":"metrics","queries":[{"refId":"A","datasource":{"uid":"metrics","type":"prometheus"},"expr":"qa_s_s6af13541013_fila_tamanho"}],"range":{"from":"now-1h","to":"now"}}}&theme=dark&kios |
| 12 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 13 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 14 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Grafana embutido com a gauge: [results/01-metrics-embutido.png](results/01-metrics-embutido.png)

  ![Grafana embutido com a gauge](results/01-metrics-embutido.png)
- Saída completa: [results/result.json](results/result.json)
