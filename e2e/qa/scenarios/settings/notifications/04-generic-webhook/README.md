# Settings > Notifications: webhook genérico valida endereços

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af1387d003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/notifications/04-webhook-generico/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 35 verificações ok, 0 falhas, 1 ressalvas de UX | 27 s

## Objetivo

O canal genérico serve para PagerDuty, Opsgenie, n8n ou um serviço próprio; não pode virar porta para a rede interna: IP privado, metadata da nuvem, http e localhost são recusados com mensagem clara, e uma URL pública com token na query é aceita e testada.

## Pré-condições

1. Conta `e2e-tests` com sessão de admin
2. PR #84 implantado (opção "Webhook" no formulário)

## Passos

1. Abrir Settings > Notifications e escolher Service "Webhook (any HTTPS endpoint)"
2. URL `https://10.0.0.1/x`; enviar
3. URL `https://169.254.169.254/latest/meta-data`; enviar
4. URL `http://example.com/hook`; enviar
5. URL `https://localhost/hook`; enviar
6. URL `https://httpbin.org/status/204?token=qa-s-segredo`; enviar

## Entrada (valores exatos)

- Privado: `https://10.0.0.1/x`
- Metadata: `https://169.254.169.254/latest/meta-data`
- Sem https: `http://example.com/hook`
- Localhost: `https://localhost/hook`
- Público: `https://httpbin.org/status/204?token=qa-s-segredo` (responde 204)

`<RUN>` nesta execução: `s6af1387d003`.

## Resultado esperado

1. 10.0.0.1 e 169.254.169.254: "must not point to a private, loopback or link-local address"
2. http: "must be an https URL"
3. localhost: "must name a public host"
4. Público: salvo, aviso "A test message was sent", linha com a tag Webhook e status Active
5. API sem nenhum dos recusados

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /notifications: utilizável em < 5 s | ok | 2.5 s |
| 3 | Tela | opção "Webhook (any HTTPS endpoint)" no formulário | ok | Slack, Discord, Webhook (any HTTPS endpoint) |
| 4 | Tela | escolher "Webhook" em "Service" | ok |  |
| 5 | Tela | digitar o nome "qa-s-s6af1387d003-wh-privado" | ok |  |
| 6 | Tela | digitar a URL https://10.0.0.1/x | ok |  |
| 7 | Tela | clicar em "Add channel and send a test" | ok |  |
| 8 | Tela | IP privado 10.0.0.1 recusado com mensagem clara | ok | the webhook URL must not point to a private, loopback or link-local address |
| 9 | Tela | escolher "Webhook" em "Service" | ok |  |
| 10 | Tela | digitar o nome "qa-s-s6af1387d003-wh-metadata" | ok |  |
| 11 | Tela | digitar a URL https://169.254.169.254/latest/meta-data | ok |  |
| 12 | Tela | clicar em "Add channel and send a test" | ok |  |
| 13 | Tela | metadata 169.254.169.254 recusado com mensagem clara | ok | the webhook URL must not point to a private, loopback or link-local address |
| 14 | Tela | escolher "Webhook" em "Service" | ok |  |
| 15 | Tela | digitar o nome "qa-s-s6af1387d003-wh-http" | ok |  |
| 16 | Tela | digitar a URL http://example.com/hook | ok |  |
| 17 | Tela | clicar em "Add channel and send a test" | ok |  |
| 18 | Tela | http recusado com mensagem clara | ok | the webhook URL must be an https URL, without credentials or fragment |
| 19 | Tela | escolher "Webhook" em "Service" | ok |  |
| 20 | Tela | digitar o nome "qa-s-s6af1387d003-wh-local" | ok |  |
| 21 | Tela | digitar a URL https://localhost/hook | ok |  |
| 22 | Tela | clicar em "Add channel and send a test" | ok |  |
| 23 | Tela | localhost recusado com mensagem clara | ok | the webhook URL must name a public host |
| 24 | Tela | placeholder da URL de webhook genérico | ok | https://example.com/hooks/alerts?token=… |
| 25 | Tela | escolher "Webhook" em "Service" | ok |  |
| 26 | Tela | digitar o nome "qa-s-s6af1387d003-wh-publico" | ok |  |
| 27 | Tela | digitar a URL https://httpbin.org/status/204?token=qa-s-segredo | ok |  |
| 28 | Tela | clicar em "Add channel and send a test" | ok |  |
| 29 | Tela | tela mostra qa-s-s6af1387d003-wh-publico | ok |  |
| 30 | Tela | público: salvo e teste enviado | ok | Channel "qa-s-s6af1387d003-wh-publico" saved. A test message was sent to it. Dismiss |
| 31 | Tela | linha com a tag Webhook | ok | qa-s-s6af1387d003-wh-publico Webhook (any HTTPS endpoint) httpbin.org/…redo Every alert (info and above) All environments Active Last message just now Send test Pause |
| 32 | API | API: nenhum dos recusados foi criado | ok | qa-s-s6af1387d003-wh-publico |
| 33 | API | API: webhook público salvo com kind webhook | ok |  |
| 34 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 35 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 36 | UX | durante o cenário: sem erros no console nem 4xx | ressalva | console: Failed to load resource: the server responded with a status of 400 () \| console: Failed to load resource: the server responded with a status of 400 () \| console: Failed to load resource: the server responded w |

Observações da execução:

- dica da URL mostrada: httpbin.org/…redo

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Notifications: dica da URL do webhook genérico mostra o fim do token secreto da query**. notify.Hint mostra host + 4 últimos caracteres da URL; com o token na query (forma recomendada na ajuda) os 4 últimos são do segredo: "httpbin.org/…redo". Sugestão: para webhook, mostrar host + caminho sem a query.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Webhook para IP privado recusado: [results/01-privado.png](results/01-privado.png)

  ![Webhook para IP privado recusado](results/01-privado.png)
- Webhook público salvo: [results/02-publico.png](results/02-publico.png)

  ![Webhook público salvo](results/02-publico.png)
- Saída completa: [results/result.json](results/result.json)
