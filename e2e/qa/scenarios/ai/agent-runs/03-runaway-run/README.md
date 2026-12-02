# AI > Agent runs: execução descontrolada (runaway) marcada

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:09 UTC (run `s6af1397a007`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/agent-runs/03-execucao-descontrolada/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

Uma execução que faz muito mais chamadas que o normal queima orçamento; a tela marca como runaway, conta no KPI e ordena por custo para ela aparecer primeiro.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`
3. Limiar de runaway padrão: 25 chamadas de modelo num trace

## Passos

1. Enviar o trace `qa-s-<RUN>-agente-preso` com 26 `chat gpt-4.1-mini` e o trace `qa-s-<RUN>-agente-ok` com 2
2. Abrir Agent runs com `service=` na URL
3. Conferir KPI Runaway runs, a flag e a ordem das linhas

## Entrada (valores exatos)

- `agente-preso`: 26 x `gpt-4.1-mini` 3 000 / 250 tokens (lista $0,40 / $1,60: $0,0016 cada, $0,0416)
- `agente-ok`: 2 x o mesmo ($0,0032)

`<RUN>` nesta execução: `s6af1397a007`.

## Resultado esperado

1. API: agente-preso com calls 26, flag `runaway: 26 model calls`, cost exato; agente-ok sem flag
2. Tela: KPI Runaway runs 1 (25+ model calls), badge runaway na 1ª linha, agente-preso acima de agente-ok
3. KPI "Their cost" = soma das duas

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: agente-preso com 26 chamadas e flag runaway | ok | ["runaway: 26 model calls"] |
| 4 | API | API: custo exato da execução | ok | 0.0416 (esperado 0.041600000000000005) |
| 5 | API | API: agente-ok sem flag | ok | [] |
| 6 | API | API: runaway = 1 no relatório filtrado | ok | 1 |
| 7 | UX | abrir /llm-runs: utilizável em < 5 s | ok | 4.2 s |
| 8 | Tela | tela mostra qa-s-s6af1397a007-agente-preso, qa-s-s6af1397a007-agente-ok | ok |  |
| 9 | Tela | KPI Runaway runs = 1 (25+ model calls) | ok | 125+ model calls |
| 10 | Tela | KPI Their cost = $0.04 | ok | $0.04 |
| 11 | Tela | a execução mais cara vem primeiro | ok | 0 < 1 |
| 12 | Tela | linha do agente-preso: 26 chamadas e badge runaway | ok | ["qa-s-s6af1397a007-agente-preso qa-s-s6af1397a007-runaway 1 min ago, gpt-4.1-mini","26","0","84.5k","30.00 s","$0.04","runaway: 26 model calls"] |
| 13 | Tela | badge runaway em vermelho (error) | ok | badge error |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- KPI Runaway runs: [results/01-runaway.png](results/01-runaway.png)

  ![KPI Runaway runs](results/01-runaway.png)
- A execução descontrolada no topo da tabela: [results/02-linhas.png](results/02-linhas.png)

  ![A execução descontrolada no topo da tabela](results/02-linhas.png)
- Saída completa: [results/result.json](results/result.json)
