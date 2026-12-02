# Frontend > Web vitals

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/frontend/web-vitals/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 9 s

## Objetivo

Verificar que a tela de Web vitals e suas APIs respondem com a estrutura esperada sobre os dados de RUM que a conta tiver (a campanha qa/rum envia visitantes reais pelo SDK e confere os números), e a experiência da tela: estados de carregando e vazio, celular, temas.

## Pré-condições

1. Conta `e2e-tests` com módulo `rum` ligado (Pro, sem replay)
2. Dados de RUM: os que qa/rum e suites/web enviam; este teste não envia

## Passos

1. `GET /api/rum/overview`, `/api/rum/vitals`, `/api/rum/pages`, `/api/rum/top?dimension=browser` em 24 h
2. Abrir `/rum?range=24h` (escuro, claro, celular)
3. Abrir `/rum?env=qa-vazio` (estado vazio)

## Entrada (valores exatos)

- Nenhuma (leitura); intervalo `24h`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. APIs 200 com números finitos
2. tela com KPIs Sessions/Page views ou estado vazio com "Install the browser SDK"
3. sem erros

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | módulo rum ligado | ok |  |
| 3 | API | /api/rum/overview responde 200 com números finitos | ok | HTTP 200 {"step_seconds":900,"sessions":5,"unique_users":0,"page_views":12,"avg_duration_ms":4374,"p95_duration_ms":5709,"error_s |
| 4 | API | /api/rum/vitals responde 200 com números finitos | ok | HTTP 200 {"step_seconds":900,"metrics":[{"name":"LCP","p50":36,"p75":91,"p95":1115.1999999999985,"rating":"good","good":12,"needs |
| 5 | API | /api/rum/pages responde 200 com números finitos | ok | HTTP 200 {"pages":[{"url":"http://127.0.0.1:42447/shop","views":1,"sessions":1,"lcp_p75":2356,"fcp_p75":2356,"ttfb_p75":9,"rating |
| 6 | API | /api/rum/top responde 200 com números finitos | ok | HTTP 200 {"dimension":"browser","rows":[{"value":"Chrome","sessions":3,"error_sessions":1,"avg_duration_ms":4741,"share":0.6},{"v |
| 7 | Tela | Web vitals: renderiza sem erro de tela | ok | 1696 chars, em /rum |
| 8 | Tela | Web vitals: mostra os dados enviados | ok | /Sessions/i, /Page views/i |
| 9 | UX | Web vitals [dark]: sem erros no console | ok |  |
| 10 | UX | Web vitals [dark]: sem chamadas de API falhando | ok |  |
| 11 | UX | Web vitals [dark]: utilizável em < 5 s | ok | 1.2 s, dados em 1.2 s |
| 12 | UX | Web vitals [light]: sem erros no console | ok |  |
| 13 | UX | Web vitals [light]: sem chamadas de API falhando | ok |  |
| 14 | UX | Web vitals [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 15 | UX | Web vitals [mobile]: sem erros no console | ok |  |
| 16 | UX | Web vitals [mobile]: sem chamadas de API falhando | ok |  |
| 17 | UX | Web vitals [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 18 | UX | Web vitals [390px]: sem rolagem horizontal | ok | 0px |
| 19 | UX | Web vitals sem dados: estado vazio explicado | ok | FRONTEND Web vitals What your visitors experience: Core Web Vitals at p75, errors and rage clicks, measured by the browser SDK and rated against Google's thresh |

Observações da execução:

- RUM nas últimas 24 h: {"step_seconds":900,"sessions":5,"unique_users":0,"page_views":12,"avg_duration_ms":4374,"p95_duration_ms":5709,"error_sessions":1,"error_rate":0.2,"rage_sessions":0,"dead_click_sessions":0,"active_no

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/rum?range=24h` | desktop, tema escuro | 1.2 s | 1.2 s | sim | 0 | 0 | - |
| `/rum?range=24h` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/rum?range=24h` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- KPIs de RUM em 24 h: [results/01-rum-kpis.png](results/01-rum-kpis.png)

  ![KPIs de RUM em 24 h](results/01-rum-kpis.png)
- LCP/INP/FCP/TTFB p75: [results/02-rum-loading.png](results/02-rum-loading.png)

  ![LCP/INP/FCP/TTFB p75](results/02-rum-loading.png)
- Páginas: [results/03-rum-paginas.png](results/03-rum-paginas.png)

  ![Páginas](results/03-rum-paginas.png)
- KPIs de RUM em 24 h (tema claro): [results/04-rum-kpis-light.png](results/04-rum-kpis-light.png)

  ![KPIs de RUM em 24 h (tema claro)](results/04-rum-kpis-light.png)
- KPIs de RUM em 24 h (celular 390 px): [results/05-rum-kpis-mobile.png](results/05-rum-kpis-mobile.png)

  ![KPIs de RUM em 24 h (celular 390 px)](results/05-rum-kpis-mobile.png)
- Estado vazio com chamada para instalar o SDK: [results/06-rum-estado-vazio.png](results/06-rum-estado-vazio.png)

  ![Estado vazio com chamada para instalar o SDK](results/06-rum-estado-vazio.png)
- Saída completa: [results/result.json](results/result.json)
