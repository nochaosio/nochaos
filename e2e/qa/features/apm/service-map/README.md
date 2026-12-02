# APM > Service map

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:40 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/apm/service-map/test.mjs` (na raiz do repositório).

**Veredito: FALHOU** | 25 verificações ok, 1 falhas, 0 ressalvas de UX | 253 s

## Objetivo

Verificar que o mapa de serviços desenha a aresta web -> api (e o banco) e que o grafo de chamadas conta exatamente as chamadas e erros pareados CLIENT/SERVER.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 50 requisições `web -> api` (8 com erro) com span de banco PostgreSQL, com horários de 4 min atrás até agora
2. Controle: 20 requisições `qa-map2-<RUN>-web -> -api` com horário atual
3. Consultar `GET /api/servicemap?range=1h` até web e api aparecerem
4. Consultar `GET /api/servicegraph?range=15m` e a aresta web -> api
5. Consultar `GET /api/servicegraph/edge` (detalhe da aresta)
6. Abrir `/service-map` (escuro, claro, celular) e recortar o mapa
7. Abrir `/service-map?env=qa-vazio` para o estado vazio

## Entrada (valores exatos)

- `qa-map-<RUN>-web` -> `qa-map-<RUN>-api`, 50 x `GET /api/orders`, 8 com HTTP 500, 30 ms, de 4 min atrás em diante
- Cada requisição: CLIENT no web, SERVER no api, CLIENT `SELECT orders` (db.system.name=postgresql)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Mapa com web e api
2. Aresta web -> api com 50 chamadas e 8 erros
3. Detalhe da aresta HTTP 200
4. Tela mostra o nome do api; estado vazio explicado

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão controle (horário atual) aceita (HTTP 200) | ok | 200,200 |
| 4 | API | servicemap: web e api presentes (spans de 4 min atrás) | **falhou** | ausentes após 4 min; 21 arestas no mapa |
| 5 | API | servicemap: controle com horário atual presente | ok | presente |
| 6 | API | servicegraph: aresta web -> api com 50 chamadas | ok | 50 de 50 |
| 7 | API | servicegraph: 8 erros na aresta | ok | 8 de 8 |
| 8 | API | detalhe da aresta responde | ok | HTTP 200 {"connection_type":"","points":[{"t":1793921700,"calls":24,"errors":0,"rps":0.4,"error_rate":0,"client_p95_ms":48.75,"se |
| 9 | Tela | Service map: renderiza sem erro de tela | ok | 2309 chars, em /service-map |
| 10 | Tela | Service map: mostra os dados enviados | ok | /Service map/i |
| 11 | UX | Service map [dark]: sem erros no console | ok |  |
| 12 | UX | Service map [dark]: sem chamadas de API falhando | ok |  |
| 13 | UX | Service map [dark]: utilizável em < 5 s | ok | 1.1 s, dados em 1.1 s |
| 14 | UX | Service map [light]: sem erros no console | ok |  |
| 15 | UX | Service map [light]: sem chamadas de API falhando | ok |  |
| 16 | UX | Service map [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 17 | UX | Service map [mobile]: sem erros no console | ok |  |
| 18 | UX | Service map [mobile]: sem chamadas de API falhando | ok |  |
| 19 | UX | Service map [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 20 | UX | Service map [390px]: sem rolagem horizontal | ok | 0px |
| 21 | Tela | Service map focado no api: renderiza sem erro de tela | ok | 662 chars, em /service-map |
| 22 | Tela | Service map focado no api: mostra os dados enviados | ok | qa-map-q6aed13a9-api |
| 23 | UX | Service map focado no api [dark]: sem erros no console | ok |  |
| 24 | UX | Service map focado no api [dark]: sem chamadas de API falhando | ok |  |
| 25 | UX | Service map focado no api [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 26 | UX | Service map sem dados: estado vazio explicado | ok | APM Service map Calls between services, databases and external peers, paired from client and server spans. Callers on the left, callees on the right. qa-vazio P |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/service-map?range=15m` | desktop, tema escuro | 1.1 s | 1.1 s | sim | 0 | 0 | - |
| `/service-map?range=15m` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/service-map?range=15m` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |
| `/service-map?range=15m&service=qa-map-q6aed13a9-api` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |

### Defeitos encontrados neste teste

- **[média] Service map (/api/servicemap, dependências do Jaeger) ignora spans que chegam com horário de mais de ~1 min atrás**. Spans com timestamp de 4 min atrás aparecem em Services, Traces e no grafo de chamadas (/api/servicegraph), mas nunca viram aresta no mapa; o mesmo tráfego com horário atual aparece. Exportação atrasada (batch, retentativa do collector, backlog do Kafka depois de uma queda) some do mapa.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**FALHOU**

## Evidências

- KPIs do mapa (serviços, requisições, taxa de erro): [results/01-service-map-kpis.png](results/01-service-map-kpis.png)

  ![KPIs do mapa (serviços, requisições, taxa de erro)](results/01-service-map-kpis.png)
- Mapa de dependências: [results/02-service-map-grafo.png](results/02-service-map-grafo.png)

  ![Mapa de dependências](results/02-service-map-grafo.png)
- KPIs do mapa (serviços, requisições, taxa de erro) (tema claro): [results/03-service-map-kpis-light.png](results/03-service-map-kpis-light.png)

  ![KPIs do mapa (serviços, requisições, taxa de erro) (tema claro)](results/03-service-map-kpis-light.png)
- KPIs do mapa (serviços, requisições, taxa de erro) (celular 390 px): [results/04-service-map-kpis-mobile.png](results/04-service-map-kpis-mobile.png)

  ![KPIs do mapa (serviços, requisições, taxa de erro) (celular 390 px)](results/04-service-map-kpis-mobile.png)
- Mapa focado em qa-map-q6aed13a9-api: [results/05-service-map-api.png](results/05-service-map-api.png)

  ![Mapa focado em qa-map-q6aed13a9-api](results/05-service-map-api.png)
- Estado vazio do mapa: [results/06-service-map-vazio.png](results/06-service-map-vazio.png)

  ![Estado vazio do mapa](results/06-service-map-vazio.png)
- Saída completa: [results/result.json](results/result.json)
