# AI > LLM overview: filtrar por serviço pela tabela Services

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:09 UTC (run `s6af1395a003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/llm-overview/03-filtrar-por-servico-e-limpar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 21 verificações ok, 0 falhas, 0 ressalvas de UX | 14 s

## Objetivo

Quem divide o gasto por aplicação vê cada serviço com chamadas e custo, e isola um serviço com um clique (chargeback básico sem configurar nada).

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `llm` ligado
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 2 chamadas `gpt-5-mini` sob `qa-s-<RUN>-busca` e 4 `gemini-2.5-flash` sob `qa-s-<RUN>-suporte`
2. Abrir AI > LLM overview no ambiente `qa-scn`, 15 min, sem filtro
3. Conferir as 2 linhas na tabela Services
4. Clicar em `qa-s-<RUN>-busca`
5. Conferir URL, KPIs e que o outro serviço sumiu
6. Remover o chip `service:`

## Entrada (valores exatos)

- `qa-s-<RUN>-busca`: 2 x `gpt-5-mini` 40 000 / 5 000 tokens (lista $0,25 / $2)
- `qa-s-<RUN>-suporte`: 4 x `gemini-2.5-flash` 10 000 / 1 000 tokens (lista $0,30 / $2,50)

`<RUN>` nesta execução: `s6af1395a003`.

## Resultado esperado

1. Services: busca com 2 chamadas e custo 2 x $0,02; suporte com 4 e 4 x $0,0055
2. Clique: URL `service=qa-s-<RUN>-busca`, Model calls 2, suporte fora da tela
3. Chip removido: URL sem `service=`, as duas linhas de volta

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans do serviço busca aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | ingestão dos spans do serviço suporte aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 4 | API | API: busca 2 chamadas, suporte 4 | ok | 2 / 4 |
| 5 | UX | abrir /llm: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | tela mostra qa-s-s6af1395a003-busca, qa-s-s6af1395a003-suporte | ok |  |
| 7 | Tela | Services: busca com 2 chamadas e $0.04 | ok | ["qa-s-s6af1395a003-busca","2","0%","80.0k","10.0k","0%","$0.04","17%"] |
| 8 | Tela | Services: suporte com 4 chamadas e $0.02 | ok | ["qa-s-s6af1395a003-suporte","4","0%","40.0k","4.0k","0%","$0.02","9.6%"] |
| 9 | Tela | abrir a linha "qa-s-s6af1395a003-busca" | ok |  |
| 10 | Tela | URL contém /service=qa-s-s6af1395a003-busca/ | ok | /llm?range=15m&env=qa-scn&theme=kanagawa&service=qa-s-s6af1395a003-busca |
| 11 | Tela | o serviço suporte some com o filtro | ok |  |
| 12 | Tela | KPI Model calls = 2 | ok | 20% errors |
| 13 | Tela | KPI Spend = $0.04 | ok | $0.04$0.02 per call |
| 14 | Tela | Models mostra só o modelo do serviço | ok |  |
| 15 | Tela | modelo do outro serviço fora da tabela Models | ok |  |
| 16 | Tela | clicar em "service: qa-s-s6af1395a003-busca" | ok |  |
| 17 | Tela | URL sem service= depois de remover o chip | ok | /llm?range=15m&env=qa-scn&theme=kanagawa |
| 18 | Tela | os dois serviços voltam | ok |  |
| 19 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 20 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 21 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Services com o filtro do serviço busca: [results/01-filtro-servico.png](results/01-filtro-servico.png)

  ![Services com o filtro do serviço busca](results/01-filtro-servico.png)
- Saída completa: [results/result.json](results/result.json)
