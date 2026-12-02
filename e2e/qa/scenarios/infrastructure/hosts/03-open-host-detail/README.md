# Infrastructure > Hosts: abrir o detalhe de um host

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:03 UTC (run `s6af1380f003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/hosts/03-abrir-detalhe-do-host/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 20 s

## Objetivo

Do inventário para o host: clicar na linha leva aos gráficos de CPU, memória, load, rede e disco e aos filesystems, como o host dashboard do Datadog ou o Host view do New Relic.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar hostmetrics do host `app`
2. Abrir Infrastructure > Hosts (range 15m) e filtrar pelo host
3. Clicar na linha
4. Conferir URL, título, os 5 gráficos e a tabela de filesystems
5. Clicar em "Hosts" na trilha

## Entrada (valores exatos)

- `qa-s-<RUN>-app`: CPU 0,25, memória 0,6, disco `/` 0,42 (ext4, 100 GB) e `/data` 0,30 (xfs, 100 GB)

`<RUN>` nesta execução: `s6af1380f003`.

## Resultado esperado

1. URL `/infrastructure/hosts/qa-s-<RUN>-app` mantendo `range=15m`
2. Cartões CPU utilization, Memory utilization, Load average, Network desenhados; Disk I/O (não enviado) com "No data in this time range"
3. Filesystems: `/` ext4 93.1 GB 42%, `/data` xfs 93.1 GB 30% (100e9 bytes em base 1024)
4. Trilha "Hosts" volta para a lista

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas de 1 host(s) aceitas (HTTP 200) | ok | 200 |
| 3 | API | API: 2 filesystems, / 0,42 e /data 0,30, 100 GB cada | ok | [{"mountpoint":"/","type":"ext4","utilization":0.42,"size":100000000000},{"mountpoint":"/data","type":"xfs","utilization":0.3,"size":100000000000}] |
| 4 | API | API: séries de CPU por estado e de memória | ok | 2 / 1 |
| 5 | UX | abrir /infrastructure/hosts: utilizável em < 5 s | ok | 2.8 s |
| 6 | Tela | digitar "qa-s-s6af1380f003-app" em "Filter by host" | ok |  |
| 7 | Tela | abrir a linha "qa-s-s6af1380f003-app" | ok |  |
| 8 | Tela | URL do detalhe com o nome do host | ok | /infrastructure/hosts/qa-s-s6af1380f003-app?range=15m |
| 9 | Tela | o range escolhido (15m) segue para o detalhe | ok | /infrastructure/hosts/qa-s-s6af1380f003-app?range=15m |
| 10 | Tela | tela mostra qa-s-s6af1380f003-app, CPU utilization, Memory utilization, Load average, Network, Disk I/O, Filesystems | ok |  |
| 11 | Tela | gráficos de CPU, memória, load e rede desenhados (canvas, sem "No data") | ok | [["CPU utilization",true,false],["Memory utilization",true,false],["Load average",true,false],["Network",true,false],["Disk I/O",false,true]] |
| 12 | Tela | Disk I/O sem métrica enviada: diz "No data in this time range" | ok | ["Disk I/O",false,true] |
| 13 | Tela | filesystem /: ext4, 93.1 GB, 42% | ok | / \| ext4 \| 93.1 GB \| 42% |
| 14 | Tela | filesystem /data: xfs, 93.1 GB, 30% | ok | /data \| xfs \| 93.1 GB \| 30% |
| 15 | Tela | clicar em "Hosts" na trilha | ok |  |
| 16 | Tela | trilha volta para /infrastructure/hosts | ok | /infrastructure/hosts |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Filesystems do host: [results/01-filesystems.png](results/01-filesystems.png)

  ![Filesystems do host](results/01-filesystems.png)
- CPU por estado: [results/02-cpu.png](results/02-cpu.png)

  ![CPU por estado](results/02-cpu.png)
- Saída completa: [results/result.json](results/result.json)
