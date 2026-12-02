# Reliability > SLOs

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:44 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/slos/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 57 verificações ok, 0 falhas, 0 ressalvas de UX | 60 s

## Objetivo

Verificar SLOs de disponibilidade e de latência sobre tráfego conhecido: good/bad/total, SLI, orçamento consumido, burn rates, validações, edição e exclusão, e como a tela apresenta um orçamento estourado.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`
3. Job Flink de SLI por minuto ativo

## Passos

1. Enviar 200 requisições `GET /api/cart` (10 erros, 30 com 400 ms, resto 20 ms) 3 a 2 min atrás
2. Validações: objetivo 1,5; limiar de latência 333 ms; janela de 3 dias
3. Preview até contar 200
4. Criar SLO de disponibilidade (99 %) e de latência (90 % abaixo de 250 ms)
5. Conferir status; editar objetivo para 90 %
6. Abrir `/slos`, `/slos/<id>`, `/slos/<id>/edit`, `/slos/new`
7. Excluir os dois

## Entrada (valores exatos)

- `qa-slo-<RUN>` (env qa-feat), operação `GET /api/cart`
- Disponibilidade: objetivo 0,99, janela 7 dias
- Latência: limiar 250 ms, objetivo 0,9

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. validações recusadas com 400
2. preview total 200
3. disponibilidade 200/190/10, SLI 0,95, orçamento consumido 5x (restante -4), estado breaching, tempo para esgotar 0
4. latência 170 de 200, SLI 0,85, restante -0,5
5. objetivo 0,9 -> restante 0,5
6. tela mostra os 2 SLOs e um orçamento negativo legível
7. DELETE -> 404 depois

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | objetivo 1,5 recusado | ok |  |
| 4 | API | limiar 333 ms recusado (fora dos baldes) | ok |  |
| 5 | API | janela de 3 dias recusada | ok |  |
| 6 | API | preview conta 200 | ok | 200 de 200 |
| 7 | API | criar SLO availability | ok | HTTP 201  |
| 8 | API | criar SLO latency | ok | HTTP 201  |
| 9 | API | disponibilidade: 200 / 190 / 10 | ok | 200/190/10 |
| 10 | API | disponibilidade: SLI 0,95 | ok | 0.95 |
| 11 | API | orçamento consumido 5x, restante -4 | ok | 5 / -4 |
| 12 | API | estado breaching | ok | exhausted |
| 13 | API | burn rates presentes; tempo para esgotar 0 | ok | {"1d":5,"1h":5,"2h":5,"30m":5,"3d":5,"5m":5,"6h":5,"window":5} tte 0 |
| 14 | API | latência: 170 de 200, SLI 0,85, restante -0,5 | ok | 170/200 0.85 -0.5 |
| 15 | Tela | SLOs (lista): renderiza sem erro de tela | ok | 750 chars, em /slos |
| 16 | Tela | SLOs (lista): mostra os dados enviados | ok | qa-qa-slo-q6aed13a9 availability, qa-qa-slo-q6aed13a9 latency |
| 17 | UX | SLOs (lista) [dark]: sem erros no console | ok |  |
| 18 | UX | SLOs (lista) [dark]: sem chamadas de API falhando | ok |  |
| 19 | UX | SLOs (lista) [dark]: utilizável em < 5 s | ok | 1.2 s, dados em 1.2 s |
| 20 | UX | SLOs (lista) [light]: sem erros no console | ok |  |
| 21 | UX | SLOs (lista) [light]: sem chamadas de API falhando | ok |  |
| 22 | UX | SLOs (lista) [light]: utilizável em < 5 s | ok | 1.0 s, dados em 1.1 s |
| 23 | UX | SLOs (lista) [mobile]: sem erros no console | ok |  |
| 24 | UX | SLOs (lista) [mobile]: sem chamadas de API falhando | ok |  |
| 25 | UX | SLOs (lista) [mobile]: utilizável em < 5 s | ok | 1.7 s, dados em 1.7 s |
| 26 | UX | SLOs (lista) [390px]: sem rolagem horizontal | ok | 0px |
| 27 | Tela | SLO detail (disponibilidade): renderiza sem erro de tela | ok | 2148 chars, em /slos/42384506eab2a4dc |
| 28 | Tela | SLO detail (disponibilidade): mostra os dados enviados | ok | qa-qa-slo-q6aed13a9 availability, /95/ |
| 29 | UX | SLO detail (disponibilidade) [dark]: sem erros no console | ok |  |
| 30 | UX | SLO detail (disponibilidade) [dark]: sem chamadas de API falhando | ok |  |
| 31 | UX | SLO detail (disponibilidade) [dark]: utilizável em < 5 s | ok | 1.0 s, dados em 1.0 s |
| 32 | UX | SLO detail (disponibilidade) [light]: sem erros no console | ok |  |
| 33 | UX | SLO detail (disponibilidade) [light]: sem chamadas de API falhando | ok |  |
| 34 | UX | SLO detail (disponibilidade) [light]: utilizável em < 5 s | ok | 1.0 s, dados em 1.0 s |
| 35 | UX | SLO detail (disponibilidade) [mobile]: sem erros no console | ok |  |
| 36 | UX | SLO detail (disponibilidade) [mobile]: sem chamadas de API falhando | ok |  |
| 37 | UX | SLO detail (disponibilidade) [mobile]: utilizável em < 5 s | ok | 1.2 s, dados em 1.2 s |
| 38 | UX | SLO detail (disponibilidade) [390px]: sem rolagem horizontal | ok | 0px |
| 39 | Tela | SLO editor: renderiza sem erro de tela | ok | 2202 chars, em /slos/0eed7cbf1c8662f2/edit |
| 40 | Tela | SLO editor: mostra os dados enviados | ok | qa-slo-q6aed13a9 |
| 41 | UX | SLO editor [dark]: sem erros no console | ok |  |
| 42 | UX | SLO editor [dark]: sem chamadas de API falhando | ok |  |
| 43 | UX | SLO editor [dark]: utilizável em < 5 s | ok | 2.4 s, dados em 2.4 s |
| 44 | UX | SLO editor [mobile]: sem erros no console | ok |  |
| 45 | UX | SLO editor [mobile]: sem chamadas de API falhando | ok |  |
| 46 | UX | SLO editor [mobile]: utilizável em < 5 s | ok | 2.1 s, dados em 2.1 s |
| 47 | UX | SLO editor [390px]: sem rolagem horizontal | ok | 0px |
| 48 | Tela | Novo SLO: renderiza sem erro de tela | ok | 787 chars, em /slos/new |
| 49 | UX | Novo SLO [dark]: sem erros no console | ok |  |
| 50 | UX | Novo SLO [dark]: sem chamadas de API falhando | ok |  |
| 51 | UX | Novo SLO [dark]: utilizável em < 5 s | ok | 0.7 s |
| 52 | API | editar objetivo para 0,9 (versão 2) | ok | HTTP 200 v2 |
| 53 | API | orçamento segue o novo objetivo (0,5) | ok | 0.5 |
| 54 | API | excluir SLO | ok |  |
| 55 | API | excluir SLO | ok |  |
| 56 | API | SLO excluído responde 404 | ok |  |
| 57 | UX | SLOs filtro sem resultado: estado vazio explicado | ok | RELIABILITY Service level objectives Availability and latency objectives over 7 to 30 days, with error budgets and multiwindow burn-rate alerts (Google SRE work |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)
- orçamento como aparece na tela: 99% of requests to qa-s | 0% of the 7-day window | 95% / 99% | -400% | 0%) | 99% | 99% over a rolling 7 da | 1% of requests)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/slos?range=1h` | desktop, tema escuro | 1.2 s | 1.2 s | sim | 0 | 0 | - |
| `/slos?range=1h` | desktop, tema claro | 1.0 s | 1.1 s | sim | 0 | 0 | - |
| `/slos?range=1h` | celular 390 px | 1.7 s | 1.7 s | sim | 0 | 0 | 0 px |
| `/slos/42384506eab2a4dc?range=1h` | desktop, tema escuro | 1.0 s | 1.0 s | sim | 0 | 0 | - |
| `/slos/42384506eab2a4dc?range=1h` | desktop, tema claro | 1.0 s | 1.0 s | sim | 0 | 0 | - |
| `/slos/42384506eab2a4dc?range=1h` | celular 390 px | 1.2 s | 1.2 s | sim | 0 | 0 | 0 px |
| `/slos/0eed7cbf1c8662f2/edit` | desktop, tema escuro | 2.4 s | 2.4 s | sim | 0 | 0 | - |
| `/slos/0eed7cbf1c8662f2/edit` | celular 390 px | 2.1 s | 2.1 s | sim | 0 | 0 | 0 px |
| `/slos/new` | desktop, tema escuro | 0.7 s | - | sim | 0 | 0 | - |

