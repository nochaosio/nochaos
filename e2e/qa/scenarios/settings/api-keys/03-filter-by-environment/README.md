# Settings > API keys: filtrar a lista de chaves por ambiente

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af13842009`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/api-keys/03-filtrar-por-ambiente/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 13 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

Com várias chaves em vários ambientes o admin filtra pelo ambiente; o filtro fica na URL (link compartilhável) e o formulário de nova chave já vem nele quando se chega por Environments.

## Pré-condições

1. Conta `e2e-tests` com 1 vaga de ambiente
2. Rodar sozinho

## Passos

1. API: criar `qa-s-env-<RUN>` com 2 chaves
2. Abrir API keys, escolher o ambiente no filtro do cartão Keys
3. Contar as linhas e conferir a URL
4. Recarregar
5. Voltar para "All environments"
6. Em Environments, clicar "+ API key" na linha do ambiente

## Entrada (valores exatos)

- Ambiente `qa-s-env-<RUN>`, 2 chaves

`<RUN>` nesta execução: `s6af13842009`.

## Resultado esperado

1. Só as 2 chaves do ambiente
2. URL `?environment=qa-s-env-<RUN>`, mantida ao recarregar
3. "All environments" tira o parâmetro e mostra as outras
4. "+ API key" abre o formulário com o ambiente escolhido

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /api-keys: utilizável em < 5 s | ok | 2.5 s |
| 3 | Tela | filtro do cartão Keys: escolher o ambiente | ok |  |
| 4 | Tela | só as 2 chaves do ambiente | ok | 2 linhas (qa-s-env-s6af13842009); antes 50 |
| 5 | Tela | URL contém /environment=qa-s-env-s6af13842009/ | ok | /api-keys?environment=qa-s-env-s6af13842009 |
| 6 | Tela | filtro mantido ao recarregar | ok | 2 linhas |
| 7 | Tela | voltar para All environments | ok |  |
| 8 | Tela | "All environments" volta a lista toda e tira o parâmetro | ok | 50 linhas;  |
| 9 | UX | abrir /environments: utilizável em < 5 s | ok | 1.6 s |
| 10 | Tela | "+ API key" abre o formulário já no ambiente | ok | qa-s-env-s6af13842009; /api-keys?environment=qa-s-env-s6af13842009 |
| 11 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 12 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 13 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Lista filtrada pelo ambiente: [results/01-filtrado.png](results/01-filtrado.png)

  ![Lista filtrada pelo ambiente](results/01-filtrado.png)
- Saída completa: [results/result.json](results/result.json)
