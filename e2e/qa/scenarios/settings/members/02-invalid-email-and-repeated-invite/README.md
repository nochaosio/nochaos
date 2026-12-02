# Settings > Members: e-mail inválido e convite repetido

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af13862013`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/members/02-email-invalido-e-convite-repetido/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

Erros comuns de quem convida (e-mail mal digitado, convidar duas vezes) devem ser pegos com mensagem clara, sem gastar assento nem quebrar a tela.

## Pré-condições

1. Conta `e2e-tests` (Pro, 8 assentos)

## Passos

1. Digitar `nao-e-email` e clicar "Send invitation"
2. Conferir que nenhum convite foi criado
3. Convidar `qa-s-<RUN>-rep@example.com`
4. Convidar o mesmo e-mail de novo
5. API: `POST /api/members/invitations` com `a@b` e com espaço no meio

## Entrada (valores exatos)

- `nao-e-email`; `qa-s-<RUN>-rep@example.com` duas vezes; API `x y@example.com`

`<RUN>` nesta execução: `s6af13862013`.

## Resultado esperado

1. E-mail inválido barrado pelo formulário, nada criado
2. Segundo convite: mensagem de convite pendente (409), 1 só convite na lista
3. API 400 para e-mail inválido

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /members: utilizável em < 5 s | ok | 2.4 s |
| 3 | Tela | digitar "nao-e-email" em "input[type=email]" | ok |  |
| 4 | Tela | clicar em "Send invitation" | ok |  |
| 5 | Tela | formulário barra o e-mail inválido | ok |  |
| 6 | API | nada criado com e-mail inválido | ok |  |
| 7 | Tela | digitar "qa-s-s6af13862013-rep@example.com" em "input[type=email]" | ok |  |
| 8 | Tela | clicar em "Send invitation" | ok |  |
| 9 | Tela | tela mostra Invitation sent to qa-s-s6af13862013-rep@example.com | ok |  |
| 10 | Tela | digitar "qa-s-s6af13862013-rep@example.com" em "input[type=email]" | ok |  |
| 11 | Tela | clicar em "Send invitation" | ok |  |
| 12 | Tela | segundo convite igual: erro explicado na tela | ok | there is already an open invitation for this e-mail |
| 13 | API | só 1 convite para o e-mail | ok | 1 |
| 14 | API | API recusa "a@b@c" (400) | ok | HTTP 400 invalid email |
| 15 | API | API recusa "x y@example.com" (400) | ok | HTTP 400 invalid email |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Convite repetido: [results/01-repetido.png](results/01-repetido.png)

  ![Convite repetido](results/01-repetido.png)
- Saída completa: [results/result.json](results/result.json)
