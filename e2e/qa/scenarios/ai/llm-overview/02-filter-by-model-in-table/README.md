# AI > LLM overview: filtrar por modelo clicando na tabela Models

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:08 UTC (run `s6af1394b002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/llm-overview/02-filtrar-por-modelo-na-tabela/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 20 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

Como no Datadog LLM Observability, um clique no modelo isola o gasto dele: a URL guarda o filtro (link compartilhável), os KPIs e as tabelas passam a contar só aquele modelo, e o filtro sai com um clique.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 2 chamadas `claude-sonnet-5-5` (1 com erro `rate_limit_error`) e 3 `claude-haiku-5-5` sob `qa-s-<RUN>-resumo`
2. Abrir AI > LLM overview filtrado pelo serviço
3. Conferir Errors 50% na linha do Sonnet
4. Clicar na linha `claude-haiku-5-5`
5. Conferir URL `model=claude-haiku-5-5`, KPIs e que o Sonnet sumiu
6. Clicar no chip `model: claude-haiku-5-5`

## Entrada (valores exatos)

- 2 x `claude-sonnet-5-5` 8 000 / 400 tokens, a 2ª com status de erro `rate_limit_error`
- 3 x `claude-haiku-5-5` 20 000 / 2 000 tokens (lista $0,10 / $0,50 por milhão = $0,003 cada)

`<RUN>` nesta execução: `s6af1394b002`.

## Resultado esperado

1. Sem filtro de modelo: 5 chamadas, Sonnet com Errors 50%
2. Com o clique: URL com `model=claude-haiku-5-5`, Model calls 3, Spend = 3 x custo do Haiku, nenhuma linha de Sonnet
3. Chip removido: URL sem `model=`, 5 chamadas de novo

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: 5 chamadas, 1 erro | ok | {"calls":5,"errors":1,"error_rate":0.2,"tokens":{"input":76000,"output":6800,"cache_read":0,"cache_write":0},"cost_usd": |
| 4 | API | API com model=: 3 chamadas e custo do Haiku exato | ok | 3 chamadas, 0.009 (esperado 0.009000000000000001) |
| 5 | UX | abrir /llm: utilizável em < 5 s | ok | 4.9 s |
| 6 | Tela | tela mostra claude-sonnet-5-5, claude-haiku-5-5 | ok |  |
| 7 | Tela | linha do Sonnet: 2 chamadas, Errors 50% | ok | ["claude-sonnet-5-5","Anthropic","2","50%","16.0k","800","0%","1.20 s","1.20 s","$0.04","82%"] |
| 8 | Tela | abrir a linha "claude-haiku-5-5" | ok |  |
| 9 | Tela | URL contém /model=claude-haiku-5-5/ | ok | /llm?service=qa-s-s6af1394b002-resumo&range=15m&env=qa-scn&theme=kanagawa&model=claude-haiku-5-5 |
| 10 | Tela | chip do filtro de modelo aparece | ok |  |
| 11 | Tela | Sonnet some das tabelas com o filtro | ok |  |
| 12 | Tela | KPI Model calls = 3 com o filtro | ok | 30% errors |
| 13 | Tela | KPI Spend = $0.009 com o filtro | ok | $0.009$0.003 per call |
| 14 | Tela | clicar em "model: claude-haiku-5-5" | ok |  |
| 15 | Tela | URL sem model= depois de remover o chip | ok | /llm?service=qa-s-s6af1394b002-resumo&range=15m&env=qa-scn&theme=kanagawa |
| 16 | Tela | Sonnet volta sem o filtro | ok |  |
| 17 | Tela | KPI Model calls volta a 5 | ok | 520% errors |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Chip de filtro por modelo: [results/01-filtro-modelo.png](results/01-filtro-modelo.png)

  ![Chip de filtro por modelo](results/01-filtro-modelo.png)
- Saída completa: [results/result.json](results/result.json)