### Defeitos encontrados neste teste

- **[baixa] SLO: orçamento estourado aparece como porcentagem negativa grande ("-400% left")** (já conhecido: producao-prontidao "-1092% left no orçamento de SLO"). Confirmado: orçamento de -4 é mostrado como -400 %. Melhor "Orçamento esgotado (5x consumido)".
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Os 2 SLOs com SLI, orçamento e burn rate: [results/01-slos-lista.png](results/01-slos-lista.png)

  ![Os 2 SLOs com SLI, orçamento e burn rate](results/01-slos-lista.png)
- KPIs de SLOs: [results/02-slos-kpis.png](results/02-slos-kpis.png)

  ![KPIs de SLOs](results/02-slos-kpis.png)
- Os 2 SLOs com SLI, orçamento e burn rate (tema claro): [results/03-slos-lista-light.png](results/03-slos-lista-light.png)

  ![Os 2 SLOs com SLI, orçamento e burn rate (tema claro)](results/03-slos-lista-light.png)
- Os 2 SLOs com SLI, orçamento e burn rate (celular 390 px): [results/04-slos-lista-mobile.png](results/04-slos-lista-mobile.png)

  ![Os 2 SLOs com SLI, orçamento e burn rate (celular 390 px)](results/04-slos-lista-mobile.png)
