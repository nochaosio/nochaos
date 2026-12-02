# Alerts (regras, disparo, histórico)

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:39 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/alerts/test.mjs` (na raiz do repositório).

**Veredito: FALHOU** | 78 verificações ok, 1 falhas, 0 ressalvas de UX | 182 s

## Objetivo

Verificar que regras de alerta de cada tipo (APM, métricas, logs, eventos) calculam no preview exatamente o valor dos dados enviados, disparam, recuperam após edição, registram histórico, aparecem no resumo e na tela, e se existe algum canal de notificação.

## Pré-condições

1. Conta `e2e-tests` (limite 30 regras)
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 40 requisições (10 erro), 6 logs ERROR com o marcador, gauge 70/80/90 e 3 eventos
2. Preview de cada regra até igualar o valor esperado
3. Validações: comparação `!=`, janela 5 s, PromQL quebrado
4. Criar as 4 regras; esperar disparar (até 4 min)
5. Resumo `/api/alerts/summary`
6. Editar a regra APM para limiar 0,9 e esperar recuperar; histórico
7. Procurar canais de notificação (`/api/notification-channels`)
8. Telas `/alerts`, `/alerts/<id>`, `/alerts/<id>/edit`, `/alerts/new` (preencher e "Test against current data")
9. Excluir as regras

## Entrada (valores exatos)

- APM: `qa-al-<RUN>` error_rate > 0,1 em 15 min (dados: 25 %)
- Métricas: `max(max_over_time(qa_al_queue_<RUN>[10m])) > 85` (dados: 90)
- Logs: `"qa-al-<RUN>" AND "payment failed"` > 5 (dados: 6)
- Eventos: `event_type=qa.al.<RUN>.checkout_failed` > 2 (dados: 3)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. preview 0,25 / 90 / 6 / 3
2. validações 400
3. 4 regras firing
4. resumo lista as 4
5. APM recupera após limiar 0,9 e histórico tem ->firing e firing->ok
6. tela mostra as regras e o estado
7. canal de notificação: não existe (B13 conhecido)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | logs aceitos | ok |  |
| 4 | API | métrica aceita | ok |  |
| 5 | API | eventos aceitos | ok |  |
| 6 | API | preview apm = 0.25 | ok | 0.25  |
| 7 | API | preview metrics = 90 | ok | 90  |
| 8 | API | preview logs = 6 | ok | 6  |
| 9 | API | preview events = 3 | ok | 3  |
| 10 | API | comparação != recusada | ok |  |
| 11 | API | janela de 5 s recusada | ok |  |
| 12 | API | PromQL quebrado reporta erro | ok | HTTP 200 |
| 13 | API | criar regra apm | ok | HTTP 201  |
| 14 | API | criar regra metrics | ok | HTTP 201  |
| 15 | API | criar regra logs | ok | HTTP 201  |
| 16 | API | criar regra events | ok | HTTP 201  |
| 17 | API | regra apm dispara | ok | firing |
| 18 | API | regra metrics dispara | ok | firing |
| 19 | API | regra logs dispara | ok | firing |
| 20 | API | regra events dispara | ok | firing |
| 21 | API | resumo lista as 4 disparando | ok |  |
| 22 | Tela | Alerts (lista): renderiza sem erro de tela | ok | 968 chars, em /alerts |
| 23 | Tela | Alerts (lista): mostra os dados enviados | ok | qa-qa-al-q6aed13a9 queue, qa-qa-al-q6aed13a9 logs |
| 24 | UX | Alerts (lista) [dark]: sem erros no console | ok |  |
| 25 | UX | Alerts (lista) [dark]: sem chamadas de API falhando | ok |  |
| 26 | UX | Alerts (lista) [dark]: utilizável em < 5 s | ok | 0.5 s, dados em 0.6 s |
| 27 | UX | Alerts (lista) [light]: sem erros no console | ok |  |
| 28 | UX | Alerts (lista) [light]: sem chamadas de API falhando | ok |  |
| 29 | UX | Alerts (lista) [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 30 | UX | Alerts (lista) [mobile]: sem erros no console | ok |  |
| 31 | UX | Alerts (lista) [mobile]: sem chamadas de API falhando | ok |  |
| 32 | UX | Alerts (lista) [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 33 | UX | Alerts (lista) [390px]: sem rolagem horizontal | ok | 0px |
| 34 | Tela | Alert detail: renderiza sem erro de tela | ok | 428 chars, em /alerts/80587d30-4044-44d5-a417-bd62dae2a175 |
| 35 | Tela | Alert detail: mostra os dados enviados | ok | qa-qa-al-q6aed13a9 queue, /firing/i |
| 36 | UX | Alert detail [dark]: sem erros no console | ok |  |
| 37 | UX | Alert detail [dark]: sem chamadas de API falhando | ok |  |
| 38 | UX | Alert detail [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 39 | UX | Alert detail [light]: sem erros no console | ok |  |
| 40 | UX | Alert detail [light]: sem chamadas de API falhando | ok |  |
| 41 | UX | Alert detail [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 42 | UX | Alert detail [mobile]: sem erros no console | ok |  |
| 43 | UX | Alert detail [mobile]: sem chamadas de API falhando | ok |  |
| 44 | UX | Alert detail [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 45 | UX | Alert detail [390px]: sem rolagem horizontal | ok | 0px |
| 46 | API | editar limiar APM para 0,9 | ok |  |
| 47 | API | regra editada recupera | ok |  |
| 48 | API | histórico: ->firing e firing->ok | ok | firing->ok ok->firing |
| 49 | Tela | Alert detail (histórico): renderiza sem erro de tela | ok | 434 chars, em /alerts/69644389-f632-403c-a2b3-69a2306c128f |
| 50 | Tela | Alert detail (histórico): mostra os dados enviados | ok | /ok/i |
| 51 | UX | Alert detail (histórico) [dark]: sem erros no console | ok |  |
| 52 | UX | Alert detail (histórico) [dark]: sem chamadas de API falhando | ok |  |
| 53 | UX | Alert detail (histórico) [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 54 | Tela | Alert editor (editar): renderiza sem erro de tela | ok | 4035 chars, em /alerts/69644389-f632-403c-a2b3-69a2306c128f/edit |
| 55 | Tela | Alert editor (editar): mostra os dados enviados | ok | qa-qa-al-q6aed13a9 error rate |
| 56 | UX | Alert editor (editar) [dark]: sem erros no console | ok |  |
| 57 | UX | Alert editor (editar) [dark]: sem chamadas de API falhando | ok |  |
| 58 | UX | Alert editor (editar) [dark]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 59 | UX | Alert editor (editar) [mobile]: sem erros no console | ok |  |
| 60 | UX | Alert editor (editar) [mobile]: sem chamadas de API falhando | ok |  |
| 61 | UX | Alert editor (editar) [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 62 | UX | Alert editor (editar) [390px]: sem rolagem horizontal | ok | 0px |
| 63 | Tela | Novo alerta: renderiza sem erro de tela | ok | 3952 chars, em /alerts/new |
| 64 | UX | Novo alerta [dark]: sem erros no console | ok |  |
| 65 | UX | Novo alerta [dark]: sem chamadas de API falhando | ok |  |
| 66 | UX | Novo alerta [dark]: utilizável em < 5 s | ok | 0.3 s |
| 67 | UX | Novo alerta [light]: sem erros no console | ok |  |
| 68 | UX | Novo alerta [light]: sem chamadas de API falhando | ok |  |
| 69 | UX | Novo alerta [light]: utilizável em < 5 s | ok | 0.3 s |
| 70 | UX | Novo alerta [mobile]: sem erros no console | ok |  |
| 71 | UX | Novo alerta [mobile]: sem chamadas de API falhando | ok |  |
| 72 | UX | Novo alerta [mobile]: utilizável em < 5 s | ok | 0.3 s |
| 73 | UX | Novo alerta [390px]: sem rolagem horizontal | ok | 0px |
| 74 | API | canais de notificação existem (e-mail/webhook/Slack) | **falhou** | GET /api/notification-channels HTTP 404 |
| 75 | API | excluir regra apm | ok |  |
| 76 | API | excluir regra metrics | ok |  |
| 77 | API | excluir regra logs | ok |  |
| 78 | API | excluir regra events | ok |  |
| 79 | UX | Alerts (estado): estado vazio explicado | ok | ALERTING Alerts Rules over your traces, metrics, logs and events, evaluated every 30 seconds. 2 of 30 rules on the Pro plan. New alert FIRING 0 PENDING 0 OK 2 N |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/alerts` | desktop, tema escuro | 0.5 s | 0.6 s | sim | 0 | 0 | - |
| `/alerts` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/alerts` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |
| `/alerts/80587d30-4044-44d5-a417-bd62dae2a175` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/alerts/80587d30-4044-44d5-a417-bd62dae2a175` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/alerts/80587d30-4044-44d5-a417-bd62dae2a175` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |
| `/alerts/69644389-f632-403c-a2b3-69a2306c128f` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/alerts/69644389-f632-403c-a2b3-69a2306c128f/edit` | desktop, tema escuro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/alerts/69644389-f632-403c-a2b3-69a2306c128f/edit` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |
| `/alerts/new` | desktop, tema escuro | 0.3 s | - | sim | 0 | 0 | - |
| `/alerts/new` | desktop, tema claro | 0.3 s | - | sim | 0 | 0 | - |
| `/alerts/new` | celular 390 px | 0.3 s | - | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[crítica] Alertas não notificam ninguém: não há canal (e-mail, webhook, Slack)** (já conhecido: B13). GET /api/notification-channels = HTTP 404; o editor diz "Alerts show up in the platform".
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../FINDINGS.md).

## Veredito

**FALHOU**

## Evidências

- As 4 regras do run disparando: [results/01-alerts-lista.png](results/01-alerts-lista.png)

  ![As 4 regras do run disparando](results/01-alerts-lista.png)
- As 4 regras do run disparando (tema claro): [results/02-alerts-lista-light.png](results/02-alerts-lista-light.png)

  ![As 4 regras do run disparando (tema claro)](results/02-alerts-lista-light.png)
- As 4 regras do run disparando (celular 390 px): [results/03-alerts-lista-mobile.png](results/03-alerts-lista-mobile.png)

  ![As 4 regras do run disparando (celular 390 px)](results/03-alerts-lista-mobile.png)
- Valor atual 90 > limiar 85: [results/04-alert-detalhe-kpis.png](results/04-alert-detalhe-kpis.png)

  ![Valor atual 90 > limiar 85](results/04-alert-detalhe-kpis.png)
- Valor atual 90 > limiar 85 (tema claro): [results/05-alert-detalhe-kpis-light.png](results/05-alert-detalhe-kpis-light.png)

  ![Valor atual 90 > limiar 85 (tema claro)](results/05-alert-detalhe-kpis-light.png)
- Valor atual 90 > limiar 85 (celular 390 px): [results/06-alert-detalhe-kpis-mobile.png](results/06-alert-detalhe-kpis-mobile.png)

  ![Valor atual 90 > limiar 85 (celular 390 px)](results/06-alert-detalhe-kpis-mobile.png)
- Histórico firing -> ok: [results/07-alert-historico.png](results/07-alert-historico.png)

  ![Histórico firing -> ok](results/07-alert-historico.png)
- Editor da regra APM: [results/08-alert-editor.png](results/08-alert-editor.png)

  ![Editor da regra APM](results/08-alert-editor.png)
- Editor da regra APM (celular 390 px): [results/09-alert-editor-mobile.png](results/09-alert-editor-mobile.png)

  ![Editor da regra APM (celular 390 px)](results/09-alert-editor-mobile.png)
- Formulário de novo alerta: [results/10-alert-new.png](results/10-alert-new.png)

  ![Formulário de novo alerta](results/10-alert-new.png)
- Formulário de novo alerta (tema claro): [results/11-alert-new-light.png](results/11-alert-new-light.png)

  ![Formulário de novo alerta (tema claro)](results/11-alert-new-light.png)
- Formulário de novo alerta (celular 390 px): [results/12-alert-new-mobile.png](results/12-alert-new-mobile.png)

  ![Formulário de novo alerta (celular 390 px)](results/12-alert-new-mobile.png)
- Saída completa: [results/result.json](results/result.json)
