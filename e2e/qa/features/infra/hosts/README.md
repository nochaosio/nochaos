# Infrastructure > Hosts

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/infra/hosts/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 38 verificações ok, 0 falhas, 0 ressalvas de UX | 21 s

## Objetivo

Verificar que um host enviado no formato do hostmetrics receiver aparece na lista e no detalhe com CPU, memória, disco, load, rede e filesystems exatos.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 4 pontos (a cada 30 s) de cada métrica do host
2. Consultar `GET /api/infra/hosts?range=15m` e o detalhe
3. Host inexistente e nome com injeção PromQL
4. Abrir `/infrastructure/hosts` (filtrado) e o detalhe; estado vazio

## Entrada (valores exatos)

- `host.name=qa-host-<RUN>`, `os.type=linux`
- `system.cpu.utilization`: idle 0,75, user 0,20, system 0,05
- `system.memory.utilization` used 0,6; `system.memory.usage` used 6e9, free 4e9
- `system.filesystem.utilization` / 0,42 (ext4), /data 0,9 (xfs); usage / used 42e9 free 58e9
- load 1m/5m/15m 1,5/1,2/0,9; `system.cpu.logical.count` 4
- `system.network.io` receive 1000 B/s, transmit 500 B/s

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. CPU 0,25; memória 0,6; total 10 GB; disco mais cheio 0,9; load1 1,5; 4 CPUs; rede 1000/500 B/s; os linux
2. detalhe com os 2 filesystems e / com 100 GB
3. host inexistente sem séries; injeção recusada com 400
4. tela mostra o host e /data

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas do host aceitas | ok | HTTP 200 |
| 3 | API | host listado e up | ok | {"host":"qa-host-q6aed13a9","os":"linux","environment":"qa-feat","cpu":0.25,"memory":0.6,"mem_total":10000000000,"disk":0.9,"load1":1.5,"cpus":4,"net_rx":1000," |
| 4 | API | CPU = 1 - idle = 0,25 | ok | 0.25 |
| 5 | API | memória 0,6 e total 10 GB | ok | 0.6 / 10000000000 |
| 6 | API | disco mais cheio 0,9 | ok | 0.9 |
| 7 | API | load1 1,5 e 4 CPUs | ok | 1.5 / 4 |
| 8 | API | rede 1000 B/s in, 500 B/s out | ok | 1000 / 500 |
| 9 | API | os linux | ok | linux |
| 10 | API | detalhe: 2 filesystems, /data 0,9 | ok | [{"mountpoint":"/data","type":"xfs","utilization":0.9,"size":100000000000},{"mountpoint":"/","type":"ext4","utilization":0.42,"size":100000000000}] |
| 11 | API | detalhe: / com 100 GB | ok | {"mountpoint":"/","type":"ext4","utilization":0.42,"size":100000000000} |
| 12 | API | host inexistente: 404 ou sem séries | ok | HTTP 200 |
| 13 | API | injeção PromQL no nome recusada (400) | ok |  |
| 14 | Tela | Hosts: renderiza sem erro de tela | ok | 431 chars, em /infrastructure/hosts |
| 15 | Tela | Hosts: mostra os dados enviados | ok | qa-host-q6aed13a9 |
| 16 | UX | Hosts [dark]: sem erros no console | ok |  |
| 17 | UX | Hosts [dark]: sem chamadas de API falhando | ok |  |
| 18 | UX | Hosts [dark]: utilizável em < 5 s | ok | 0.6 s, dados em 1.5 s |
| 19 | UX | Hosts [light]: sem erros no console | ok |  |
| 20 | UX | Hosts [light]: sem chamadas de API falhando | ok |  |
| 21 | UX | Hosts [light]: utilizável em < 5 s | ok | 0.3 s, dados em 1.1 s |
| 22 | UX | Hosts [mobile]: sem erros no console | ok |  |
| 23 | UX | Hosts [mobile]: sem chamadas de API falhando | ok |  |
| 24 | UX | Hosts [mobile]: utilizável em < 5 s | ok | 0.6 s, dados em 1.4 s |
| 25 | UX | Hosts [390px]: sem rolagem horizontal | ok | 0px |
| 26 | Tela | Host detail: renderiza sem erro de tela | ok | 380 chars, em /infrastructure/hosts/qa-host-q6aed13a9 |
| 27 | Tela | Host detail: mostra os dados enviados | ok | qa-host-q6aed13a9, /data |
| 28 | UX | Host detail [dark]: sem erros no console | ok |  |
| 29 | UX | Host detail [dark]: sem chamadas de API falhando | ok |  |
| 30 | UX | Host detail [dark]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 31 | UX | Host detail [light]: sem erros no console | ok |  |
| 32 | UX | Host detail [light]: sem chamadas de API falhando | ok |  |
| 33 | UX | Host detail [light]: utilizável em < 5 s | ok | 0.8 s, dados em 0.8 s |
| 34 | UX | Host detail [mobile]: sem erros no console | ok |  |
| 35 | UX | Host detail [mobile]: sem chamadas de API falhando | ok |  |
| 36 | UX | Host detail [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 37 | UX | Host detail [390px]: sem rolagem horizontal | ok | 0px |
| 38 | UX | Hosts sem dados: estado vazio explicado | ok | INFRASTRUCTURE Hosts Servers and VMs reporting through the OpenTelemetry Collector hostmetrics receiver. qa-vazio Past 15 minutes HOSTS REPORTING 0 / 0 AVERAGE  |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/infrastructure/hosts?range=15m` | desktop, tema escuro | 0.6 s | 1.5 s | sim | 0 | 0 | - |
| `/infrastructure/hosts?range=15m` | desktop, tema claro | 0.3 s | 1.1 s | sim | 0 | 0 | - |
| `/infrastructure/hosts?range=15m` | celular 390 px | 0.6 s | 1.4 s | sim | 0 | 0 | 0 px |
| `/infrastructure/hosts/qa-host-q6aed13a9?range=15m` | desktop, tema escuro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/infrastructure/hosts/qa-host-q6aed13a9?range=15m` | desktop, tema claro | 0.8 s | 0.8 s | sim | 0 | 0 | - |
| `/infrastructure/hosts/qa-host-q6aed13a9?range=15m` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Host do run com CPU, memória, disco, load e rede: [results/01-hosts-tabela.png](results/01-hosts-tabela.png)

  ![Host do run com CPU, memória, disco, load e rede](results/01-hosts-tabela.png)
- KPIs de Hosts: [results/02-hosts-kpis.png](results/02-hosts-kpis.png)

  ![KPIs de Hosts](results/02-hosts-kpis.png)
- Host do run com CPU, memória, disco, load e rede (tema claro): [results/03-hosts-tabela-light.png](results/03-hosts-tabela-light.png)

  ![Host do run com CPU, memória, disco, load e rede (tema claro)](results/03-hosts-tabela-light.png)
- Host do run com CPU, memória, disco, load e rede (celular 390 px): [results/04-hosts-tabela-mobile.png](results/04-hosts-tabela-mobile.png)

  ![Host do run com CPU, memória, disco, load e rede (celular 390 px)](results/04-hosts-tabela-mobile.png)
- Filesystems / (42 %) e /data (90 %): [results/05-host-filesystems.png](results/05-host-filesystems.png)

  ![Filesystems / (42 %) e /data (90 %)](results/05-host-filesystems.png)
- Gráfico de CPU: [results/06-host-cpu.png](results/06-host-cpu.png)

  ![Gráfico de CPU](results/06-host-cpu.png)
- Filesystems / (42 %) e /data (90 %) (tema claro): [results/07-host-filesystems-light.png](results/07-host-filesystems-light.png)

  ![Filesystems / (42 %) e /data (90 %) (tema claro)](results/07-host-filesystems-light.png)
- Filesystems / (42 %) e /data (90 %) (celular 390 px): [results/08-host-filesystems-mobile.png](results/08-host-filesystems-mobile.png)

  ![Filesystems / (42 %) e /data (90 %) (celular 390 px)](results/08-host-filesystems-mobile.png)
- Estado vazio: [results/09-hosts-vazio.png](results/09-hosts-vazio.png)

  ![Estado vazio](results/09-hosts-vazio.png)
- Saída completa: [results/result.json](results/result.json)
