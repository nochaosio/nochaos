# Settings > Notifications: canal Slack com teste falhando é explicado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:41 UTC (run `s6af140dc004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/notifications/02-slack-com-teste-falhando-explicado/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 19 verificações ok, 0 falhas, 1 ressalvas de UX | 15 s

## Objetivo

Quem cola um webhook do Slack revogado ou inexistente fica sabendo na hora: o canal é salvo, o teste automático falha, o aviso traz a resposta do Slack, a linha fica "Failing" com o erro, e a URL (credencial) nunca volta inteira para a tela.

## Pré-condições

1. Conta `e2e-tests` com sessão de admin
2. URL falsa mas no formato do Slack (o Slack responde 4xx; esperado)

## Passos

1. Abrir Settings > Notifications
2. Service Slack, nome, URL falsa, "Critical only", ambiente qa-scn
3. Clicar em "Add channel and send a test"
4. Ler o aviso e a linha do canal
5. Clicar em "Send test" na linha

## Entrada (valores exatos)

- Nome `qa-s-<RUN>-slack-falso`
- URL `https://hooks.slack.com/services/TQAS…/BQAS…/<24 hex>` (não existe no Slack)
- Alerts to send: Critical only; Environment: qa-scn

`<RUN>` nesta execução: `s6af140dc004`.

## Resultado esperado

1. Aviso: "saved, but the test message failed: slack answered 4xx: ..."
2. Linha: badge Failing, erro do Slack, "Critical only", "Environment qa-scn", dica `hooks.slack.com/…<4 últimos>`
3. URL completa não aparece em lugar nenhum da tela
4. "Send test": aviso "Test to ... failed"
5. API: canal com last_error preenchido, min_severity critical, environment qa-scn

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /notifications: utilizável em < 5 s | ok | 2.8 s |
| 3 | Tela | escolher "Slack" em "Service" | ok |  |
| 4 | Tela | digitar o nome "qa-s-s6af140dc004-slack-falso" | ok |  |
| 5 | Tela | digitar a URL https://hooks.slack.com/services/TQASB3AD1F/BQAS9617A3/… | ok |  |
| 6 | Tela | escolher "Critical only" em "Alerts to send" | ok |  |
| 7 | Tela | escolher "qa-scn" em "Environment" | ok |  |
| 8 | Tela | clicar em "Add channel and send a test" | ok |  |
| 9 | Tela | tela mostra qa-s-s6af140dc004-slack-falso | ok |  |
| 10 | Tela | aviso: salvo, mas o teste falhou com a resposta do Slack | ok | Channel "qa-s-s6af140dc004-slack-falso" saved, but the test message failed: slack answered 404: no_team Dismiss |
| 11 | Tela | linha: Failing com o erro do Slack | ok | qa-s-s6af140dc004-slack-falso Slack hooks.slack.com/…7ebd Critical only Environment qa-scn Failing slack answered 404: no_team, just now Send test Pause |
| 12 | Tela | linha: "Critical only" e "Environment qa-scn" | ok | qa-s-s6af140dc004-slack-falso Slack hooks.slack.com/…7ebd Critical only Environment qa-scn Failing slack answered 404: no_team, just now Send test Pause |
| 13 | Tela | linha: dica da URL com host e 4 últimos caracteres | ok | qa-s-s6af140dc004-slack-falso Slack hooks.slack.com/…7ebd Critical only Environment qa-scn Failing slack answered 404: no_team, just now Send test Pause |
| 14 | Tela | URL completa (credencial) não aparece na tela | ok |  |
| 15 | Tela | clicar em "Send test" na linha | ok |  |
| 16 | Tela | aviso: "Test to ... failed" com o motivo | ok | Test to "qa-s-s6af140dc004-slack-falso" failed: slack answered 404: no_team Dismiss |
| 17 | API | API: kind slack, critical, qa-scn, last_error preenchido | ok | slack critical qa-scn slack answered 404: no_team |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ressalva | console: Failed to load resource: the server responded with a status of 422 () \| console: Failed to load resource: the server responded with a status of 422 () \| 422 POST /api/notification-channels/fdf8ec73-0333-4c72-a |

Observações da execução:

- resposta do Slack: slack answered 404: no_team

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Canal Slack salvo com o teste falhando: [results/01-falhando.png](results/01-falhando.png)

  ![Canal Slack salvo com o teste falhando](results/01-falhando.png)
- Saída completa: [results/result.json](results/result.json)
