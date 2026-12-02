# AI > Agent runs: execução de agente listada com seus passos

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:40 UTC (run `s6af140ba001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/agent-runs/01-execucao-com-passos/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 23 verificações ok, 0 falhas, 1 ressalvas de UX | 38 s

## Objetivo

Quem depura um agente acha a execução (um trace com chamadas de modelo e ferramentas), vê quantas chamadas, tokens e custo ela teve e abre o trace com cada passo, como no LangSmith/Datadog LLM Observability.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`
3. Limiares padrão: loop 5, runaway 25

## Passos

1. Enviar um trace: `invoke_agent qa-s-<RUN>-agente-pedidos` com 3 `chat claude-sonnet-5-5` e 2 `execute_tool` (`buscar_pedido`, `enviar_email`)
2. Abrir AI > LLM overview filtrado pelo serviço e clicar em "Agent runs: 1 in the range"
3. Conferir que o filtro de serviço segue para Agent runs
4. Abrir Agent runs com `service=` na URL
5. Conferir a linha: agente, Model calls 3, Tool calls 2, Tokens 15.9k, custo, sem flags
6. Clicar na linha
7. Abrir com `service=qa-s-<RUN>-nada`

## Entrada (valores exatos)

- trace com raiz `invoke_agent` (`gen_ai.agent.name=qa-s-<RUN>-agente-pedidos`), serviço `qa-s-<RUN>-agentes`
- 3 x `chat claude-sonnet-5-5`: 5 000 / 300 tokens ($0,013 cada, $0,039 no total)
- 2 x `execute_tool`: `buscar_pedido`, `enviar_email`

`<RUN>` nesta execução: `s6af140ba001`.

## Resultado esperado

1. API `/api/llm/runs`: calls 3, tool_calls 2, tokens 15 900, cost exato, flags vazias
2. Do overview filtrado, Agent runs abre com o mesmo filtro de serviço
3. Linha com o nome do agente e os números
4. Clique abre `/traces/<trace_id>` com os spans `chat` e `execute_tool`
5. Serviço sem dados: "No runs in this range"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: execução com 3 chamadas de modelo e 2 de ferramenta | ok | {"trace_id":"1f4b83232e29ca7ab0adab4539377b8a","start":"2026-11-09T03:39:12.975Z","service":"qa-s-s6af140ba001-agentes","agent":"qa-s-s6af140ba001-agente-pedidos","calls":3,"tool_calls":2,"errors":0," |
| 4 | API | API: tokens 15 900 e custo exato | ok | 15000+900, 0.039 (esperado 0.039) |
| 5 | API | API: agente identificado e sem flags | ok | qa-s-s6af140ba001-agente-pedidos [] |
| 6 | UX | abrir /llm: utilizável em < 5 s | ok | 2.8 s |
| 7 | Tela | overview filtrado oferece "Agent runs: 1 in the range" | ok |  |
| 8 | Tela | clicar em "Agent runs" | ok |  |
| 9 | Tela | URL contém /\/llm-runs/ | ok | /llm-runs?range=15m&env=qa-scn&service=qa-s-s6af140ba001-agentes |
| 10 | Tela | Agent runs mantém o filtro de serviço vindo do overview | ok | /llm-runs?range=15m&env=qa-scn&service=qa-s-s6af140ba001-agentes |
| 11 | UX | abrir /llm-runs: utilizável em < 5 s | ok | 1.6 s |
| 12 | Tela | tela mostra qa-s-s6af140ba001-agente-pedidos, Runs shown, Tool loops | ok |  |
| 13 | Tela | linha da execução: 3 chamadas, 2 ferramentas, 15.9k tokens, $0.04, sem flags | ok | ["qa-s-s6af140ba001-agente-pedidos qa-s-s6af140ba001-agentes 1 min ago, claude-sonnet-5-5","3","2","15.9k","30.00 s","$0.04",""] |
| 14 | Tela | linha mostra o serviço e o modelo usado | ok | qa-s-s6af140ba001-agente-pedidos qa-s-s6af140ba001-agentes 1 min ago, claude-sonnet-5-5 |
| 15 | Tela | abrir a linha "qa-s-s6af140ba001-agente-pedidos" | ok |  |
| 16 | Tela | URL contém /\/traces\/1f4b83232e29ca7ab0adab4539377b8a/ | ok | /traces/1f4b83232e29ca7ab0adab4539377b8a |
| 17 | UX | trace mostra os passos logo após o clique (20 s) | ressalva | trace ainda não disponível |
| 18 | UX | abrir /traces/1f4b83232e29ca7ab0adab4539377b8a: utilizável em < 5 s | ok | 1.6 s |
| 19 | Tela | trace mostra os passos quando fica disponível | ok |  |
| 20 | UX | abrir /llm-runs: utilizável em < 5 s | ok | 1.6 s |
| 21 | Tela | estado vazio de Agent runs | ok |  |
| 22 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 23 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 24 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- trace disponível em /api/traces: 34 s depois do envio

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Agent runs lista a execução antes de o trace existir: o clique abre um trace "não encontrado"**. A execução aparece em /api/llm/runs (spans lidos via LogsQL) em segundos, mas /api/traces/1f4b83232e29ca7ab0adab4539377b8a responde 404 até ~34 s depois do envio; a tela do trace mostrou: "Log explorer Jaeger UI trace not found (it may be older than your retention)". Sugestão: tela do trace com "ainda indexando, tente em instantes" e nova tentativa automática, ou abrir os spans a partir do mesmo índice usado pela lista.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- KPIs de Agent runs filtrado pelo serviço: [results/01-execucao.png](results/01-execucao.png)

  ![KPIs de Agent runs filtrado pelo serviço](results/01-execucao.png)
- A execução do agente na tabela Runs: [results/02-linha.png](results/02-linha.png)

  ![A execução do agente na tabela Runs](results/02-linha.png)
- Trace ainda não encontrado logo depois do clique na execução: [results/03-trace-404.png](results/03-trace-404.png)

  ![Trace ainda não encontrado logo depois do clique na execução](results/03-trace-404.png)
- O trace da execução com chamadas de modelo e ferramentas: [results/04-trace.png](results/04-trace.png)

  ![O trace da execução com chamadas de modelo e ferramentas](results/04-trace.png)
- Saída completa: [results/result.json](results/result.json)
