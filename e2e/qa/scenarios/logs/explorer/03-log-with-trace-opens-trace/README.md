# Logs > Log explorer: log com trace_id abre o trace

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:45 UTC (run `s6af133df003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/explorer/03-log-com-trace-abre-o-trace/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 33 s

## Objetivo

Da linha de log com erro a pessoa chega ao trace da requisição com um toque (correlação logs -> traces, básica em Datadog/New Relic).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px

## Passos

1. Enviar 3 requisições `front -> pagamentos` (traces)
2. Enviar 1 linha ERROR com o trace_id da 1a requisição e 2 linhas INFO sem trace
3. Abrir o explorer filtrado por `pagamentos`
4. Tocar na linha do erro
5. Conferir os campos (trace_id) e tocar em "View trace"

## Entrada (valores exatos)

- ERROR `cartao recusado pedido 4242` com `trace_id` = trace da 1a requisição
- 2 x INFO `pedido criado N` sem trace

`<RUN>` nesta execução: `s6af133df003`.

## Resultado esperado

1. Linha expandida mostra `trace_id` igual ao enviado
2. Botão "View trace" só na linha com trace
3. URL `/traces/<trace_id>` e a tela do trace mostra o serviço pagamentos

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão de logs aceita (HTTP 200) | ok | HTTP 200 |
| 4 | API | API: linha de erro guarda o trace_id | ok | ba3acb6cfe04a4f7ec52c52372168285 (esperado ba3acb6cfe04a4f7ec52c52372168285) |
| 5 | API | API: trace disponível | ok | HTTP 200 |
| 6 | UX | abrir /logs: utilizável em < 5 s | ok | 3.0 s |
| 7 | Tela | tela mostra cartao recusado, pedido criado | ok |  |
| 8 | Tela | nenhum "View trace" antes de abrir a linha | ok | 0 |
| 9 | Tela | tocar numa linha INFO sem trace expande | ok |  |
| 10 | Tela | linha sem trace não oferece "View trace" | ok | 0 |
| 11 | Tela | tocar na linha do erro expande os campos | ok |  |
| 12 | Tela | campos mostram o trace_id enviado | ok |  |
| 13 | Tela | clicar em "View trace" | ok |  |
| 14 | Tela | URL contém /\/traces\/ba3acb6cfe04a4f7ec52c52372168285/ | ok | /traces/ba3acb6cfe04a4f7ec52c52372168285?range=15m |
| 15 | Tela | tela do trace mostra o serviço pagamentos | ok |  |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Linha do erro expandida, com trace_id e "View trace": [results/01-linha-com-trace.png](results/01-linha-com-trace.png)

  ![Linha do erro expandida, com trace_id e "View trace"](results/01-linha-com-trace.png)
- Trace aberto a partir do log: [results/02-trace.png](results/02-trace.png)

  ![Trace aberto a partir do log](results/02-trace.png)
- Saída completa: [results/result.json](results/result.json)
