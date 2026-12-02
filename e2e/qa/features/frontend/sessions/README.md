# Frontend > Sessions

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/frontend/sessions/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 27 verificações ok, 0 falhas, 1 ressalvas de UX | 19 s

## Objetivo

Verificar a lista de sessões, os filtros e o detalhe de uma sessão sobre os dados de RUM existentes na conta, e o comportamento sem replay no plano Pro.

## Pré-condições

1. Conta `e2e-tests` (Pro: `rum.replay=false`)
2. Sessões enviadas por qa/rum ou suites/web nas últimas 24 h

## Passos

1. `GET /api/sessions?range=24h`
2. Abrir `/sessions?range=24h` e recortar a lista
3. Abrir o detalhe da primeira sessão e conferir "no recording on this plan"/"No recording"
4. Estado vazio com `env=qa-vazio`

## Entrada (valores exatos)

- Nenhuma (leitura)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. API 200
2. lista ou estado vazio explicado
3. detalhe abre; sem replay no Pro, a tela diz isso

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | GET /api/sessions responde 200 | ok | HTTP 200, 7 sessões |
| 3 | Tela | Sessions: renderiza sem erro de tela | ok | 1119 chars, em /sessions |
| 4 | Tela | Sessions: mostra os dados enviados | ok | /Sessions/i |
| 5 | UX | Sessions [dark]: sem erros no console | ok |  |
| 6 | UX | Sessions [dark]: sem chamadas de API falhando | ok |  |
| 7 | UX | Sessions [dark]: utilizável em < 5 s | ok | 0.9 s, dados em 0.9 s |
| 8 | UX | Sessions [light]: sem erros no console | ok |  |
| 9 | UX | Sessions [light]: sem chamadas de API falhando | ok |  |
| 10 | UX | Sessions [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 11 | UX | Sessions [mobile]: sem erros no console | ok |  |
| 12 | UX | Sessions [mobile]: sem chamadas de API falhando | ok |  |
| 13 | UX | Sessions [mobile]: utilizável em < 5 s | ressalva | 7.3 s, dados em 7.3 s |
| 14 | UX | Sessions [390px]: sem rolagem horizontal | ok | 0px |
| 15 | API | detalhe da sessão responde | ok | HTTP 200 |
| 16 | Tela | Session detail: renderiza sem erro de tela | ok | 384 chars, em /sessions/f7b843ae-b14b-4f7a-a150-1f2f88494149 |
| 17 | Tela | Session detail: mostra os dados enviados | ok | /recording\|replay\|page/i |
| 18 | UX | Session detail [dark]: sem erros no console | ok |  |
| 19 | UX | Session detail [dark]: sem chamadas de API falhando | ok |  |
| 20 | UX | Session detail [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 21 | UX | Session detail [light]: sem erros no console | ok |  |
| 22 | UX | Session detail [light]: sem chamadas de API falhando | ok |  |
| 23 | UX | Session detail [light]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 24 | UX | Session detail [mobile]: sem erros no console | ok |  |
| 25 | UX | Session detail [mobile]: sem chamadas de API falhando | ok |  |
| 26 | UX | Session detail [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 27 | UX | Session detail [390px]: sem rolagem horizontal | ok | 0px |
| 28 | UX | Sessions sem dados: estado vazio explicado | ok | FRONTEND Sessions Every recorded visit: who, where, what went wrong. Open one to watch it. qa-vazio Past 24 hours Filters With errors With rage clicks Any statu |

Observações da execução:

- replay no plano: false

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/sessions?range=24h` | desktop, tema escuro | 0.9 s | 0.9 s | sim | 0 | 0 | - |
| `/sessions?range=24h` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/sessions?range=24h` | celular 390 px | 7.3 s | 7.3 s | sim | 0 | 0 | 0 px |
| `/sessions/f7b843ae-b14b-4f7a-a150-1f2f88494149` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/sessions/f7b843ae-b14b-4f7a-a150-1f2f88494149` | desktop, tema claro | 0.5 s | 0.5 s | sim | 0 | 0 | - |
| `/sessions/f7b843ae-b14b-4f7a-a150-1f2f88494149` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Sessões das últimas 24 h: [results/01-sessions-lista.png](results/01-sessions-lista.png)

  ![Sessões das últimas 24 h](results/01-sessions-lista.png)
- Filtros: [results/02-sessions-filtros.png](results/02-sessions-filtros.png)

  ![Filtros](results/02-sessions-filtros.png)
- Sessões das últimas 24 h (tema claro): [results/03-sessions-lista-light.png](results/03-sessions-lista-light.png)

  ![Sessões das últimas 24 h (tema claro)](results/03-sessions-lista-light.png)
- Sessões das últimas 24 h (celular 390 px): [results/04-sessions-lista-mobile.png](results/04-sessions-lista-mobile.png)

  ![Sessões das últimas 24 h (celular 390 px)](results/04-sessions-lista-mobile.png)
- Detalhe da sessão (sem gravação no plano Pro): [results/05-session-detalhe.png](results/05-session-detalhe.png)

  ![Detalhe da sessão (sem gravação no plano Pro)](results/05-session-detalhe.png)
- Detalhe da sessão (sem gravação no plano Pro) (tema claro): [results/06-session-detalhe-light.png](results/06-session-detalhe-light.png)

  ![Detalhe da sessão (sem gravação no plano Pro) (tema claro)](results/06-session-detalhe-light.png)
- Detalhe da sessão (sem gravação no plano Pro) (celular 390 px): [results/07-session-detalhe-mobile.png](results/07-session-detalhe-mobile.png)

  ![Detalhe da sessão (sem gravação no plano Pro) (celular 390 px)](results/07-session-detalhe-mobile.png)
- Estado vazio: [results/08-sessions-vazio.png](results/08-sessions-vazio.png)

  ![Estado vazio](results/08-sessions-vazio.png)
- Saída completa: [results/result.json](results/result.json)
