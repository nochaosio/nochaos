# Alerts: trocar o tipo da regra no editor mantém o formulário válido

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:53 UTC (run `s6af135c6006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/alerts/04-trocar-tipo-no-editor/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 34 verificações ok, 0 falhas, 0 ressalvas de UX | 14 s

## Objetivo

Trocar entre APM, Logs, Metrics e Heartbeat no editor troca os campos, reseta a condição para os padrões do tipo e o resumo diz exatamente o que falta (sem deixar salvar uma regra inválida).

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir `/alerts/new` e digitar o nome
2. APM sem serviço: resumo "Pick a service." e "Create alert" desabilitado
3. Clicar em "Logs": aparece "LogsQL filter"; resumo "Write a query."
4. Digitar um filtro; depois um filtro com pipe
5. Clicar em "Metrics": aparece "PromQL query"
6. Clicar em "Heartbeat": aparece "Slug" e "Expected at least every", some o limiar; digitar o slug
7. Voltar para "APM" e digitar `abc` no limiar

## Entrada (valores exatos)

- Nome `qa-s-<RUN>-troca-tipo`
- Logs: `"qa-s" AND "timeout"`, depois `"qa-s" | stats count()`
- Heartbeat: slug `qa-s-<RUN>-job`

`<RUN>` nesta execução: `s6af135c6006`.

## Resultado esperado

1. APM: "Pick a service.", Create desabilitado
2. Logs: "Write a query."; com filtro: "Alert when log lines matching ... > 100 over 5 min for 2 min"; com pipe: "pipes are not allowed"
3. Metrics: campo PromQL com a query mantida
4. Heartbeat: sem campo Threshold; "is silent for more than 1 hour"
5. APM de novo: "Threshold (%)" = 5; `abc` -> "The threshold must be a number."
6. Nenhuma regra criada

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /alerts/new: utilizável em < 5 s | ok | 2.8 s |
| 3 | Tela | tela mostra 1. What to watch | ok |  |
| 4 | Tela | digitar o nome | ok |  |
| 5 | Tela | APM sem serviço: "Pick a service." | ok | Summary qa-s-s6af135c6006-troca-tipo warning Pick a service. Test against current data Create alert Cancel |
| 6 | Tela | "Create alert" desabilitado | ok |  |
| 7 | Tela | "Test against current data" desabilitado | ok |  |
| 8 | Tela | clicar em "Logs" | ok |  |
| 9 | Tela | campo "LogsQL filter" aparece | ok |  |
| 10 | Tela | Logs vazio: "Write a query." | ok | Summary qa-s-s6af135c6006-troca-tipo warning Write a query. Test against current data Create alert Cancel |
| 11 | Tela | digitar o filtro LogsQL | ok |  |
| 12 | Tela | resumo de logs com os padrões do tipo (> 100 em 5 min por 2 min) | ok | Summary qa-s-s6af135c6006-troca-tipo warning Alert when log lines matching "qa-s" AND "timeout" > 100 over 5 min for 2 min. Test against current data Create alert Cancel |
| 13 | Tela | Create habilitado com filtro válido | ok |  |
| 14 | Tela | digitar um filtro com pipe | ok |  |
| 15 | Tela | pipe recusado no resumo | ok | Summary qa-s-s6af135c6006-troca-tipo warning Log alerts take a LogsQL filter: pipes are not allowed. Test against current data Create alert Cancel |
| 16 | Tela | Create desabilitado com pipe | ok |  |
| 17 | Tela | clicar em "Metrics" | ok |  |
| 18 | Tela | campo "PromQL query" aparece | ok |  |
| 19 | Tela | clicar em "Heartbeat" | ok |  |
| 20 | Tela | campos do heartbeat aparecem | ok |  |
| 21 | Tela | limiar some no heartbeat | ok |  |
| 22 | Tela | heartbeat sem slug: pede o slug | ok | Summary qa-s-s6af135c6006-troca-tipo warning Give the heartbeat a slug: 1 to 64 lowercase letters, digits, - or _. Test against current data Create alert Cancel |
| 23 | Tela | digitar o slug | ok |  |
| 24 | Tela | resumo do heartbeat: silêncio de mais de 1 hora | ok | Summary qa-s-s6af135c6006-troca-tipo warning Alert when qa-s-s6af135c6006-job is silent for more than 1 hour. Test against current data Create alert Cancel |
| 25 | Tela | clicar em "APM" | ok |  |
| 26 | Tela | APM de novo: "Threshold (%)" | ok |  |
| 27 | Tela | limiar volta ao padrão do APM (5 %) | ok | 5 |
| 28 | Tela | digitar "abc" no limiar | ok |  |
| 29 | Tela | limiar não numérico: "The threshold must be a number." | ok | Summary qa-s-s6af135c6006-troca-tipo warning The threshold must be a number. Test against current data Create alert Cancel |
| 30 | Tela | Create desabilitado | ok |  |
| 31 | API | nenhuma regra criada | ok |  |
| 32 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 33 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 34 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- query mantida ao trocar Logs -> Metrics: "qa-s" | stats count()

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Editor no tipo Heartbeat: [results/01-heartbeat.png](results/01-heartbeat.png)

  ![Editor no tipo Heartbeat](results/01-heartbeat.png)
- Saída completa: [results/result.json](results/result.json)
