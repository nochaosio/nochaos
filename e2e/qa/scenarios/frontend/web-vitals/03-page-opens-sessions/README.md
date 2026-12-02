# Frontend > Web vitals: da página lenta para as sessões que passaram por ela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:11 UTC (run `s6af139e3014`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/web-vitals/03-pagina-abre-sessoes/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 21 verificações ok, 0 falhas, 0 ressalvas de UX | 30 s

## Objetivo

Do número agregado ao caso concreto: a partir de uma linha da tabela Pages o usuário chega às sessões daquela url (drill-down padrão de Datadog/New Relic RUM) para ver o que os visitantes viveram.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado
2. Snippet do navegador com a chave do ambiente `qa-scn`

## Passos

1. 3 visitantes em `/produto-<RUN>` e 1 em `/outra-<RUN>`
2. Abrir Frontend > Web vitals, ambiente qa-scn, 15 min
3. Clicar na linha `/produto-<RUN>` da tabela Pages
4. Conferir a URL `/sessions?url=...`, o título "3 sessions", a dica "on <url>" e as linhas
5. Voltar e clicar no botão "Sessions" do card Pages

## Entrada (valores exatos)

- 3 sessões em `http://127.0.0.1:<porta>/produto-<RUN>`
- 1 sessão em `http://127.0.0.1:<porta>/outra-<RUN>`

`<RUN>` nesta execução: `s6af139e3014`.

## Resultado esperado

1. Pages: `/produto` com 3 views e 3 sessões
2. Clique: `/sessions?url=<url completa>` mantendo range e env, "3 sessions", só sessões com entrada em `/produto`
3. Botão "Sessions": abre Sessions com range e env, sem filtro de url

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 4 sessões do run registradas | ok | 4 |
| 3 | API | API: /produto com 3 views e 3 sessões | ok | [["3/produto-s6af139e3014",3,3],["653/outra-s6af139e3014",1,1]] |
| 4 | API | API /api/sessions?url=: 3 sessões | ok | 3 |
| 5 | UX | abrir /rum: utilizável em < 5 s | ok | 4.5 s |
| 6 | Tela | tela mostra /produto-s6af139e3014 | ok |  |
| 7 | Tela | linha /produto: 3 views, 3 sessões | ok | ["/produto-s6af139e3014 http://127.0.0.1:33653","Good","502 ms","—","0.000","2 ms","487 ms","3","3","0%"] |
| 8 | Tela | abrir a linha "/produto-s6af139e3014" | ok |  |
| 9 | Tela | URL contém /\/sessions\?url=http:\/\/127\.0\.0\.1:33653\/produto-s6af139e3014/ | ok | /sessions?url=http://127.0.0.1:33653/produto-s6af139e3014&range=15m&env=qa-scn |
| 10 | Tela | URL mantém range=15m | ok | /sessions?url=http://127.0.0.1:33653/produto-s6af139e3014&range=15m&env=qa-scn |
| 11 | Tela | URL mantém o ambiente | ok | /sessions?url=http://127.0.0.1:33653/produto-s6af139e3014&range=15m&env=qa-scn |
| 12 | Tela | título "3 sessions" e dica "on <url>" | ok |  |
| 13 | Tela | 3 linhas na lista | ok | 3 linhas |
| 14 | Tela | sessão da outra página fora da lista | ok |  |
| 15 | UX | abrir /rum: utilizável em < 5 s | ok | 2.3 s |
| 16 | Tela | clicar em "Sessions" | ok |  |
| 17 | Tela | botão "Sessions" abre a lista com range e env | ok | /sessions?range=15m&env=qa-scn |
| 18 | Tela | sem filtro de url no botão | ok | /sessions?range=15m&env=qa-scn |
| 19 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 20 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 21 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- site local: http://127.0.0.1:33653

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Sessions filtrado pela url da página: [results/01-sessoes-da-pagina.png](results/01-sessoes-da-pagina.png)

  ![Sessions filtrado pela url da página](results/01-sessoes-da-pagina.png)
- Saída completa: [results/result.json](results/result.json)
