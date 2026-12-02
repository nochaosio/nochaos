# Settings > Environments: criar um ambiente pela tela, usá-lo no seletor e excluí-lo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:03 UTC (run `s6af13805004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/environments/01-criar-pela-tela-e-excluir/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 19 s

## Objetivo

O admin cria "staging" sem sair da tela, encontra o ambiente no seletor das telas de dados, entende quando o plano chegou ao limite e exclui o ambiente vazio.

## Pré-condições

1. Conta `e2e-tests` (Pro, 3 ambientes) com `production` e `qa-scn`: 1 vaga livre
2. Rodar sozinho (disputa a vaga com os cenários de API keys)

## Passos

1. Abrir Settings > Environments
2. Digitar `qa-s-env-<RUN>` em "e.g. staging" e clicar "Create environment"
3. Conferir a linha nova, o contador "3 of 3" e o aviso de limite com o campo desabilitado
4. Abrir APM > Deployments e o seletor "Environment"
5. Voltar e excluir pela lixeira da linha (confirmar)

## Entrada (valores exatos)

- Ambiente `qa-s-env-<RUN>`

`<RUN>` nesta execução: `s6af13805004`.

## Resultado esperado

1. Linha nova com 0 chaves ativas
2. "3 of 3 on the Pro plan" e "Environment limit of your plan reached", campo desabilitado
3. Ambiente listado no seletor de ambiente
4. Depois de excluir: some da tabela e da API, contador "2 of 3"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /environments: utilizável em < 5 s | ok | 4.4 s |
| 3 | Tela | contador "2 of 3" antes | ok |  |
| 4 | Tela | digitar "qa-s-env-s6af13805004" em "e.g. staging" | ok |  |
| 5 | Tela | clicar em "Create environment" | ok |  |
| 6 | Tela | ambiente novo aparece na tabela | ok |  |
| 7 | API | API lista o ambiente com 0 chaves | ok | {"name":"qa-s-env-s6af13805004","active_keys":0,"created_at":"2026-11-09T03:03:41.412594Z"} |
| 8 | Tela | contador "3 of 3" | ok |  |
| 9 | Tela | tela mostra Environment limit of your plan reached | ok |  |
| 10 | Tela | campo de nome desabilitado no limite | ok |  |
| 11 | UX | abrir /deployments: utilizável em < 5 s | ok | 2.8 s |
| 12 | Tela | abrir o seletor "Environment" | ok |  |
| 13 | Tela | ambiente novo no seletor de ambiente | ok |  |
| 14 | Tela | escolher o ambiente no seletor | ok |  |
| 15 | Tela | URL leva env=<ambiente> | ok | /deployments?theme=kanagawa&env=qa-s-env-s6af13805004 |
| 16 | UX | abrir /environments: utilizável em < 5 s | ok | 1.7 s |
| 17 | Tela | excluir pela lixeira (confirmando) | ok |  |
| 18 | Tela | ambiente some da tabela | ok |  |
| 19 | API | API não lista mais o ambiente | ok |  |
| 20 | Tela | contador volta | ok |  |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Limite do plano: campo desabilitado e aviso com Upgrade: [results/01-limite.png](results/01-limite.png)

  ![Limite do plano: campo desabilitado e aviso com Upgrade](results/01-limite.png)
- Ambiente novo na lista: [results/02-lista.png](results/02-lista.png)

  ![Ambiente novo na lista](results/02-lista.png)
- Saída completa: [results/result.json](results/result.json)
