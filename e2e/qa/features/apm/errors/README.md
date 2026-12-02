# APM > Errors

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:39 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/apm/errors/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 32 verificações ok, 0 falhas, 0 ressalvas de UX | 42 s

## Objetivo

Verificar que exceções iguais viram um grupo com a contagem exata, que mensagens diferentes viram grupos diferentes e que o detalhe mostra o stack trace e traces de exemplo.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 20 requisições: 6 com `PaymentDeclined: card declined by issuer`, 3 com `InventoryError: sku 123 out of stock` (número normalizado), resto ok
2. Consultar `GET /api/errors?range=1h` até os dois grupos aparecerem
3. Consultar o detalhe do grupo PaymentDeclined
4. Abrir `/errors` (verificando os KPIs durante o carregamento) e `/errors/<fingerprint>`
5. Estado vazio em `/errors?env=qa-vazio`

## Entrada (valores exatos)

- `qa-err-<RUN>-web` -> `qa-err-<RUN>-api`, `POST /api/pay`
- 6 x `PaymentDeclined` / `card declined by issuer`
- 3 x `InventoryError` / `sku 12345 out of stock` (o número muda por chamada? não: igual)
- 11 x sucesso

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Grupo PaymentDeclined com 6 ocorrências no período
2. Grupo InventoryError com 3
3. Detalhe com stack trace contendo `app.js:42` e traces de exemplo
4. Tela lista os dois grupos; KPIs não mostram 0 enquanto carregam (problema conhecido)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | grupo PaymentDeclined: 6 ocorrências | ok | 6 de 6 (card declined by issuer) |
| 4 | API | grupo InventoryError: 3 ocorrências | ok | 3 de 3 (sku <n> out of stock) |
| 5 | API | exatamente 2 grupos para o api | ok | 2 |
| 6 | API | detalhe: stack trace com app.js:42 | ok | HTTP 200 |
| 7 | API | detalhe: traces de exemplo | ok | 5 |
| 8 | Tela | Errors: renderiza sem erro de tela | ok | 2112 chars, em /errors |
| 9 | Tela | Errors: mostra os dados enviados | ok | PaymentDeclined, InventoryError |
| 10 | UX | Errors [dark]: sem erros no console | ok |  |
| 11 | UX | Errors [dark]: sem chamadas de API falhando | ok |  |
| 12 | UX | Errors [dark]: utilizável em < 5 s | ok | 0.6 s, dados em 0.6 s |
| 13 | UX | Errors [light]: sem erros no console | ok |  |
| 14 | UX | Errors [light]: sem chamadas de API falhando | ok |  |
| 15 | UX | Errors [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 16 | UX | Errors [mobile]: sem erros no console | ok |  |
| 17 | UX | Errors [mobile]: sem chamadas de API falhando | ok |  |
| 18 | UX | Errors [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 19 | UX | Errors [390px]: sem rolagem horizontal | ok | 0px |
| 20 | Tela | Error detail: renderiza sem erro de tela | ok | 574 chars, em /errors/885e2c6212b8d371 |
| 21 | Tela | Error detail: mostra os dados enviados | ok | card declined by issuer, Stack trace |
| 22 | UX | Error detail [dark]: sem erros no console | ok |  |
| 23 | UX | Error detail [dark]: sem chamadas de API falhando | ok |  |
| 24 | UX | Error detail [dark]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 25 | UX | Error detail [light]: sem erros no console | ok |  |
| 26 | UX | Error detail [light]: sem chamadas de API falhando | ok |  |
| 27 | UX | Error detail [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 28 | UX | Error detail [mobile]: sem erros no console | ok |  |
| 29 | UX | Error detail [mobile]: sem chamadas de API falhando | ok |  |
| 30 | UX | Error detail [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 31 | UX | Error detail [390px]: sem rolagem horizontal | ok | 0px |
| 32 | UX | Errors sem dados: estado vazio explicado | ok | APM Errors Error spans grouped by service, exception type and message (ids and numbers are normalized). qa-vazio Past 1 hour ERROR GROUPS 0 OCCURRENCES IN RANGE |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)
- texto de Errors no primeiro quadro: APM Errors Error spans grouped by service, exception type and message (ids and numbers are normalized). All environments Past 1 hour ERROR GROUPS 0 OCCURRENCES 

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/errors?range=1h` | desktop, tema escuro | 0.6 s | 0.6 s | sim | 0 | 0 | - |
| `/errors?range=1h` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/errors?range=1h` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |
| `/errors/885e2c6212b8d371` | desktop, tema escuro | 0.5 s | 0.5 s | sim | 0 | 0 | - |
| `/errors/885e2c6212b8d371` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/errors/885e2c6212b8d371` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[baixa] Errors: KPIs mostram 0 enquanto carregam** (já conhecido: producao-prontidao "KPIs de Errors mostram 0"). Primeiro quadro: "APM Errors Error spans grouped by service, exception type and message (ids and numbers are normalized). All environments"
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- KPIs de Errors: [results/01-errors-kpis.png](results/01-errors-kpis.png)

  ![KPIs de Errors](results/01-errors-kpis.png)
- Grupo PaymentDeclined com 6 ocorrências: [results/02-errors-grupos.png](results/02-errors-grupos.png)

  ![Grupo PaymentDeclined com 6 ocorrências](results/02-errors-grupos.png)
- KPIs de Errors (tema claro): [results/03-errors-kpis-light.png](results/03-errors-kpis-light.png)

  ![KPIs de Errors (tema claro)](results/03-errors-kpis-light.png)
- KPIs de Errors (celular 390 px): [results/04-errors-kpis-mobile.png](results/04-errors-kpis-mobile.png)

  ![KPIs de Errors (celular 390 px)](results/04-errors-kpis-mobile.png)
- Stack trace do grupo: [results/05-error-stack.png](results/05-error-stack.png)

  ![Stack trace do grupo](results/05-error-stack.png)
- Ocorrências, serviço/operação, first/last seen: [results/06-error-kpis.png](results/06-error-kpis.png)

  ![Ocorrências, serviço/operação, first/last seen](results/06-error-kpis.png)
- Stack trace do grupo (tema claro): [results/07-error-stack-light.png](results/07-error-stack-light.png)

  ![Stack trace do grupo (tema claro)](results/07-error-stack-light.png)
- Stack trace do grupo (celular 390 px): [results/08-error-stack-mobile.png](results/08-error-stack-mobile.png)

  ![Stack trace do grupo (celular 390 px)](results/08-error-stack-mobile.png)
- Estado vazio de Errors: [results/09-errors-vazio.png](results/09-errors-vazio.png)

  ![Estado vazio de Errors](results/09-errors-vazio.png)
- Saída completa: [results/result.json](results/result.json)
