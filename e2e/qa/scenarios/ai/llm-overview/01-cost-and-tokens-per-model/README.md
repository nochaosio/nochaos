# AI > LLM overview: custo e tokens por modelo batem com os spans enviados

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:08 UTC (run `s6af1394b001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/llm-overview/01-custo-e-tokens-por-modelo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 17 verificações ok, 0 falhas, 0 ressalvas de UX | 15 s

## Objetivo

Quem olha o gasto com LLM confia no número: o custo de cada modelo é tokens de entrada x preço de entrada + tokens de saída x preço de saída, pela tabela de preços da conta, e os KPIs somam exatamente o que foi enviado.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 3 chamadas `claude-sonnet-5-5` e 2 `gpt-4o-mini` sob o serviço `qa-s-<RUN>-chat`
2. Calcular o custo esperado com `GET /api/llm/settings` (catálogo)
3. Conferir `GET /api/llm/overview?service=...`
4. Abrir AI > LLM overview filtrado pelo serviço
5. Conferir KPIs Spend, Model calls, Tokens e as linhas da tabela Models

## Entrada (valores exatos)

- 3 x `claude-sonnet-5-5`: 12 000 tokens de entrada, 800 de saída (lista: $2 / $10 por milhão) = $0,032 cada
- 2 x `gpt-4o-mini` (openai): 50 000 entrada, 3 000 saída (lista: $0,15 / $0,60) = $0,0093 cada
- Total: 5 chamadas, 136 000 + 8 400 = 144 400 tokens, $0,1146

`<RUN>` nesta execução: `s6af1394b001`.

## Resultado esperado

1. API: 5 chamadas, tokens 136 000 / 8 400, custo = soma calculada (exato)
2. Tela: Spend `$0.11`, Model calls `5`, Tokens `144.4k`
3. Models: claude-sonnet-5-5 com 3 chamadas e `$0.10`; gpt-4o-mini com 2 e `$0.02`, provedor OpenAI

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: 5 chamadas de modelo | ok | 5 |
| 4 | API | API: tokens de entrada 136 000 e saída 8 400 | ok | {"input":136000,"output":8400,"cache_read":0,"cache_write":0} |
| 5 | API | API: custo total = tokens x preço (exato) | ok | obtido 0.11460000000000001, esperado 0.11460000000000001 |
| 6 | API | API: custo por modelo | ok | sonnet 0.096/0.096, mini 0.0186/0.0186 |
| 7 | UX | abrir /llm: utilizável em < 5 s | ok | 4.3 s |
| 8 | Tela | tela mostra Spend in the range, Models, claude-sonnet-5-5, gpt-4o-mini | ok |  |
| 9 | Tela | chip "Filtered by service" mostra o serviço | ok |  |
| 10 | Tela | KPI Spend = $0.11 | ok | $0.11$0.02 per call |
| 11 | Tela | KPI Model calls = 5, 0% errors | ok | 50% errors |
| 12 | Tela | KPI Tokens = 144.4k | ok | 144.4k0% of input cached |
| 13 | Tela | Models: claude-sonnet-5-5 com 3 chamadas, 36.0k/2.4k tokens e custo certo | ok | ["claude-sonnet-5-5","Anthropic","3","0%","36.0k","2.4k","0%","1.20 s","1.20 s","$0.10","84%"] |
| 14 | Tela | Models: gpt-4o-mini com 2 chamadas, provedor OpenAI e custo certo | ok | ["gpt-4o-mini","OpenAI","2","0%","100.0k","6.0k","0%","1.20 s","1.20 s","$0.02","16%"] |
| 15 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 16 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 17 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- custo esperado (catálogo da conta): {"sonnet":0.096,"mini":0.0186,"total":0.11460000000000001}

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- KPIs do serviço do cenário: [results/01-kpis.png](results/01-kpis.png)

  ![KPIs do serviço do cenário](results/01-kpis.png)
- Tabela Models: chamadas, tokens e custo por modelo: [results/02-modelos.png](results/02-modelos.png)

  ![Tabela Models: chamadas, tokens e custo por modelo](results/02-modelos.png)
- Saída completa: [results/result.json](results/result.json)
