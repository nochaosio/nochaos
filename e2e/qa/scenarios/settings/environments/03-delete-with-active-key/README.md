# Settings > Environments: excluir ambiente com chave ativa é recusado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af13824006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/environments/03-excluir-com-chave-ativa/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 9 s

## Objetivo

Excluir um ambiente que ainda recebe dados quebraria a ingestão: a tela deve bloquear, explicar ("revoke its API keys first") e levar às chaves; depois de revogar, excluir funciona.

## Pré-condições

1. Conta `e2e-tests` com 1 vaga de ambiente
2. Rodar sozinho (cria ambiente e chave próprios)

## Passos

1. API: criar `qa-s-env-<RUN>` e 1 chave nele
2. Abrir Environments: conferir "1" chave ativa e a lixeira desabilitada com dica
3. API: `DELETE /api/environments/<env>` deve dar 409
4. Clicar no "1" da coluna de chaves: vai para API keys filtrado
5. Revogar a chave, voltar e excluir pela tela

## Entrada (valores exatos)

- Ambiente `qa-s-env-<RUN>` com 1 chave

`<RUN>` nesta execução: `s6af13824006`.

## Resultado esperado

1. Lixeira desabilitada, title "Revoke its API keys first"
2. API 409 com motivo
3. Link leva a `/api-keys?environment=<env>`
4. Sem chave: exclusão pela tela funciona

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ambiente criado (201) | ok | HTTP 201 |
| 3 | API | chave criada no ambiente | ok |  |
| 4 | UX | abrir /environments: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | tela mostra qa-s-env-s6af13824006 | ok |  |
| 6 | Tela | lixeira desabilitada com explicação | ok | {"disabled":true,"title":"Revoke its API keys first"} |
| 7 | API | API recusa excluir (409) com motivo | ok | HTTP 409 environment still has active API keys; revoke them first |
| 8 | Tela | link da contagem leva às chaves do ambiente | ok | /api-keys?environment=qa-s-env-s6af13824006 |
| 9 | UX | abrir /environments: utilizável em < 5 s | ok | 1.6 s |
| 10 | Tela | sem chave: excluir pela tela | ok |  |
| 11 | Tela | tela não mostra mais qa-s-env-s6af13824006 | ok |  |
| 12 | API | API não lista mais o ambiente | ok |  |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Ambiente com 1 chave: lixeira desabilitada: [results/01-bloqueado.png](results/01-bloqueado.png)

  ![Ambiente com 1 chave: lixeira desabilitada](results/01-bloqueado.png)
- Saída completa: [results/result.json](results/result.json)
