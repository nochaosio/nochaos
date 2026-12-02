# APM > Failure patterns: retry storm detectado e filtro por tipo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:42 UTC (run `s6af14f20001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/failure-patterns/01-retry-storm-na-lista-e-filtro-de-tipo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 18 s

## Objetivo

Um cliente que repete chamadas que falham multiplica a carga; a tela precisa mostrar o episódio sozinha (como o Davis do Dynatrace aponta a causa) e filtrar por tipo de padrão.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink de failure patterns ativo

## Passos

1. Enviar no minuto cheio anterior 12 `POST /checkout` do web, cada um com 3 tentativas `POST /api/payments` ao api (2 x 503, a 3ª ok)
2. Esperar o padrão na API (até 7 min)
3. Abrir APM > Failure patterns e filtrar pelo api
4. Conferir a linha (Retry storm, web → api, resumo)
5. Clicar em "Retry storms" e depois em "Circuit breakers"

## Entrada (valores exatos)

- `qa-s-<RUN>-web` -> `qa-s-<RUN>-api`: 12 requisições x 3 tentativas = 36 chamadas CLIENT, 24 com 503, `http.request.resend_count` 0..2

`<RUN>` nesta execução: `s6af14f20001`.

## Resultado esperado

1. API: padrão `retry_storm` web -> api
2. Linha "Retry storm" com `web → api` e `POST /api/payments`
3. Retry storms: URL `kind=retry_storm`, linha continua
4. Circuit breakers: "Nothing matches these filters"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do retry storm aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: retry storm web -> api detectado | ok | qa-s-s6af14f20001-web retried qa-s-s6af14f20001-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests) |
| 4 | UX | abrir /failure-patterns: utilizável em < 5 s | ok | 2.8 s |
| 5 | Tela | digitar "qa-s-s6af14f20001-api" em "Filter by service or text" | ok |  |
| 6 | Tela | 1 episódio do api na lista | ok | 1 |
| 7 | Tela | linha: Retry storm, web → api, POST /api/payments | ok | Retry storm qa-s-s6af14f20001-web → qa-s-s6af14f20001-api POST /api/payments qa-scn qa-s-s6af14f20001-web retried qa-s-s6af14f20001-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests) |
| 8 | Tela | linha mostra o resumo da API | ok | qa-s-s6af14f20001-web retried qa-s-s6af14f20001-api POST /api/payments 3.0× per request; 67% of calls were retries (12 retried requests) |
| 9 | Tela | clicar em "Retry storms" | ok |  |
| 10 | Tela | URL contém /kind=retry_storm/ | ok | /failure-patterns?range=1h&theme=kanagawa&kind=retry_storm |
| 11 | Tela | filtro Retry storms mantém o episódio | ok |  |
| 12 | Tela | clicar em "Circuit breakers" | ok |  |
| 13 | Tela | URL contém /kind=circuit_breaker/ | ok | /failure-patterns?range=1h&theme=kanagawa&kind=circuit_breaker |
| 14 | Tela | filtro Circuit breakers: "Nothing matches these filters" | ok |  |
| 15 | Tela | filtro Circuit breakers esconde o retry storm | ok |  |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Retry storm web → api na lista: [results/01-episodio.png](results/01-episodio.png)

  ![Retry storm web → api na lista](results/01-episodio.png)
- Saída completa: [results/result.json](results/result.json)
