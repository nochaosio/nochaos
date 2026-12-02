# Settings > Get started: cada método mostra o snippet com o endpoint da conta

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:02 UTC (run `s6af137b3001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/get-started/01-snippet-de-cada-metodo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 27 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

Quem chega para instrumentar escolhe o método (SDK, Collector, operador, hosts, cluster, teste, eventos, browser) e recebe um snippet pronto, com o endpoint de ingestão da própria conta e um marcador claro para a chave, como o "Add data" do Datadog/New Relic.

## Pré-condições

1. Conta `e2e-tests` com sessão (sem chave recém-criada no estado da navegação)

## Passos

1. Abrir Settings > Get started
2. Clicar em cada um dos 8 botões de método
3. Ler o bloco de código depois de cada clique
4. No SDK, alternar HTTP/gRPC
5. Conferir o cartão "Your connection"

## Entrada (valores exatos)

- OpenTelemetry SDK: trecho `OTEL_EXPORTER_OTLP_ENDPOINT`
- OpenTelemetry Collector: trecho `otlphttp/nochaos`
- Kubernetes operator: trecho `kind: Instrumentation`
- Linux hosts: trecho `hostmetrics:`
- Kubernetes cluster: trecho `kubeletstats`
- Send test data: trecho `telemetrygen`
- Business events: trecho `/v1/events`
- Browser (RUM): trecho `/sdk/nochaos.js`
- Endpoint: `ingest_url` de `/api/me`; chave: `<YOUR_API_KEY>`

`<RUN>` nesta execução: `s6af137b3001`.

## Resultado esperado

1. Cada clique troca o snippet para o do método (botão fica primário)
2. Todos com o endpoint (telemetrygen como host:443) e `<YOUR_API_KEY>`
3. gRPC troca `OTEL_EXPORTER_OTLP_PROTOCOL` para `grpc`
4. "Your connection" mostra o endpoint e o link "Create or view keys"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /setup: utilizável em < 5 s | ok | 4.0 s |
| 3 | Tela | clicar em "OpenTelemetry SDK" | ok |  |
| 4 | Tela | OpenTelemetry SDK: snippet do método, com endpoint e marcador da chave | ok | OTEL_EXPORTER_OTLP_ENDPOINT: true; endpoint: true; chave: true; botão ativo: true |
| 5 | Tela | clicar em "OpenTelemetry Collector" | ok |  |
| 6 | Tela | OpenTelemetry Collector: snippet do método, com endpoint e marcador da chave | ok | otlphttp/nochaos: true; endpoint: true; chave: true; botão ativo: true |
| 7 | Tela | clicar em "Kubernetes operator" | ok |  |
| 8 | Tela | Kubernetes operator: snippet do método, com endpoint e marcador da chave | ok | kind: Instrumentation: true; endpoint: true; chave: true; botão ativo: true |
| 9 | Tela | clicar em "Linux hosts" | ok |  |
| 10 | Tela | Linux hosts: snippet do método, com endpoint e marcador da chave | ok | hostmetrics:: true; endpoint: true; chave: true; botão ativo: true |
| 11 | Tela | clicar em "Kubernetes cluster" | ok |  |
| 12 | Tela | Kubernetes cluster: snippet do método, com endpoint e marcador da chave | ok | kubeletstats: true; endpoint: true; chave: true; botão ativo: true |
| 13 | Tela | clicar em "Send test data" | ok |  |
| 14 | Tela | Send test data: snippet do método, com endpoint e marcador da chave | ok | telemetrygen: true; endpoint: true; chave: true; botão ativo: true |
| 15 | Tela | clicar em "Business events" | ok |  |
| 16 | Tela | Business events: snippet do método, com endpoint e marcador da chave | ok | /v1/events: true; endpoint: true; chave: true; botão ativo: true |
| 17 | Tela | clicar em "Browser (RUM)" | ok |  |
| 18 | Tela | Browser (RUM): snippet do método, com endpoint e marcador da chave | ok | /sdk/nochaos.js: true; endpoint: true; chave: true; botão ativo: true |
| 19 | Tela | clicar em "OpenTelemetry SDK" | ok |  |
| 20 | Tela | clicar em "gRPC" | ok |  |
| 21 | Tela | gRPC: protocolo grpc no snippet | ok |  |
| 22 | Tela | clicar em "HTTP" | ok |  |
| 23 | Tela | HTTP: volta para http/protobuf | ok |  |
| 24 | Tela | "Your connection" com endpoint e link de chaves | ok |  |
| 25 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 26 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 27 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- URL depois de trocar de método: /setup?theme=kanagawa (o método não vai para a URL; só ?method= na entrada é lido)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Get started: o método escolhido não vai para a URL**. Setup.jsx lê ?method= ao abrir, mas setMethod não atualiza a URL: recarregar volta ao SDK e não dá para mandar o link do snippet do Collector a um colega.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Snippet do SDK com o endpoint da conta: [results/01-snippet-sdk.png](results/01-snippet-sdk.png)

  ![Snippet do SDK com o endpoint da conta](results/01-snippet-sdk.png)
- Cartão "Your connection": [results/02-conexao.png](results/02-conexao.png)

  ![Cartão "Your connection"](results/02-conexao.png)
- Saída completa: [results/result.json](results/result.json)
