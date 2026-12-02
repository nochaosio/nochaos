# Logs > Log explorer

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/logs/explorer/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 22 verificações ok, 0 falhas, 0 ressalvas de UX | 13 s

## Objetivo

Verificar que as linhas de log enviadas são encontradas no explorer com contagens exatas por severidade, filtro de atributo, correlação por trace_id e busca de texto, e que o explorer embutido abre com a consulta.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 50 linhas OTLP (30 INFO de login, 15 ERROR de pagamento sendo 5 com trace_id, 5 WARN de cache)
2. Enviar payload vazio e payload inválido
3. Consultar por LogsQL (proxy do Grafana): total, por severidade, `http.route`, `trace_id`, texto
4. Abrir `/logs?q=service.name:="<svc>"` e recortar o explorer

## Entrada (valores exatos)

- `service.name=qa-logs-<RUN>`, `service.version=1.4.2`, `host.name=qa-logs-host-1`
- 30 x `user 10NN logged in from 10.1.x.y` (INFO, http.route=/login)
- 15 x `payment 500NN failed: timeout after NNN ms` (ERROR, http.route=/checkout; 5 com o mesmo trace_id)
- 5 x `cache miss for key product:70N` (WARN)
- `{"resourceLogs":[]}` e `not json at all`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. 50 linhas
2. INFO 30, ERROR 15, WARN 5
3. `http.route:="/checkout"` = 15
4. `trace_id` = 5
5. "timeout after" = 15
6. Atributos de recurso preservados
7. payload vazio 200, inválido 400
8. Explorer embutido mostra as linhas

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | payload vazio aceito (200) | ok |  |
| 4 | API | payload inválido recusado (400) | ok | HTTP 400 |
| 5 | API | 50 linhas encontradas | ok | 50 de 50 |
| 6 | API | por severidade INFO 30 / ERROR 15 / WARN 5 | ok | {"WARN":5,"INFO":30,"ERROR":15} |
| 7 | API | filtro http.route=/checkout = 15 | ok |  |
| 8 | API | correlação trace_id = 5 | ok |  |
| 9 | API | texto "timeout after" = 15 | ok |  |
| 10 | API | atributos de recurso preservados | ok | 1.4.2 qa-logs-host-1 |
| 11 | Tela | Log explorer: renderiza sem erro de tela | ok | 2723 chars, em /logs |
| 12 | Tela | Log explorer: mostra os dados enviados | ok | timeout after |
| 13 | UX | Log explorer [dark]: sem erros no console | ok |  |
| 14 | UX | Log explorer [dark]: sem chamadas de API falhando | ok |  |
| 15 | UX | Log explorer [dark]: utilizável em < 5 s | ok | 1.3 s, dados em 2.8 s |
| 16 | UX | Log explorer [light]: sem erros no console | ok |  |
| 17 | UX | Log explorer [light]: sem chamadas de API falhando | ok |  |
| 18 | UX | Log explorer [light]: utilizável em < 5 s | ok | 0.8 s, dados em 1.5 s |
| 19 | UX | Log explorer [mobile]: sem erros no console | ok |  |
| 20 | UX | Log explorer [mobile]: sem chamadas de API falhando | ok |  |
| 21 | UX | Log explorer [mobile]: utilizável em < 5 s | ok | 0.8 s, dados em 1.5 s |
| 22 | UX | Log explorer [390px]: sem rolagem horizontal | ok | 0px |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/logs?q=service.name%3A%3D%22qa-logs-q6aed13a9%22&range=15m` | desktop, tema escuro | 1.3 s | 2.8 s | sim | 0 | 0 | - |
| `/logs?q=service.name%3A%3D%22qa-logs-q6aed13a9%22&range=15m` | desktop, tema claro | 0.8 s | 1.5 s | sim | 0 | 0 | - |
| `/logs?q=service.name%3A%3D%22qa-logs-q6aed13a9%22&range=15m` | celular 390 px | 0.8 s | 1.5 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Explorer (Grafana/VictoriaLogs) com as linhas do serviço: [results/01-logs-explorer.png](results/01-logs-explorer.png)

  ![Explorer (Grafana/VictoriaLogs) com as linhas do serviço](results/01-logs-explorer.png)
- Explorer (Grafana/VictoriaLogs) com as linhas do serviço (tema claro): [results/02-logs-explorer-light.png](results/02-logs-explorer-light.png)

  ![Explorer (Grafana/VictoriaLogs) com as linhas do serviço (tema claro)](results/02-logs-explorer-light.png)
- Explorer (Grafana/VictoriaLogs) com as linhas do serviço (celular 390 px): [results/03-logs-explorer-mobile.png](results/03-logs-explorer-mobile.png)

  ![Explorer (Grafana/VictoriaLogs) com as linhas do serviço (celular 390 px)](results/03-logs-explorer-mobile.png)
- Saída completa: [results/result.json](results/result.json)
