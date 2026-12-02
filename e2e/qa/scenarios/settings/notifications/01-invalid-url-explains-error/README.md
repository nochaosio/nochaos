# Settings > Notifications: URL inválida explica o erro

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af1386e001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/notifications/01-url-invalida-explica-o-erro/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 23 verificações ok, 0 falhas, 1 ressalvas de UX | 20 s

## Objetivo

Quem cola a URL errada (de outro site, sem https) ou repete um nome recebe na hora uma mensagem que diz o formato esperado, o formulário mantém o que foi digitado e nenhum canal é criado.

## Pré-condições

1. Conta `e2e-tests` com sessão de admin

## Passos

1. Abrir Settings > Notifications
2. Service Slack, nome `slack-errado`, URL `https://example.com/hooks/x`; enviar
3. Service Discord, nome `discord-http`, URL `http://discord.com/api/webhooks/1/abc`; enviar
4. Criar pela API um Slack `duplicado` e tentar criar outro com o mesmo nome pela tela

## Entrada (valores exatos)

- Slack com host errado: `https://example.com/hooks/x`
- Discord sem https: `http://discord.com/api/webhooks/1/abc`
- Nome repetido: `qa-s-<RUN>-duplicado` (URL Slack falsa bem formada)

`<RUN>` nesta execução: `s6af1386e001`.

## Resultado esperado

1. Slack: "a Slack webhook URL looks like https://hooks.slack.com/services/<team>/<bot>/<token>"
2. Discord http: "must be an https URL from the provider"
3. Duplicado: "a channel with this name already exists"
4. Os valores digitados continuam no formulário; a API não tem `slack-errado` nem `discord-http` e só um `duplicado`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /notifications: utilizável em < 5 s | ok | 2.8 s |
| 3 | Tela | tela mostra Channels, New channel | ok |  |
| 4 | Tela | escolher "Slack" em "Service" | ok |  |
| 5 | Tela | digitar o nome "qa-s-s6af1386e001-slack-errado" | ok |  |
| 6 | Tela | digitar a URL https://example.com/hooks/x | ok |  |
| 7 | Tela | clicar em "Add channel and send a test" | ok |  |
| 8 | Tela | Slack com host errado: mensagem com o formato esperado | ok | a Slack webhook URL looks like https://hooks.slack.com/services/<team>/<bot>/<token> |
| 9 | Tela | URL digitada continua no formulário | ok | https://example.com/hooks/x |
| 10 | Tela | escolher "Discord" em "Service" | ok |  |
| 11 | Tela | digitar o nome "qa-s-s6af1386e001-discord-http" | ok |  |
| 12 | Tela | digitar a URL http://discord.com/api/webhooks/1/abc | ok |  |
| 13 | Tela | clicar em "Add channel and send a test" | ok |  |
| 14 | Tela | Discord sem https: pede https do provedor | ok | the webhook URL must be an https URL from the provider, without query or credentials |
| 15 | API | criar o canal `duplicado` pela API | ok | HTTP 201  |
| 16 | Tela | escolher "Slack" em "Service" | ok |  |
| 17 | Tela | digitar o nome "qa-s-s6af1386e001-duplicado" | ok |  |
| 18 | Tela | digitar a URL https://hooks.slack.com/services/TQAS72AB35/BQASAB37A5/… | ok |  |
| 19 | Tela | clicar em "Add channel and send a test" | ok |  |
| 20 | Tela | nome repetido: "a channel with this name already exists" | ok | a channel with this name already exists |
| 21 | API | API: nenhum canal inválido criado e só um `duplicado` | ok | qa-s-s6af1386e001-duplicado |
| 22 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 23 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 24 | UX | durante o cenário: sem erros no console nem 4xx | ressalva | console: Failed to load resource: the server responded with a status of 400 () \| console: Failed to load resource: the server responded with a status of 400 () \| console: Failed to load resource: the server responded w |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Erro de URL do Slack: [results/01-erro-slack.png](results/01-erro-slack.png)

  ![Erro de URL do Slack](results/01-erro-slack.png)
- Saída completa: [results/result.json](results/result.json)
