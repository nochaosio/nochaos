# APM > Failure patterns

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:40 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/apm/failure-patterns/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 29 verificações ok, 0 falhas, 0 ressalvas de UX | 22 s

## Objetivo

Verificar a detecção de retry storm (várias tentativas CLIENT da mesma chamada, falhando com 503 e passando na última) e o detalhe com evidências.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`
3. Job Flink de failure patterns ativo

## Passos

1. Enviar no minuto cheio anterior 12 requisições `POST /checkout` do web, cada uma com 3 tentativas `POST /api/payments` ao api (2 com 503, a 3ª ok, `http.request.resend_count` 0..2)
2. Consultar `GET /api/failure-patterns?range=1h` até o retry storm web -> api aparecer (até 5 min)
3. Consultar o detalhe
4. Abrir `/failure-patterns` e o detalhe; estado vazio

## Entrada (valores exatos)

- `qa-fp-<RUN>-web` -> `qa-fp-<RUN>-api`: 12 x 3 tentativas = 36 chamadas, 24 com 503

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Padrão `retry_storm` caller web, callee api
2. Detalhe com traces de exemplo
3. Tela lista o episódio e o detalhe mostra "Retry figures"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do retry storm aceita (HTTP 200) | ok | 200,200 |
| 3 | API | retry storm web -> api detectado | ok | qa-fp-q6aed13a9-web retried qa-fp-q6aed13a9-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests) |
| 4 | API | detalhe com traces de exemplo | ok | HTTP 200, 5 traces |
| 5 | Tela | Failure patterns: renderiza sem erro de tela | ok | 1201 chars, em /failure-patterns |
| 6 | Tela | Failure patterns: mostra os dados enviados | ok | qa-fp-q6aed13a9-api |
| 7 | UX | Failure patterns [dark]: sem erros no console | ok |  |
| 8 | UX | Failure patterns [dark]: sem chamadas de API falhando | ok |  |
| 9 | UX | Failure patterns [dark]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 10 | UX | Failure patterns [light]: sem erros no console | ok |  |
| 11 | UX | Failure patterns [light]: sem chamadas de API falhando | ok |  |
| 12 | UX | Failure patterns [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 13 | UX | Failure patterns [mobile]: sem erros no console | ok |  |
| 14 | UX | Failure patterns [mobile]: sem chamadas de API falhando | ok |  |
| 15 | UX | Failure patterns [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 16 | UX | Failure patterns [390px]: sem rolagem horizontal | ok | 0px |
| 17 | Tela | Failure pattern detail: renderiza sem erro de tela | ok | 1896 chars, em /failure-patterns/f4629d426855e066 |
| 18 | Tela | Failure pattern detail: mostra os dados enviados | ok | qa-fp-q6aed13a9-api, /Retry figures\|Attempts per request/i |
| 19 | UX | Failure pattern detail [dark]: sem erros no console | ok |  |
| 20 | UX | Failure pattern detail [dark]: sem chamadas de API falhando | ok |  |
| 21 | UX | Failure pattern detail [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 22 | UX | Failure pattern detail [light]: sem erros no console | ok |  |
| 23 | UX | Failure pattern detail [light]: sem chamadas de API falhando | ok |  |
| 24 | UX | Failure pattern detail [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 25 | UX | Failure pattern detail [mobile]: sem erros no console | ok |  |
| 26 | UX | Failure pattern detail [mobile]: sem chamadas de API falhando | ok |  |
| 27 | UX | Failure pattern detail [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 28 | UX | Failure pattern detail [390px]: sem rolagem horizontal | ok | 0px |
| 29 | UX | Failure patterns sem dados: estado vazio explicado | ok | APM Failure patterns Retry storms, circuit breakers and cascading failures found in your traces, with the evidence each one rests on. How detection works qa-vaz |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)
- resumo: qa-fp-q6aed13a9-web retried qa-fp-q6aed13a9-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/failure-patterns?range=1h` | desktop, tema escuro | 0.5 s | 0.5 s | sim | 0 | 0 | - |
| `/failure-patterns?range=1h` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/failure-patterns?range=1h` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |
| `/failure-patterns/f4629d426855e066` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/failure-patterns/f4629d426855e066` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/failure-patterns/f4629d426855e066` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- KPIs de Failure patterns: [results/01-fp-kpis.png](results/01-fp-kpis.png)

  ![KPIs de Failure patterns](results/01-fp-kpis.png)
- Episódio de retry storm web -> api: [results/02-fp-episodio.png](results/02-fp-episodio.png)

  ![Episódio de retry storm web -> api](results/02-fp-episodio.png)
- KPIs de Failure patterns (tema claro): [results/03-fp-kpis-light.png](results/03-fp-kpis-light.png)

  ![KPIs de Failure patterns (tema claro)](results/03-fp-kpis-light.png)
- KPIs de Failure patterns (celular 390 px): [results/04-fp-kpis-mobile.png](results/04-fp-kpis-mobile.png)

  ![KPIs de Failure patterns (celular 390 px)](results/04-fp-kpis-mobile.png)
- Tentativas por requisição: [results/05-fp-retry-figures.png](results/05-fp-retry-figures.png)

  ![Tentativas por requisição](results/05-fp-retry-figures.png)
- Evidências: [results/06-fp-evidencia.png](results/06-fp-evidencia.png)

  ![Evidências](results/06-fp-evidencia.png)
- Tentativas por requisição (tema claro): [results/07-fp-retry-figures-light.png](results/07-fp-retry-figures-light.png)

  ![Tentativas por requisição (tema claro)](results/07-fp-retry-figures-light.png)
- Tentativas por requisição (celular 390 px): [results/08-fp-retry-figures-mobile.png](results/08-fp-retry-figures-mobile.png)

  ![Tentativas por requisição (celular 390 px)](results/08-fp-retry-figures-mobile.png)
- Estado vazio: [results/09-fp-vazio.png](results/09-fp-vazio.png)

  ![Estado vazio](results/09-fp-vazio.png)
- Saída completa: [results/result.json](results/result.json)
