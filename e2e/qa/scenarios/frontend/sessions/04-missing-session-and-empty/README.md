# Frontend > Sessions: sessão inexistente, busca sem resultado e ambiente vazio

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:12 UTC (run `s6af13a2a019`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/sessions/04-sessao-inexistente-e-vazio/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 12 verificações ok, 0 falhas, 0 ressalvas de UX | 8 s

## Objetivo

Um link velho (sessão expirada pela retenção) ou digitado errado não pode dar tela em branco; uma busca sem resultado diz o que fazer.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado

## Passos

1. Abrir `/sessions/<uuid aleatório>`
2. Clicar em "Back to sessions"
3. Buscar `zzz-<RUN>` na lista
4. Abrir `/sessions?env=qa-s-<RUN>-vazio`
5. `GET /api/sessions?sort=xyz`

## Entrada (valores exatos)

- uuid aleatório (v4)
- busca `zzz-<RUN>`

`<RUN>` nesta execução: `s6af13a2a019`.

## Resultado esperado

1. Detalhe: mensagem de erro (não encontrada), sem exceção JS, botão "Back to sessions" -> `/sessions`
2. Busca: "No sessions match" com a dica de ampliar o período
3. Ambiente vazio: "No sessions match"
4. API: sort inválido -> 400

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API: sessão inexistente -> 404 | ok | HTTP 404 session not found |
| 3 | UX | abrir /sessions/39489f8b-7cb7-4014-8074-b99b0edd06cf: utilizável em < 5 s | ok | 2.4 s |
| 4 | Tela | detalhe explica que a sessão não existe | ok |  |
| 5 | Tela | sem exceção JS na sessão inexistente | ok |  |
| 6 | Tela | clicar em "Back to sessions" | ok |  |
| 7 | Tela | URL contém /\/sessions(\?\|$)/ | ok | /sessions |
| 8 | Tela | digitar "zzz-s6af13a2a019" em "user, url, attribute" | ok |  |
| 9 | Tela | busca sem resultado explica | ok |  |
| 10 | UX | abrir /sessions: utilizável em < 5 s | ok | 1.6 s |
| 11 | Tela | ambiente sem dados: estado vazio | ok |  |
| 12 | API | API: sort inválido -> 400 | ok | HTTP 400 sort must be one of started_at, duration, errors, events |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Sessão inexistente: [results/01-inexistente.png](results/01-inexistente.png)

  ![Sessão inexistente](results/01-inexistente.png)
- Busca sem resultado: [results/02-vazio.png](results/02-vazio.png)

  ![Busca sem resultado](results/02-vazio.png)
- Saída completa: [results/result.json](results/result.json)
