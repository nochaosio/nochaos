# Settings > Get started: "Send test data" gera dados que aparecem no APM

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:02 UTC (run `s6af137cc003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/get-started/03-dados-de-teste-chegam/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 57 s

## Objetivo

O caminho mais curto do onboarding: copiar o comando de teste, colar a chave e ver um serviço chegar, como o "send sample data" dos concorrentes.

## Pré-condições

1. Conta `e2e-tests`; chave compartilhada no ambiente `qa-scn`
2. Docker na máquina de teste

## Passos

1. Abrir Get started e clicar em "Send test data"
2. Copiar o comando da tela
3. Trocar `<YOUR_API_KEY>` pela chave, `checkout` por `qa-s-<RUN>-checkout`, `--duration 2m` por `20s` e a imagem `:latest` pela versão fixada do repositório
4. Rodar o comando
5. Esperar o serviço no RED e voltar à tela: "Receiving data from N service(s)" e "Open services"

## Entrada (valores exatos)

- Serviço `qa-s-<RUN>-checkout`, 20 traces/s por 20 s, 2 spans filhos

`<RUN>` nesta execução: `s6af137cc003`.

## Resultado esperado

1. telemetrygen sai com código 0
2. Serviço aparece em `/api/red/services`
3. Tela mostra "Receiving data from" e o botão "Open services" leva a /services

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /setup: utilizável em < 5 s | ok | 3.8 s |
| 3 | Tela | clicar em "Send test data" | ok |  |
| 4 | Tela | snippet do telemetrygen com --otlp-http e marcador da chave | ok |   ghcr.io/open-telemetry/opentelemetry-collector-contrib/telemetrygen:latest traces \ |
| 5 | API | telemetrygen terminou com código 0 | ok | 2026-11-09T03:03:02.597Z	INFO	traces/traces.go:75	stop the batch span processor \| 2026-11-09T03:03:03.134Z	INFO	traces/traces.go:65	stopping the exporter |
| 6 | API | serviço do teste aparece no RED | ok | 120 chamadas em 15 min |
| 7 | UX | abrir /setup: utilizável em < 5 s | ok | 1.6 s |
| 8 | Tela | clicar em "Send test data" | ok |  |
| 9 | Tela | passo 2 mostra "Receiving data from N service(s)" | ok |  |
| 10 | Tela | clicar em "Open services" | ok |  |
| 11 | Tela | URL contém /\/services/ | ok | /services |
| 12 | Tela | digitar "qa-s-s6af137cc003-checkout" em "Filter services" | ok |  |
| 13 | Tela | o serviço do teste está na lista de Services | ok |  |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Verificação de dados chegando: [results/01-verificacao.png](results/01-verificacao.png)

  ![Verificação de dados chegando](results/01-verificacao.png)
- Saída completa: [results/result.json](results/result.json)
