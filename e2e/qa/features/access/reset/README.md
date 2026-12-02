# Acesso > Esqueci a senha e redefinição

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:39 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/access/reset/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 18 verificações ok, 0 falhas, 1 ressalvas de UX | 14 s

## Objetivo

Verificar o pedido de redefinição (não revela se o e-mail existe), o formulário (estado de carregando, mensagem, botão, voltar) e a tela `/reset` com token inválido.

## Pré-condições

1. Sem sessão

## Passos

1. API: `POST /api/auth/forgot` com e-mail inexistente e com o da conta
2. Tela: `/login` -> "Forgot password?" -> digitar e-mail -> "Send reset link"
3. Observar estado de carregando, mensagem, botão depois do sucesso e link de voltar
4. `/reset?token=invalido` com senha de 10+ caracteres; senha curta

## Entrada (valores exatos)

- `nobody-<RUN>@example.com`; `e2e-tests@nochaos.io`; token `qa-invalido`; senha `NovaSenha-123`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. mesma resposta 2xx para os dois e-mails
2. mensagem "If that email has an account..."
3. token inválido: erro legível
4. senha curta barrada pelo formulário

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | mesma resposta para e-mail inexistente e existente | ok | 204 / 204 |
| 2 | Tela | mensagem de envio | ok | Reset password We will email you a reset link EMAIL If that email has an account, a reset link is on its way. Send reset link See plans, pri |
| 3 | UX | estado de carregando visível ao enviar | ok |  |
| 4 | UX | botão desabilitado depois do sucesso | ressalva | continua ativo (reenvio fácil) |
| 5 | UX | link para voltar ao login | ok |  |
| 6 | Tela | token inválido: erro legível | ok | invalid or expired link |
| 7 | Tela | senha curta barrada (minLength 10) | ok | valor com 5 caracteres, válido: false |
| 8 | Tela | Reset: renderiza sem erro de tela | ok | 858 chars, em /reset |
| 9 | Tela | Reset: mostra os dados enviados | ok | /Choose a new password/i |
| 10 | UX | Reset [dark]: sem erros no console | ok |  |
| 11 | UX | Reset [dark]: sem chamadas de API falhando | ok |  |
| 12 | UX | Reset [dark]: utilizável em < 5 s | ok | 0.1 s, dados em 0.1 s |
| 13 | UX | Reset [light]: sem erros no console | ok |  |
| 14 | UX | Reset [light]: sem chamadas de API falhando | ok |  |
| 15 | UX | Reset [light]: utilizável em < 5 s | ok | 0.1 s, dados em 0.1 s |
| 16 | UX | Reset [mobile]: sem erros no console | ok |  |
| 17 | UX | Reset [mobile]: sem chamadas de API falhando | ok |  |
| 18 | UX | Reset [mobile]: utilizável em < 5 s | ok | 0.1 s, dados em 0.1 s |
| 19 | UX | Reset [390px]: sem rolagem horizontal | ok | 0px |

Observações da execução:

- não executado: clicar no link do e-mail: o e-mail não sai do cluster (B7)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/reset?token=qa-invalido` | desktop, tema escuro | 0.1 s | 0.1 s | não | 0 | 0 | - |
| `/reset?token=qa-invalido` | desktop, tema claro | 0.1 s | 0.1 s | não | 0 | 0 | - |
| `/reset?token=qa-invalido` | celular 390 px | 0.1 s | 0.1 s | não | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[baixa] Esqueci a senha: botão ativo depois do sucesso e/ou sem link de voltar** (já conhecido: producao-prontidao (tela de reset)). botão ativo: true; link de voltar: true; spinner visto: true
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Pedido de redefinição enviado: [results/01-forgot-enviado.png](results/01-forgot-enviado.png)

  ![Pedido de redefinição enviado](results/01-forgot-enviado.png)
- Redefinição com token inválido: [results/02-reset-token-invalido.png](results/02-reset-token-invalido.png)

  ![Redefinição com token inválido](results/02-reset-token-invalido.png)
- Saída completa: [results/result.json](results/result.json)
