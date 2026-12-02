# APM > Errors: grupos de erro com a contagem exata

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:29 UTC (run `s6af14c3c001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/errors/01-grupos-com-contagem-exata/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 39 s

## Objetivo

Como o Error Tracking do Datadog/Sentry: ocorrências iguais se agrupam, ids e números variáveis não quebram o grupo, e a contagem bate com o que aconteceu.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `web -> api` `POST /api/pay`: 6 x `PaymentDeclined: card declined by issuer`, 3 x `InventoryError: sku <n> out of stock` com n = 101, 202, 303, e 11 sem erro
2. Abrir APM > Errors
3. Digitar o nome do api em "Filter by service, type or message"
4. Conferir as linhas e os KPIs

## Entrada (valores exatos)

- `qa-s-<RUN>-api`, `POST /api/pay`
- 6 x `PaymentDeclined` / `card declined by issuer`
- 3 x `InventoryError` / `sku 101 out of stock`, `sku 202 ...`, `sku 303 ...`
- 11 x sucesso

`<RUN>` nesta execução: `s6af14c3c001`.

## Resultado esperado

1. API: exatamente 2 grupos (PaymentDeclined 6, InventoryError 3)
2. Tela: 2 linhas, PaymentDeclined com 6 no topo (mais frequente primeiro), InventoryError com 3
3. KPIs filtrados: Error groups 2, Occurrences in range 9, Affected services 1

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: PaymentDeclined com 6 | ok | 6 |
| 4 | API | API: InventoryError com 3 (3 SKUs normalizados num grupo) | ok | 3 (sku <n> out of stock) |
| 5 | API | API: exatamente 2 grupos do api | ok | 2: PaymentDeclined/card declined by issuer; InventoryError/sku <n> out of stock |
| 6 | UX | abrir /errors: utilizável em < 5 s | ok | 2.8 s |
| 7 | Tela | digitar "qa-s-s6af14c3c001-api" em "Filter by service" | ok |  |
| 8 | Tela | tela mostra PaymentDeclined, InventoryError | ok |  |
| 9 | Tela | 2 linhas | ok | 2 |
| 10 | Tela | 1ª linha: PaymentDeclined com 6 (mais frequente primeiro) | ok | {"type":"PaymentDeclined","message":"card declined by issuer","service":"qa-s-s6af14c3c001-api","count":"6"} |
| 11 | Tela | 2ª linha: InventoryError com 3 | ok | {"type":"InventoryError","message":"sku <n> out of stock","service":"qa-s-s6af14c3c001-api","count":"3"} |
| 12 | Tela | KPIs: Error groups 2, Occurrences 9, Affected services 1 | ok | {"Error groups":"2","Occurrences in range":"9","Affected services":"1"} |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- mensagem normalizada do InventoryError: sku <n> out of stock

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Os 2 grupos do api: PaymentDeclined 6 e InventoryError 3: [results/01-grupos.png](results/01-grupos.png)

  ![Os 2 grupos do api: PaymentDeclined 6 e InventoryError 3](results/01-grupos.png)
- Saída completa: [results/result.json](results/result.json)
