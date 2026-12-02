# Settings > API keys

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/settings/api-keys/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 21 s

## Objetivo

Verificar o ciclo de chave de ingestão pela tela: criação no ambiente escolhido, exibição única do segredo, mascaramento na lista, limite de 3 por ambiente, revogação e recusa na ingestão.

## Pré-condições

1. Conta `e2e-tests`
2. Ambiente `qa-feat` (criado pelo run, com a chave compartilhada do run)

## Passos

1. Em `/api-keys`, escolher `qa-feat` e clicar "Create API key"
2. Ler o segredo no banner "copy it now"; clicar Done; recarregar e conferir que não aparece mais
3. Enviar 1 log com a chave nova: 200
4. Criar chaves até o limite; conferir 409 e o aviso da tela
5. Revogar pela tela (confirmação) e enviar de novo: 401/403
6. Chave sem ambiente: 400

## Entrada (valores exatos)

- Ambiente `qa-feat`
- Log `qa-keys-<RUN> before revoke` e `after revoke`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. segredo `oop_...` só no banner
2. lista mostra `oop_xxxx••••` e nunca o segredo
3. limite 3 por ambiente com aviso
4. revogada: ingestão 401/403 em até 60 s
5. tela sem erros, celular sem rolagem

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | Tela | clicar "Create API key" | ok |  |
| 3 | Tela | segredo mostrado uma vez no banner | ok | oop_niOl41… |
| 4 | API | API lista a chave sem o segredo | ok | oop_niOl41 |
| 5 | Tela | após recarregar, o segredo não aparece mais | ok |  |
| 6 | API | ingestão com a chave nova: 200 | ok |  |
| 7 | API | limite de 3 chaves por ambiente (409) | ok | 1 extras, depois HTTP 409 limit of 3 active API keys per environment reached; revoke one before creating another |
| 8 | UX | tela avisa o limite de 3 chaves | ok |  |
| 9 | Tela | revogar pela tela | ok | 2026-11-05T23:43:22.335119Z |
| 10 | API | chave revogada recusada na ingestão | ok |  |
| 11 | API | chave sem ambiente: 400 | ok |  |
| 12 | Tela | API keys: renderiza sem erro de tela | ok | 3243 chars, em /api-keys |
| 13 | Tela | API keys: mostra os dados enviados | ok | qa-feat |
| 14 | UX | API keys [dark]: sem erros no console | ok |  |
| 15 | UX | API keys [dark]: sem chamadas de API falhando | ok |  |
| 16 | UX | API keys [dark]: utilizável em < 5 s | ok | 0.9 s, dados em 0.9 s |
| 17 | UX | API keys [light]: sem erros no console | ok |  |
| 18 | UX | API keys [light]: sem chamadas de API falhando | ok |  |
| 19 | UX | API keys [light]: utilizável em < 5 s | ok | 0.6 s, dados em 0.6 s |
| 20 | UX | API keys [mobile]: sem erros no console | ok |  |
| 21 | UX | API keys [mobile]: sem chamadas de API falhando | ok |  |
| 22 | UX | API keys [mobile]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 23 | UX | API keys [390px]: sem rolagem horizontal | ok | 0px |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/api-keys` | desktop, tema escuro | 0.9 s | 0.9 s | sim | 0 | 0 | - |
| `/api-keys` | desktop, tema claro | 0.6 s | 0.6 s | sim | 0 | 0 | - |
| `/api-keys` | celular 390 px | 0.5 s | 0.5 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Banner "copy it now, it will not be shown again" (segredo fora do recorte): [results/01-api-key-banner.png](results/01-api-key-banner.png)

  ![Banner "copy it now, it will not be shown again" (segredo fora do recorte)](results/01-api-key-banner.png)
- Lista de chaves mascaradas: [results/02-api-keys-lista.png](results/02-api-keys-lista.png)

  ![Lista de chaves mascaradas](results/02-api-keys-lista.png)
- Aviso de limite de chaves: [results/03-api-keys-limite.png](results/03-api-keys-limite.png)

  ![Aviso de limite de chaves](results/03-api-keys-limite.png)
- Formulário de nova chave: [results/04-api-keys-form.png](results/04-api-keys-form.png)

  ![Formulário de nova chave](results/04-api-keys-form.png)
- Formulário de nova chave (tema claro): [results/05-api-keys-form-light.png](results/05-api-keys-form-light.png)

  ![Formulário de nova chave (tema claro)](results/05-api-keys-form-light.png)
- Formulário de nova chave (celular 390 px): [results/06-api-keys-form-mobile.png](results/06-api-keys-form-mobile.png)

  ![Formulário de nova chave (celular 390 px)](results/06-api-keys-form-mobile.png)
- Saída completa: [results/result.json](results/result.json)
