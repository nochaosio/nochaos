# Heartbeats: criar um heartbeat pela tela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:56 UTC (run `s6af13657005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/heartbeats/01-criar-pela-tela/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 17 verificações ok, 0 falhas, 0 ressalvas de UX | 13 s

## Objetivo

Quem quer vigiar um cron cria o heartbeat em poucos cliques (como no Healthchecks.io / Cronitor / Datadog "check run"), recebe na hora a URL de ping com o próprio token e entende que o alarme só arma no primeiro ping.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir Heartbeats e clicar em "New heartbeat"
2. Digitar o nome, escolher "1 hour" em "Expected at least every", Grace "5 min", Severity Critical
3. Conferir o texto do botão de criar
4. Clicar no botão de criar
5. Conferir o cartão novo e a API

## Entrada (valores exatos)

- Nome `qa-s-<RUN>-backup Noturno`; intervalo 1 hour; grace 5 min; critical
- Slug esperado (derivado do nome): `qa-s-<RUN>-backup-noturno`

`<RUN>` nesta execução: `s6af13657005`.

## Resultado esperado

1. Formulário fecha e o cartão aparece com o nome, "expected every 1 hour, 5 min grace" e "never pinged"
2. Cartão com `curl -fsS -X POST https://.../api/heartbeats/hb_<token>/ping`
3. API: kind heartbeat, window 3600, for 300, critical, slug derivado

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /heartbeats: utilizável em < 5 s | ok | 3.0 s |
| 3 | Tela | clicar em "New heartbeat" | ok |  |
| 4 | Tela | formulário "New heartbeat" abre | ok |  |
| 5 | Tela | digitar o nome | ok |  |
| 6 | Tela | escolher "1 hour" em "Expected at least every" | ok |  |
| 7 | Tela | escolher "5 min" em "Grace" | ok |  |
| 8 | Tela | clicar em "Critical" | ok |  |
| 9 | Tela | formulário fecha depois de criar | ok |  |
| 10 | Tela | tela mostra qa-s-s6af13657005-backup Noturno | ok |  |
| 11 | Tela | cartão: intervalo, grace e "never pinged" | ok | qa-s-s6af13657005-backup Noturno Not evaluated critical expected every 1 hour, 5 min grace, never pinged (arms on the first ping) History Edit Delete # ping on every run (GET also works) curl -fsS -X  |
| 12 | Tela | cartão: curl POST com token hb_ | ok | # ping on every run (GET also works) curl -fsS -X POST https://nochaos.io/api/heartbeats/hb_d52a71…/ping |
| 13 | API | API: heartbeat criado com os valores da tela | ok | qa-s-s6af13657005-backup-noturno 3600s grace 300s critical |
| 14 | API | API: token do curl é o do heartbeat | ok |  |
| 15 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 16 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 17 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- texto do botão de criar: Create — the ping URL appears below

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Heartbeats: botão de criar com frase longa e travessão ("Create — the ping URL appears below")**. O botão diz "Create — the ping URL appears below": a instrução deveria ser um texto de ajuda; o rótulo do botão seria só "Create heartbeat". Heartbeats.jsx, botão submit do formulário.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Formulário de novo heartbeat preenchido: [results/01-formulario.png](results/01-formulario.png)

  ![Formulário de novo heartbeat preenchido](results/01-formulario.png)
- Cartão do heartbeat com o curl de ping: [results/02-cartao.png](results/02-cartao.png)

  ![Cartão do heartbeat com o curl de ping](results/02-cartao.png)
- Saída completa: [results/result.json](results/result.json)
