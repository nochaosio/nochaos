# Logs > Log patterns

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:42 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/logs/patterns/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 36 verificações ok, 0 falhas, 0 ressalvas de UX | 52 s

## Objetivo

Verificar que as 50 linhas viram 3 templates com contagens, severidades e mascaramento das partes variáveis, com filtros e detalhe.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`
3. Job Flink de log patterns ativo

## Passos

1. Enviar as mesmas 50 linhas de Logs > Log explorer com `service.name=qa-lp-<RUN>`
2. Consultar `GET /api/logs/patterns?range=15m&service=<svc>` até somar 50 (até 4 min)
3. Filtros por severidade e texto; detalhe do template de pagamento; range inválido
4. Abrir `/log-patterns`, digitar o serviço em "Search templates or services", abrir o detalhe; estado vazio

## Entrada (valores exatos)

- 30 x `user <n> logged in from <ip>` (INFO), 15 x `payment <n> failed: timeout after <n> ms` (ERROR), 5 x `cache miss for key product:<n>` (WARN)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. 3 templates com 30/15/5
2. IP e números mascarados no template e no exemplo
3. shares somam 1
4. filtro severity=error devolve só o de pagamento; q=cache só o de cache
5. range=2y recusado com 400
6. tela lista os 3 templates

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | 3 templates | ok | 30x user <num> logged in from <ip> \| 15x payment <num> failed: timeout after <num> ms \| 5x cache miss for key product:<num> |
| 4 | API | contagens 30 / 15 / 5 | ok | 30 / 15 / 5 |
| 5 | API | severidades info / error / warn | ok | info error warn |
| 6 | API | template mascara números e IP | ok | user <num> logged in from <ip> |
| 7 | API | exemplo mascara o IP | ok | user <num> logged in from <ip> |
| 8 | API | shares somam 1 | ok |  |
| 9 | API | filtro severity=error | ok | 1 |
| 10 | API | filtro de texto q=cache | ok | 1 |
| 11 | API | range inválido (2y) recusado com 400 | ok |  |
| 12 | Tela | Log patterns: renderiza sem erro de tela | ok | 765 chars, em /log-patterns |
| 13 | Tela | Log patterns: mostra os dados enviados | ok | logged in, cache miss |
| 14 | UX | Log patterns [dark]: sem erros no console | ok |  |
| 15 | UX | Log patterns [dark]: sem chamadas de API falhando | ok |  |
| 16 | UX | Log patterns [dark]: utilizável em < 5 s | ok | 0.8 s, dados em 3.4 s |
| 17 | UX | Log patterns [light]: sem erros no console | ok |  |
| 18 | UX | Log patterns [light]: sem chamadas de API falhando | ok |  |
| 19 | UX | Log patterns [light]: utilizável em < 5 s | ok | 0.4 s, dados em 2.9 s |
| 20 | UX | Log patterns [mobile]: sem erros no console | ok |  |
| 21 | UX | Log patterns [mobile]: sem chamadas de API falhando | ok |  |
| 22 | UX | Log patterns [mobile]: utilizável em < 5 s | ok | 0.5 s, dados em 3.0 s |
| 23 | UX | Log patterns [390px]: sem rolagem horizontal | ok | 0px |
| 24 | Tela | Log pattern detail: renderiza sem erro de tela | ok | 863 chars, em /log-patterns/08ef8b66e857e827 |
| 25 | Tela | Log pattern detail: mostra os dados enviados | ok | payment, Template |
| 26 | UX | Log pattern detail [dark]: sem erros no console | ok |  |
| 27 | UX | Log pattern detail [dark]: sem chamadas de API falhando | ok |  |
| 28 | UX | Log pattern detail [dark]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 29 | UX | Log pattern detail [light]: sem erros no console | ok |  |
| 30 | UX | Log pattern detail [light]: sem chamadas de API falhando | ok |  |
| 31 | UX | Log pattern detail [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 32 | UX | Log pattern detail [mobile]: sem erros no console | ok |  |
| 33 | UX | Log pattern detail [mobile]: sem chamadas de API falhando | ok |  |
| 34 | UX | Log pattern detail [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 35 | UX | Log pattern detail [390px]: sem rolagem horizontal | ok | 0px |
| 36 | UX | Log patterns sem dados: estado vazio explicado | ok | LOGS Log patterns Log lines grouped into templates per service, with new and surging templates and their cost. qa-vazio Past 15 minutes PATTERNS 0 in 0 services |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/log-patterns?range=15m` | desktop, tema escuro | 0.8 s | 3.4 s | sim | 0 | 0 | - |
| `/log-patterns?range=15m` | desktop, tema claro | 0.4 s | 2.9 s | sim | 0 | 0 | - |
| `/log-patterns?range=15m` | celular 390 px | 0.5 s | 3.0 s | sim | 0 | 0 | 0 px |
| `/log-patterns/08ef8b66e857e827?range=15m` | desktop, tema escuro | 0.5 s | 0.5 s | sim | 0 | 0 | - |
| `/log-patterns/08ef8b66e857e827?range=15m` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/log-patterns/08ef8b66e857e827?range=15m` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Os 3 templates do serviço com contagens: [results/01-log-patterns-tabela.png](results/01-log-patterns-tabela.png)

  ![Os 3 templates do serviço com contagens](results/01-log-patterns-tabela.png)
- KPIs de Log patterns: [results/02-log-patterns-kpis.png](results/02-log-patterns-kpis.png)

  ![KPIs de Log patterns](results/02-log-patterns-kpis.png)
- Os 3 templates do serviço com contagens (tema claro): [results/03-log-patterns-tabela-light.png](results/03-log-patterns-tabela-light.png)

  ![Os 3 templates do serviço com contagens (tema claro)](results/03-log-patterns-tabela-light.png)
- Os 3 templates do serviço com contagens (celular 390 px): [results/04-log-patterns-tabela-mobile.png](results/04-log-patterns-tabela-mobile.png)

  ![Os 3 templates do serviço com contagens (celular 390 px)](results/04-log-patterns-tabela-mobile.png)
- Template do padrão de pagamento: [results/05-log-pattern-template.png](results/05-log-pattern-template.png)

  ![Template do padrão de pagamento](results/05-log-pattern-template.png)
- Exemplo mascarado: [results/06-log-pattern-exemplo.png](results/06-log-pattern-exemplo.png)

  ![Exemplo mascarado](results/06-log-pattern-exemplo.png)
- Template do padrão de pagamento (tema claro): [results/07-log-pattern-template-light.png](results/07-log-pattern-template-light.png)

  ![Template do padrão de pagamento (tema claro)](results/07-log-pattern-template-light.png)
- Template do padrão de pagamento (celular 390 px): [results/08-log-pattern-template-mobile.png](results/08-log-pattern-template-mobile.png)

  ![Template do padrão de pagamento (celular 390 px)](results/08-log-pattern-template-mobile.png)
- Estado vazio: [results/09-log-patterns-vazio.png](results/09-log-patterns-vazio.png)

  ![Estado vazio](results/09-log-patterns-vazio.png)
- Saída completa: [results/result.json](results/result.json)
