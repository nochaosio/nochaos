# Settings > Environments: validação do nome do ambiente

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:03 UTC (run `s6af13818005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/environments/02-validacao-do-nome/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

Nomes viram `deployment.environment.name`: a tela deve guiar (minúsculas, dígitos, hífen), impedir o inválido antes de enviar e explicar um nome repetido sem quebrar.

## Pré-condições

1. Conta `e2e-tests` com pelo menos 1 vaga de ambiente

## Passos

1. Digitar `Staging Env` e ler o campo
2. Digitar `1abc` e conferir o botão
3. Digitar `production` (já existe) e clicar Create
4. Clicar na sugestão `staging` e conferir o campo (sem criar)
5. API: `POST /api/environments {"name":"Not Valid!"}`

## Entrada (valores exatos)

- `Staging Env`, `1abc`, `production`, `Not Valid!`

`<RUN>` nesta execução: `s6af13818005`.

## Resultado esperado

1. `Staging Env` vira `staging-env`
2. `1abc`: botão desabilitado
3. `production`: erro "already exists" na tela, nada criado
4. Sugestão preenche o campo
5. API 400

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /environments: utilizável em < 5 s | ok | 4.2 s |
| 3 | Tela | digitar "Staging Env" em "e.g. staging" | ok |  |
| 4 | Tela | `Staging Env` normalizado para `staging-env` | ok | staging-env |
| 5 | Tela | digitar "1abc" em "e.g. staging" | ok |  |
| 6 | Tela | `1abc` (começa com dígito): botão desabilitado | ok |  |
| 7 | Tela | digitar "production" em "e.g. staging" | ok |  |
| 8 | Tela | clicar em "Create environment" | ok |  |
| 9 | Tela | nome repetido: erro explicado na tela | ok |  |
| 10 | API | nenhum ambiente criado | ok |  |
| 11 | Tela | clicar em "staging" | ok |  |
| 12 | Tela | sugestão `staging` preenche o campo | ok | staging |
| 13 | API | API recusa `Not Valid!` (400) | ok | HTTP 400 environment name must be 2-32 chars: lowercase letters, digits and dashes, starting with a letter |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Nome repetido explicado: [results/01-repetido.png](results/01-repetido.png)

  ![Nome repetido explicado](results/01-repetido.png)
- Saída completa: [results/result.json](results/result.json)
