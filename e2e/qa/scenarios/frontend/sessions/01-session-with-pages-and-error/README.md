# Frontend > Sessions: sessão listada com páginas, erro e visitante identificado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:12 UTC (run `s6af13a02016`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/sessions/01-sessao-com-paginas-e-erro/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 20 verificações ok, 0 falhas, 0 ressalvas de UX | 27 s

## Objetivo

O suporte recebe "deu erro no carrinho" de um cliente: busca pelo e-mail, acha a sessão, vê por quantas páginas ela passou e o erro, e abre o detalhe com as páginas e o marcador do erro (fluxo básico de Datadog Session Replay/LogRocket).

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado (Pro: sem gravação de replay)
2. Snippet do navegador com a chave do ambiente `qa-scn`

## Passos

1. Um visitante abre `/inicio-<RUN>`, chama `identify({ id, email })`, vai a `/carrinho-<RUN>` (lança um erro não tratado) e a `/pagamento-<RUN>` (navegação completa)
2. Abrir Frontend > Sessions (qa-scn, 15 min) e buscar o e-mail
3. Conferir a linha: e-mail, entrada `/inicio`, `+2`, badge de 1 erro
4. Clicar na linha
5. Conferir o cabeçalho (3 pages, 1 errors), a aba Markers (erro) e a aba Pages (3 urls)

## Entrada (valores exatos)

- visitante `cliente-s6af13a02016` / `qa-s-s6af13a02016@example.com`
- erro: `throw new Error('qa-s-s6af13a02016 falha no carrinho')` 300 ms depois do load de `/carrinho`
- 3 páginas, Chrome desktop

`<RUN>` nesta execução: `s6af13a02016`.

## Resultado esperado

1. API: 1 sessão com page_count 3, error_count 1, usuário com o e-mail
2. Lista: 1 sessão na busca, com e-mail, `+2` e badge 1
3. Detalhe: URL `/sessions/<id>`, "3 pages", "1 errors", marcador Error com a mensagem, aba Pages com as 3 urls

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | o erro aconteceu no navegador | ok | ["qa-s-s6af13a02016 falha no carrinho"] |
| 3 | API | API: 1 sessão, 3 páginas, e-mail do visitante | ok | {"page_count":3,"email":"qa-s-s6af13a02016@example.com","errors":1} |
| 4 | API | API: error_count = 1 (um erro lançado) | ok | 1 |
| 5 | UX | abrir /sessions: utilizável em < 5 s | ok | 4.1 s |
| 6 | Tela | digitar "qa-s-s6af13a02016@example.com" em "user, url, attribute" | ok |  |
| 7 | Tela | busca vai para a URL (q=) | ok | /sessions?range=15m&env=qa-scn&theme=kanagawa&q=qa-s-s6af13a02016@example.com |
| 8 | Tela | título "1 sessions" com a busca | ok |  |
| 9 | Tela | linha: e-mail, entrada /inicio com +2, badge de erro | ok | ["QS qa-s-s6af13a02016@example.com 7d5a8088","just now","12 s","/inicio-s6af13a02016+2","Chrome, Linux, desktop, BR","2.71 s","1","signals only"] |
| 10 | Tela | linha diz "signals only" (Pro sem gravação) | ok | signals only |
| 11 | Tela | abrir a linha "qa-s-s6af13a02016@example.com" | ok |  |
| 12 | Tela | URL contém /\/sessions\/7d5a8088-e25d-4ddd-bb40-7703ea9404ba/ | ok | /sessions/7d5a8088-e25d-4ddd-bb40-7703ea9404ba?range=15m&env=qa-scn |
| 13 | Tela | cabeçalho: visitante, 3 pages e o erro | ok |  |
| 14 | Tela | clicar em "Markers" | ok |  |
| 15 | Tela | aba Markers lista o erro com a mensagem | ok |  |
| 16 | Tela | clicar em "Pages" | ok |  |
| 17 | Tela | aba Pages lista as 3 urls | ok |  |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- site local: http://127.0.0.1:46531

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Sessão achada pelo e-mail: [results/01-lista.png](results/01-lista.png)

  ![Sessão achada pelo e-mail](results/01-lista.png)
- Marcador do erro: [results/02-markers.png](results/02-markers.png)

  ![Marcador do erro](results/02-markers.png)
- Páginas da sessão com seus Web Vitals: [results/03-pages.png](results/03-pages.png)

  ![Páginas da sessão com seus Web Vitals](results/03-pages.png)
- Saída completa: [results/result.json](results/result.json)
