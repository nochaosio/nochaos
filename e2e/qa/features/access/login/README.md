# Acesso > Login e logout

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:39 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/access/login/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 19 verificações ok, 0 falhas, 1 ressalvas de UX | 22 s

## Objetivo

Verificar o login pelo formulário (erro para senha errada, mesma resposta para usuário inexistente), o logout pelo menu da conta e o que acontece quando a sessão deixa de valer com a aba aberta.

## Pré-condições

1. Conta `e2e-tests` (credenciais em .env.local)
2. Navegador sem sessão

## Passos

1. API: `/api/me` sem sessão 401; login com senha errada 401; usuário inexistente 401 com a mesma mensagem
2. Tela: abrir `/login`, digitar usuário inexistente e senha errada, "Sign in": erro visível (só 3 falhas por run: o limite é 10 por IP em 15 min)
3. Digitar a senha certa: entra na Overview
4. Invalidar a sessão por fora (logout da mesma sessão pela API) e clicar em "Services" no menu
5. Entrar de novo e sair pelo menu da conta ("Sign out")
6. Celular e tema claro do `/login`

## Entrada (valores exatos)

- usuário `e2e-tests`; senha errada `definitely-wrong`; usuário `nobody-<RUN>`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. 401 iguais para senha errada e usuário inexistente
2. erro legível no formulário
3. login leva a `/`
4. sessão inválida leva ao login (problema conhecido: fica no app com "not signed in")
5. Sign out leva a `/login`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sem sessão: /api/me 401 | ok |  |
| 2 | API | senha errada 401 | ok | invalid credentials |
| 3 | API | usuário inexistente: mesma resposta | ok | invalid credentials |
| 4 | Tela | Login: renderiza sem erro de tela | ok | 1046 chars, em /login |
| 5 | Tela | Login: mostra os dados enviados | ok | /Sign in/i |
| 6 | UX | Login [dark]: sem erros no console | ok |  |
| 7 | UX | Login [dark]: sem chamadas de API falhando | ok |  |
| 8 | UX | Login [dark]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 9 | UX | Login [light]: sem erros no console | ok |  |
| 10 | UX | Login [light]: sem chamadas de API falhando | ok |  |
| 11 | UX | Login [light]: utilizável em < 5 s | ok | 0.2 s, dados em 0.2 s |
| 12 | UX | Login [mobile]: sem erros no console | ok |  |
| 13 | UX | Login [mobile]: sem chamadas de API falhando | ok |  |
| 14 | UX | Login [mobile]: utilizável em < 5 s | ok | 3.0 s, dados em 3.0 s |
| 15 | UX | Login [390px]: sem rolagem horizontal | ok | 0px |
| 16 | Tela | credencial errada: erro no formulário | ok | invalid credentials |
| 17 | Tela | login leva à Overview | ok | / em 2.6 s |
| 18 | API | logout por fora da mesma sessão | ok |  |
| 19 | UX | sessão expirada leva ao login | ressalva | em /services; mostra "not signed in" 401 GET /api/red/services?range=1h \| 401 GET /api/environments |
| 20 | Tela | Sign out pelo menu leva a /login | ok |  |

Observações da execução:

- menu da conta: e2e-tests@t-vvpcl3wz e2e-tests@nochaos.io Pro plan, active Usage & billing Settings Sign out

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/login` | desktop, tema escuro | 0.5 s | 0.5 s | não | 0 | 0 | - |
| `/login` | desktop, tema claro | 0.2 s | 0.2 s | não | 0 | 0 | - |
| `/login` | celular 390 px | 3.0 s | 3.0 s | não | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[média] Sessão expirada não leva ao login: telas vazias com "not signed in"** (já conhecido: producao-prontidao (api.js:26)). Após invalidar a sessão e clicar em Services, ficou em /services com APIs 401.
- **[baixa] Id interno do tenant (t-xxxxxxxx) aparece no menu do usuário** (já conhecido: producao-prontidao "Id interno do tenant aparece no menu"). Confirmado.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Formulário de login: [results/01-login-form.png](results/01-login-form.png)

  ![Formulário de login](results/01-login-form.png)
- Formulário de login (tema claro): [results/02-login-form-light.png](results/02-login-form-light.png)

  ![Formulário de login (tema claro)](results/02-login-form-light.png)
- Formulário de login (celular 390 px): [results/03-login-form-mobile.png](results/03-login-form-mobile.png)

  ![Formulário de login (celular 390 px)](results/03-login-form-mobile.png)
- Erro de senha errada: [results/04-login-erro.png](results/04-login-erro.png)

  ![Erro de senha errada](results/04-login-erro.png)
- Tela após a sessão expirar: [results/05-sessao-expirada.png](results/05-sessao-expirada.png)

  ![Tela após a sessão expirar](results/05-sessao-expirada.png)
- Menu da conta: [results/06-menu-conta.png](results/06-menu-conta.png)

  ![Menu da conta](results/06-menu-conta.png)
- Saída completa: [results/result.json](results/result.json)
