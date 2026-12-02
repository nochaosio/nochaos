# Settings > Get started

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/settings/get-started/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 21 verificações ok, 0 falhas, 0 ressalvas de UX | 21 s

## Objetivo

Verificar que cada um dos 8 métodos de "Choose how to send data" mostra um snippet com o endpoint de ingestão da conta e a configuração específica do método, e que o passo "Verify data is arriving" detecta serviços. A execução real de cada snippet está em suites/onboarding/* (e qa/languages, qa/k8s-operator).

## Pré-condições

1. Conta `e2e-tests` com dados recentes (o próprio run envia)

## Passos

1. Para cada método, abrir `/setup?method=<m>` e ler os blocos de código
2. Conferir o trecho característico e o endpoint `https://ingest.nochaos.io`
3. Conferir "Receiving data from N service"
4. Recortar o seletor de métodos, o snippet do SDK e "Your connection"; celular e tema claro

## Entrada (valores exatos)

- `sdk`: snippet contém `OTEL_EXPORTER_OTLP_ENDPOINT`
- `collector`: snippet contém `otlphttp/nochaos`
- `k8s`: snippet contém `kind: Instrumentation`
- `hosts`: snippet contém `hostmetrics:`
- `kubernetes`: snippet contém `kubeletstats`
- `test`: snippet contém `telemetrygen`
- `events`: snippet contém `/v1/events`
- `browser`: snippet contém `/sdk/nochaos.js`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. 8 métodos com o trecho e o endpoint
2. verificação "Receiving data from N service(s)"
3. sem rolagem horizontal no celular (blocos de código rolam dentro do cartão)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | método sdk: snippet com "OTEL_EXPORTER_OTLP_ENDPOINT" e o endpoint | ok | 757 chars; endpoint ok |
| 3 | API | método collector: snippet com "otlphttp/nochaos" e o endpoint | ok | 779 chars; endpoint ok |
| 4 | API | método k8s: snippet com "kind: Instrumentation" e o endpoint | ok | 734 chars; endpoint ok |
| 5 | API | método hosts: snippet com "hostmetrics:" e o endpoint | ok | 1166 chars; endpoint ok |
| 6 | API | método kubernetes: snippet com "kubeletstats" e o endpoint | ok | 1932 chars; endpoint ok |
| 7 | API | método test: snippet com "telemetrygen" e o endpoint | ok | 300 chars; endpoint ok |
| 8 | API | método events: snippet com "/v1/events" e o endpoint | ok | 422 chars; endpoint ok |
| 9 | API | método browser: snippet com "/sdk/nochaos.js" e o endpoint | ok | 544 chars; endpoint ok |
| 10 | Tela | Get started: renderiza sem erro de tela | ok | 1526 chars, em /setup |
| 11 | Tela | Get started: mostra os dados enviados | ok | /Receiving data from \d+ service/i |
| 12 | UX | Get started [dark]: sem erros no console | ok |  |
| 13 | UX | Get started [dark]: sem chamadas de API falhando | ok |  |
| 14 | UX | Get started [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 15 | UX | Get started [light]: sem erros no console | ok |  |
| 16 | UX | Get started [light]: sem chamadas de API falhando | ok |  |
| 17 | UX | Get started [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 18 | UX | Get started [mobile]: sem erros no console | ok |  |
| 19 | UX | Get started [mobile]: sem chamadas de API falhando | ok |  |
| 20 | UX | Get started [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 1.0 s |
| 21 | UX | Get started [390px]: sem rolagem horizontal | ok | 0px |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/setup?method=sdk` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/setup?method=sdk` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/setup?method=sdk` | celular 390 px | 0.3 s | 1.0 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Método sdk com o snippet: [results/01-setup-sdk.png](results/01-setup-sdk.png)

  ![Método sdk com o snippet](results/01-setup-sdk.png)
- Método collector com o snippet: [results/02-setup-collector.png](results/02-setup-collector.png)

  ![Método collector com o snippet](results/02-setup-collector.png)
- Verificação de dados chegando: [results/03-setup-verificacao.png](results/03-setup-verificacao.png)

  ![Verificação de dados chegando](results/03-setup-verificacao.png)
- Endpoint e chave da conta: [results/04-setup-conexao.png](results/04-setup-conexao.png)

  ![Endpoint e chave da conta](results/04-setup-conexao.png)
- Verificação de dados chegando (tema claro): [results/05-setup-verificacao-light.png](results/05-setup-verificacao-light.png)

  ![Verificação de dados chegando (tema claro)](results/05-setup-verificacao-light.png)
- Verificação de dados chegando (celular 390 px): [results/06-setup-verificacao-mobile.png](results/06-setup-verificacao-mobile.png)

  ![Verificação de dados chegando (celular 390 px)](results/06-setup-verificacao-mobile.png)
- Saída completa: [results/result.json](results/result.json)
