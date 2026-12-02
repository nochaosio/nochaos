# AI > Agent runs: loop de ferramenta detectado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:09 UTC (run `s6af13968006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/agent-runs/02-loop-de-ferramenta/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 17 verificações ok, 0 falhas, 1 ressalvas de UX | 36 s

## Objetivo

Um agente que não converge (chama a mesma ferramenta de novo e de novo) é o defeito mais caro de agentes; a tela precisa apontá-lo sem que o usuário abra trace por trace.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`
3. Limiar de loop padrão: 5 chamadas da mesma ferramenta

## Passos

1. Enviar um trace `invoke_agent qa-s-<RUN>-agente-kb` com 2 `chat claude-haiku-5-5`, 7 `execute_tool qa-s-<RUN>-search_kb` e 1 `execute_tool lookup` (outra ferramenta, abaixo do limiar)
2. Abrir Agent runs com `service=` na URL
3. Conferir o card Tool loops e a flag da execução
4. Clicar na linha do loop

## Entrada (valores exatos)

- 2 x `chat claude-haiku-5-5` 2 000 / 200 tokens
- 7 x `execute_tool` com `gen_ai.tool.name=qa-s-<RUN>-search_kb`
- 1 x `execute_tool` `lookup`

`<RUN>` nesta execução: `s6af13968006`.

## Resultado esperado

1. API: loops com a ferramenta e count 7 (lookup fora), execução com flag `loop: qa-s-<RUN>-search_kb called 7 times`
2. Tela: KPI Tool loops 1, card Tool loops com a ferramenta e 7, badge de loop na linha
3. Clique no loop abre `/traces/<trace_id>`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: um loop, da ferramenta search_kb, com 7 chamadas (lookup fora) | ok | [{"trace_id":"e45c365dde6db4cb997e66656f5096fb","tool":"qa-s-s6af13968006-search_kb","count":7}] |
| 4 | API | API: flag de loop na execução | ok | ["loop: qa-s-s6af13968006-search_kb called 7 times"] |
| 5 | API | API: 8 chamadas de ferramenta, 2 de modelo | ok | 8 / 2 |
| 6 | UX | abrir /llm-runs: utilizável em < 5 s | ok | 3.9 s |
| 7 | Tela | tela mostra Tool loops, qa-s-s6af13968006-search_kb | ok |  |
| 8 | Tela | KPI Tool loops = 1 (limiar 5+) | ok | 15+ calls of one tool |
| 9 | Tela | card Tool loops: ferramenta, 7 chamadas e o trace | ok | ["qa-s-s6af13968006-search_kb","7","e45c365dde6db4cb997e66656f5096fb"] |
| 10 | Tela | linha da execução com a flag de loop | ok | ["qa-s-s6af13968006-agente-kb qa-s-s6af13968006-loop 1 min ago, claude-haiku-5-5","2","8","4.4k","30.00 s","$0.0006","loop: qa-s-s6af13968006-search_kb called 7 times"] |
| 11 | Tela | abrir a linha "qa-s-s6af13968006-search_kb" | ok |  |
| 12 | Tela | URL contém /\/traces\/e45c365dde6db4cb997e66656f5096fb/ | ok | /traces/e45c365dde6db4cb997e66656f5096fb |
| 13 | UX | trace mostra os passos logo após o clique (20 s) | ressalva | trace ainda não disponível |
| 14 | UX | abrir /traces/e45c365dde6db4cb997e66656f5096fb: utilizável em < 5 s | ok | 1.8 s |
| 15 | Tela | trace mostra os passos quando fica disponível | ok |  |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- trace disponível em /api/traces: 33 s depois do envio

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Agent runs lista a execução antes de o trace existir: o clique abre um trace "não encontrado"**. A execução aparece em /api/llm/runs (spans lidos via LogsQL) em segundos, mas /api/traces/e45c365dde6db4cb997e66656f5096fb responde 404 até ~33 s depois do envio; a tela do trace mostrou: "Log explorer Jaeger UI trace not found (it may be older than your retention)". Sugestão: tela do trace com "ainda indexando, tente em instantes" e nova tentativa automática, ou abrir os spans a partir do mesmo índice usado pela lista.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Card Tool loops com a ferramenta repetida: [results/01-loops.png](results/01-loops.png)

  ![Card Tool loops com a ferramenta repetida](results/01-loops.png)
- Trace ainda não encontrado logo depois do clique na execução: [results/02-trace-404.png](results/02-trace-404.png)

  ![Trace ainda não encontrado logo depois do clique na execução](results/02-trace-404.png)
- Saída completa: [results/result.json](results/result.json)
