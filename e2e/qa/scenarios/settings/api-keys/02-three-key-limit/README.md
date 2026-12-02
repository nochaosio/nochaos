# Settings > API keys: limite de 3 chaves por ambiente

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af1383a008`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/api-keys/02-limite-de-3-chaves/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 9 s

## Objetivo

Com 3 chaves ativas no ambiente o admin não consegue criar a 4ª e a tela diz o que fazer; ao revogar uma, o botão volta.

## Pré-condições

1. Conta `e2e-tests` com 1 vaga de ambiente
2. Rodar sozinho

## Passos

1. API: criar `qa-s-env-<RUN>` e 3 chaves nele
2. Abrir API keys e escolher o ambiente em "Environment (scope)"
3. Ler a opção `(3/3 keys)`, o estado do botão e a mensagem
4. API: 4ª chave dá 409
5. Revogar 1 pela tela e conferir o botão habilitado e `(2/3 keys)`

## Entrada (valores exatos)

- Ambiente `qa-s-env-<RUN>`, 3 chaves

`<RUN>` nesta execução: `s6af1383a008`.

## Resultado esperado

1. Opção `qa-s-env-<RUN> (3/3 keys)`
2. Botão desabilitado e "This environment already has 3 active keys. Revoke one first."
3. 4ª chave: HTTP 409
4. Depois de revogar: botão habilitado, `(2/3 keys)`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 3 chaves criadas | ok |  |
| 3 | API | 4ª chave recusada (409) | ok | HTTP 409 limit of 3 active API keys per environment reached; revoke one before creating another |
| 4 | UX | abrir /api-keys: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | escolher "qa-s-env-s6af1383a008" | ok |  |
| 6 | Tela | opção mostra (3/3 keys) | ok | qa-s-env-s6af1383a008 (3/3 keys) |
| 7 | Tela | botão "Create API key" desabilitado | ok |  |
| 8 | Tela | tela mostra This environment already has 3 active keys. Revoke one first. | ok |  |
| 9 | Tela | revogar 1 chave pela tela | ok |  |
| 10 | Tela | reescolher o ambiente | ok |  |
| 11 | Tela | opção passa a (2/3 keys) | ok | qa-s-env-s6af1383a008 (2/3 keys) |
| 12 | Tela | botão volta a ficar habilitado | ok |  |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Limite de 3 chaves: botão desabilitado e explicação: [results/01-limite.png](results/01-limite.png)

  ![Limite de 3 chaves: botão desabilitado e explicação](results/01-limite.png)
- Saída completa: [results/result.json](results/result.json)