- SLI 95 %, orçamento restante -400 %: [results/05-slo-detalhe-kpis.png](results/05-slo-detalhe-kpis.png)

  ![SLI 95 %, orçamento restante -400 %](results/05-slo-detalhe-kpis.png)
- Alertas multiwindow de burn rate: [results/06-slo-burn-rate.png](results/06-slo-burn-rate.png)

  ![Alertas multiwindow de burn rate](results/06-slo-burn-rate.png)
- SLI 95 %, orçamento restante -400 % (tema claro): [results/07-slo-detalhe-kpis-light.png](results/07-slo-detalhe-kpis-light.png)

  ![SLI 95 %, orçamento restante -400 % (tema claro)](results/07-slo-detalhe-kpis-light.png)
- SLI 95 %, orçamento restante -400 % (celular 390 px): [results/08-slo-detalhe-kpis-mobile.png](results/08-slo-detalhe-kpis-mobile.png)

  ![SLI 95 %, orçamento restante -400 % (celular 390 px)](results/08-slo-detalhe-kpis-mobile.png)
- Editor do SLO de latência: [results/09-slo-editor.png](results/09-slo-editor.png)

  ![Editor do SLO de latência](results/09-slo-editor.png)
- Editor do SLO de latência (celular 390 px): [results/10-slo-editor-mobile.png](results/10-slo-editor-mobile.png)

  ![Editor do SLO de latência (celular 390 px)](results/10-slo-editor-mobile.png)
- Saída completa: [results/result.json](results/result.json)
