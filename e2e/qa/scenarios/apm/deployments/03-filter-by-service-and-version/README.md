# APM > Deployments: filtrar por serviço e por versão

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:40 UTC (run `s6af14ecb003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/deployments/03-filtrar-por-servico-e-versao/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 18 verificações ok, 0 falhas, 2 ressalvas de UX | 73 s

## Objetivo

Com muitos deploys, achar o de um serviço ou de uma versão digitando; e entender quando o filtro não casa.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink de deployments ativo

## Passos

1. Enviar `cat` 1.4.0 -> 1.5.0 e `pay` 3.1.0 -> 3.2.0 (120 req na antiga, 60 na nova)
2. Abrir APM > Deployments
3. Filtrar pelo RUN
4. Filtrar por `3.2.0` e depois pelo nome do cat
5. Filtrar por `zzz-<RUN>`

## Entrada (valores exatos)

- `qa-s-<RUN>-cat`: 120 x `GET /api/items` em 1.4.0 (9-7 min atrás), 60 em 1.5.0 (agora)
- `qa-s-<RUN>-pay`: o mesmo em 3.1.0 -> 3.2.0

`<RUN>` nesta execução: `s6af14ecb003`.

## Resultado esperado

1. RUN: 2 linhas
2. `3.2.0`: só o pay (dos deploys do RUN)
3. nome do cat: só `1.4.0 → 1.5.0`
4. sem resultado: tabela vazia com mensagem do filtro

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do qa-s-s6af14ecb003-cat 1.4.0 aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do qa-s-s6af14ecb003-cat 1.5.0 aceita (HTTP 200) | ok | 200,200 |
| 4 | API | ingestão do qa-s-s6af14ecb003-pay 3.1.0 aceita (HTTP 200) | ok | 200,200 |
| 5 | API | ingestão do qa-s-s6af14ecb003-pay 3.2.0 aceita (HTTP 200) | ok | 200,200 |
| 6 | API | API: deploys cat 1.5.0 e pay 3.2.0 detectados | ok | 1.4.0 -> 1.5.0; 3.1.0 -> 3.2.0 |
| 7 | UX | abrir /deployments: utilizável em < 5 s | ok | 2.4 s |
| 8 | Tela | digitar "qa-s-s6af14ecb003" em "Filter by service or version" | ok |  |
| 9 | Tela | filtro RUN: 2 linhas (cat e pay) | ok | 2 |
| 10 | Tela | digitar "3.2.0" em "Filter by service or version" | ok |  |
| 11 | Tela | filtro 3.2.0: só o pay do RUN | ok | qa-s-s6af14ecb003-pay qa-scn 3.1.0 → 3.2.0 2 min ago Rolling out 100% Pending first verdict at 5 min 0 / 1 60 0% 0 pp 24 ms 0% |
| 12 | Tela | digitar "qa-s-s6af14ecb003-cat" em "Filter by service or version" | ok |  |
| 13 | Tela | filtro pelo cat: 1 linha 1.4.0 → 1.5.0 | ok | qa-s-s6af14ecb003-cat qa-scn 1.4.0 → 1.5.0 2 min ago Rolling out 100% Pending first verdict at 5 min 0 / 1 60 0% 0 pp 24 ms 0% |
| 14 | UX | filtro de texto fica na URL (link compartilhável) | ressalva | /deployments?range=1h&theme=kanagawa |
| 15 | Tela | digitar "zzz-qa-s-s6af14ecb003" em "Filter by service or version" | ok |  |
| 16 | Tela | sem resultado: nenhuma linha | ok |  |
| 17 | UX | vazio por filtro explica que é o filtro | ressalva | mostra "No deployments in this range" e o texto de instalação (service.version) mesmo com deploys no período |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Deployments: filtro de texto sem resultado mostra "No deployments in this range" com instruções de instalação**. Com deploys no período, um filtro que não casa mostra o mesmo vazio de conta sem deploys (pedindo para configurar service.version). Deployments.jsx usa um único Empty para rows.length === 0; Failure patterns já distingue ("Nothing matches these filters").
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Filtro pelo serviço cat: [results/01-filtro-servico.png](results/01-filtro-servico.png)

  ![Filtro pelo serviço cat](results/01-filtro-servico.png)
- Filtro sem resultado: [results/02-filtro-vazio.png](results/02-filtro-vazio.png)

  ![Filtro sem resultado](results/02-filtro-vazio.png)
- Saída completa: [results/result.json](results/result.json)
