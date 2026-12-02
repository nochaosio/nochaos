# Frontend > Sessions: buscar, filtrar por erro, ordenar, faceta e limpar filtros

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:12 UTC (run `s6af13a0e017`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/sessions/02-filtros-busca-e-limpar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 28 s

## Objetivo

Com centenas de sessões, o usuário chega às que importam combinando busca, "com erros", ordenação e facetas (navegador, SO, dispositivo), e volta ao início com um clique; tudo na URL para compartilhar.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado
2. Snippet do navegador com a chave do ambiente `qa-scn`

## Passos

1. 3 visitantes em `/app-<RUN>`: A (Chrome desktop) lança 2 erros, B (Chrome desktop) sem erro, C (iPhone) lança 1 erro
2. Abrir Sessions (qa-scn, 15 min), buscar `<RUN>`
3. Marcar "With errors"
4. Ordenar por "Most errors"
5. Clicar na faceta Device "mobile"
6. Clicar em "Clear N filters"

## Entrada (valores exatos)

- todas as sessões têm o atributo `run=<RUN>` (a busca livre casa valores de atributo)
- A: 2 x `throw`; B: nenhum; C (iPhone): 1 x `throw`

`<RUN>` nesta execução: `s6af13a0e017`.

## Resultado esperado

1. Busca: URL `q=<RUN>`, "3 sessions"
2. "With errors": URL `has_errors=true`, 2 linhas (A e C)
3. "Most errors": URL `sort=errors`, A antes de C
4. Faceta mobile: URL `device_type=mobile`, 1 linha (C)
5. Clear: URL sem filtros (fica range/env), botão some

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API: 3 sessões; erros A>0, B=0, C>0; C mobile | ok | [["115a6ac1",1,"mobile"],["fb2bab63",0,"desktop"],["0c1ecf19",2,"desktop"]] |
| 3 | UX | abrir /sessions: utilizável em < 5 s | ok | 5.0 s |
| 4 | Tela | digitar "s6af13a0e017" em "user, url, attribute" | ok |  |
| 5 | Tela | URL contém /q=s6af13a0e017/ | ok | /sessions?range=15m&env=qa-scn&theme=kanagawa&q=s6af13a0e017 |
| 6 | Tela | busca pelo RUN: 3 sessions | ok |  |
| 7 | Tela | clicar em "With errors" | ok |  |
| 8 | Tela | URL contém /has_errors=true/ | ok | /sessions?range=15m&env=qa-scn&theme=kanagawa&q=s6af13a0e017&has_errors=true |
| 9 | Tela | "With errors": 2 sessions | ok |  |
| 10 | Tela | com erros: A e C, sem B | ok | ? Anonymous visitor 115a6ac1 	just now	3 \| ? Anonymous visitor 0c1ecf19 	just now	3 |
| 11 | Tela | escolher "Most errors" em "select:nth-of-type(2)" | ok |  |
| 12 | Tela | URL contém /sort=errors/ | ok | /sessions?range=15m&env=qa-scn&theme=kanagawa&q=s6af13a0e017&has_errors=true&sort=errors |
| 13 | Tela | "Most errors": A (2 erros) antes de C (1) | ok | ? Anonymous visitor  \| ? Anonymous visitor  |
| 14 | Tela | clicar em "mobile" | ok |  |
| 15 | Tela | URL contém /device_type=mobile/ | ok | /sessions?range=15m&env=qa-scn&theme=kanagawa&q=s6af13a0e017&has_errors=true&sort=errors&device_type=mobile |
| 16 | Tela | faceta mobile: 1 sessão | ok |  |
| 17 | Tela | faceta mobile: só C | ok | ? Anonymous visitor 115a6ac1 	just now	3 |
| 18 | Tela | clicar em "Clear" | ok |  |
| 19 | Tela | Clear tira busca, erros, ordenação e faceta da URL | ok | ?range=15m&env=qa-scn |
| 20 | Tela | botão "Clear N filters" some | ok |  |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- site local: http://127.0.0.1:36411

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Busca, "With errors" e ordenação aplicados: [results/01-filtros.png](results/01-filtros.png)

  ![Busca, "With errors" e ordenação aplicados](results/01-filtros.png)
- Saída completa: [results/result.json](results/result.json)
