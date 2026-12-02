# Frontend > Web vitals: LCP p75 por página bate com o medido no navegador

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:13 UTC (run `s6af13a47002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/web-vitals/01-lcp-p75-por-pagina/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 37 s

## Objetivo

Quem cuida de performance web olha o p75 de LCP por página (como no CrUX/Datadog RUM): o número precisa ser o percentil 75 das visitas reais, com a classificação do Google, e a página lenta precisa aparecer primeiro.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado
2. Chave no ambiente `qa-scn` usada no snippet do navegador (Get started > Browser)
3. Site local em 127.0.0.1 com o script `/sdk/nochaos.js`

## Passos

1. Servir `/lento-<RUN>` (imagem principal atrasada pelo servidor) e `/rapido-<RUN>` (só texto)
2. 4 visitantes em `/lento-<RUN>` com atrasos 600 / 1500 / 2600 / 4300 ms; 2 visitantes em `/rapido-<RUN>`
3. Conferir na API (`/api/rum/pages?attr.run=<RUN>`) o lcp_p75 = percentile_cont(0,75) dos LCP medidos
4. Abrir Frontend > Web vitals (ambiente qa-scn, 15 min)
5. Conferir as linhas das duas páginas na tabela Pages

## Entrada (valores exatos)

- `/lento-<RUN>`: imagem 1200x560 que o servidor segura 600, 1500, 2600 e 4300 ms (LCP ≈ atraso)
- `/rapido-<RUN>`: só texto (LCP = primeiro texto, < 1 s)
- Visitantes com user agent de Chrome desktop, 1280x800

`<RUN>` nesta execução: `s6af13a47002`.

## Resultado esperado

1. LCP guardado por visita = LCP do oráculo (±5 ms)
2. `/lento`: views 4, sessions 4, lcp_p75 = p75 das 4 medições, rating do p75 (needs work: entre 2,5 e 4 s)
3. `/rapido`: views 2, rating Good
4. Tela: célula LCP de cada página = valor da API formatado; `/lento` acima de `/rapido` (mais lenta primeiro)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | oráculo: LCP de /lento acompanha o atraso injetado | ok | [[600,628],[1500,1516],[2600,2628],[4300,4316]] |
| 3 | API | 6 sessões do run registradas e fechadas | ok | 6 |
| 4 | API | LCP guardado por visita = medido no navegador (±5 ms) | ok | {"guardado":[628,1516,2628,4316],"oraculo":[628,1516,2628,4316]} |
| 5 | API | API /lento: 4 views, 4 sessões, lcp_p75 = percentile_cont(0,75) = 3050 | ok | {"views":4,"sessions":4,"lcp_p75":3050,"rating":"needs-improvement"} |
| 6 | API | API /lento: rating do p75 = needs-improvement | ok | needs-improvement |
| 7 | API | API /rapido: 2 views, LCP good | ok | {"views":2,"lcp_p75":886,"rating":"good"} |
| 8 | UX | abrir /rum: utilizável em < 5 s | ok | 3.9 s |
| 9 | Tela | tela mostra Pages, /lento-s6af13a47002, /rapido-s6af13a47002 | ok |  |
| 10 | Tela | linha /lento: LCP 3.05 s, rating Needs work, 4 views, 4 sessões | ok | ["/lento-s6af13a47002 http://127.0.0.1:43479","Needs work","3.05 s","—","0.000","2 ms","3.04 s","4","4","0%"] |
| 11 | Tela | linha /rapido: LCP 886 ms, 2 views | ok | ["/rapido-s6af13a47002 http://127.0.0.1:43479","Good","886 ms","—","0.000","2 ms","881 ms","2","2","0%"] |
| 12 | Tela | página mais lenta acima da rápida ("slowest first") | ok | 0 < 5 |
| 13 | Tela | card LCP mostra o p75 da API do ambiente | ok | card "LCP 632 msp75Good Largest Contentful Paint p50 442 ms, p95 2", API 632 ms / 632 ms |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- site local: http://127.0.0.1:43479
- LCP do oráculo: {"lento":[628,1516,2628,4316],"rapido":[1040,424]}

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Tabela Pages com as duas páginas do cenário: [results/01-pages.png](results/01-pages.png)

  ![Tabela Pages com as duas páginas do cenário](results/01-pages.png)
- Cards de Core Web Vitals (p75): [results/02-cards.png](results/02-cards.png)

  ![Cards de Core Web Vitals (p75)](results/02-cards.png)
- Saída completa: [results/result.json](results/result.json)
