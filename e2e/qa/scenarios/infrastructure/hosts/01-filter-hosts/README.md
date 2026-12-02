# Infrastructure > Hosts: filtrar hosts por nome e por sistema operacional

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:03 UTC (run `s6af13800001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/hosts/01-filtrar-hosts/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 20 verificações ok, 0 falhas, 2 ressalvas de UX | 19 s

## Objetivo

Quem tem uma frota grande acha um servidor digitando parte do nome ou do SO; a lista e os KPIs reagem ao filtro e um filtro sem resultado diz isso (como no Datadog Infrastructure List).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar hostmetrics de `web` (linux) e `db` (windows)
2. Abrir Infrastructure > Hosts
3. Digitar `<RUN>` no filtro
4. Digitar o nome completo do `db`
5. Digitar `windows`
6. Digitar `zzz-<RUN>`

## Entrada (valores exatos)

- `qa-s-<RUN>-web`: linux, CPU 0,25, memória 0,6, disco 0,42
- `qa-s-<RUN>-db`: windows, CPU 0,40, memória 0,5, disco 0,42

`<RUN>` nesta execução: `s6af13800001`.

## Resultado esperado

1. Com `<RUN>`: 2 linhas e KPI "Hosts reporting" 2 / 2
2. Com o nome do db: 1 linha, KPI 1 / 1, web some
3. Com `windows`: db aparece, web não
4. Com `zzz-<RUN>`: nenhuma linha e uma mensagem explicando o vazio

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas de 2 host(s) aceitas (HTTP 200) | ok | 200,200 |
| 3 | API | API: os 2 hosts listados, db com os windows | ok | linux / windows |
| 4 | UX | abrir /infrastructure/hosts: utilizável em < 5 s | ressalva | 5.0 s |
| 5 | Tela | digitar "qa-s-s6af13800001" em "Filter by host" | ok |  |
| 6 | Tela | tela mostra qa-s-s6af13800001-web, qa-s-s6af13800001-db | ok |  |
| 7 | Tela | filtro pelo RUN: 2 linhas | ok | 2 linhas |
| 8 | Tela | KPI "Hosts reporting" = 2 / 2 com o filtro | ok | 2 / 2 |
| 9 | Tela | digitar "qa-s-s6af13800001-db" em "Filter by host" | ok |  |
| 10 | Tela | filtro pelo nome do db: 1 linha | ok | 1 linhas |
| 11 | Tela | web some ao filtrar pelo db | ok |  |
| 12 | Tela | KPI acompanha o filtro: 1 / 1 | ok | 1 / 1 |
| 13 | Tela | KPI "Average CPU" = 40% (só o db) | ok | 40% |
| 14 | Tela | digitar "windows" em "Filter by host" | ok |  |
| 15 | Tela | filtro pelo SO: db (windows) aparece | ok |  |
| 16 | Tela | filtro pelo SO: web (linux) não aparece | ok |  |
| 17 | Tela | digitar "zzz-qa-s-s6af13800001" em "Filter by host" | ok |  |
| 18 | Tela | filtro sem resultado: nenhuma linha | ok | 0 linhas |
| 19 | UX | filtro sem resultado: mensagem explicando o vazio | ressalva | tabela fica só com o cabeçalho |
| 20 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 21 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 22 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Hosts: filtro sem resultado deixa a tabela vazia sem mensagem**. Com um filtro que não casa nenhum host, a tabela mostra só o cabeçalho; APM > Services diz "No service matches the filter". Causa: Infrastructure.jsx (Hosts) só trata `data.length === 0`, não `rows.length === 0`.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Filtro pelo RUN: os 2 hosts do cenário: [results/01-filtro-run.png](results/01-filtro-run.png)

  ![Filtro pelo RUN: os 2 hosts do cenário](results/01-filtro-run.png)
- Filtro sem resultado: [results/02-filtro-vazio.png](results/02-filtro-vazio.png)

  ![Filtro sem resultado](results/02-filtro-vazio.png)
- Saída completa: [results/result.json](results/result.json)
