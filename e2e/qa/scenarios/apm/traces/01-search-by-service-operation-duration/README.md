# APM > Traces: buscar por serviço, operação e duração mínima

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:27 UTC (run `s6af14bb1001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/traces/01-buscar-por-servico-operacao-duracao/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 15 s

## Objetivo

Como no Trace Explorer do Datadog/Jaeger: filtrar por serviço, depois por operação e por duração mínima, com a contagem exata e a URL compartilhável.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `web -> api`: 20 x `GET /api/cart` (20 ms) e 8 x `POST /api/checkout` (5 de 40 ms, 3 de 400 ms)
2. Abrir APM > Traces
3. Escolher o api em "Service"
4. Escolher `POST /api/checkout` em "Operation"
5. Digitar `200ms` em "Min duration"

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`
- 20 x `GET /api/cart`, 20 ms
- 8 x `POST /api/checkout`: 5 de 40 ms e 3 de 400 ms
- cada trace: CLIENT (web), SERVER (api), `SELECT orders`

`<RUN>` nesta execução: `s6af14bb1001`.

## Resultado esperado

1. Serviço api: "28 traces"
2. Operação POST /api/checkout: "8 traces", URL com `operation=`
3. Min duration 200ms: "3 traces", URL com `minDuration=200ms`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: busca lista 28 traces do api | ok | 28 de 28 |
| 4 | UX | abrir /traces: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | escolher qa-s-s6af14bb1001-api em "Service" | ok |  |
| 6 | Tela | serviço api: "28 traces" | ok |  |
| 7 | Tela | URL contém /service=qa-s-s6af14bb1001-api/ | ok | /traces?range=15m&theme=kanagawa&service=qa-s-s6af14bb1001-api |
| 8 | Tela | escolher "POST /api/checkout" em "Operation" | ok |  |
| 9 | Tela | operação POST /api/checkout: "8 traces" | ok |  |
| 10 | Tela | lista só tem POST /api/checkout (GET /api/cart some) | ok | 8 linhas, 0 com GET /api/cart |
| 11 | Tela | URL contém /operation=POST[+ ]\/api\/checkout/ | ok | /traces?range=15m&theme=kanagawa&service=qa-s-s6af14bb1001-api&operation=POST+/api/checkout |
| 12 | Tela | digitar "200ms" em "e.g. 300ms" | ok |  |
| 13 | Tela | Min duration 200ms: "3 traces" | ok |  |
| 14 | Tela | URL contém /minDuration=200ms/ | ok | /traces?range=15m&theme=kanagawa&service=qa-s-s6af14bb1001-api&operation=POST+/api/checkout&minDuration=200ms |
| 15 | Tela | digitar "2x" em "e.g. 300ms" | ok |  |
| 16 | Tela | duração inválida não troca o resultado (continua 3) | ok |  |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- título do resultado: 3 traces no errors
- duração inválida "2x": borda do campo: rgb(201, 83, 86)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- POST /api/checkout com duração >= 200 ms: 3 traces: [results/01-busca-filtrada.png](results/01-busca-filtrada.png)

  ![POST /api/checkout com duração >= 200 ms: 3 traces](results/01-busca-filtrada.png)
- Saída completa: [results/result.json](results/result.json)
