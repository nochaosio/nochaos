# Overview: filtros de ambiente e de período

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:49 UTC (run `s6af134ae002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/overview/04-filtros-de-ambiente-e-periodo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 20 verificações ok, 0 falhas, 0 ressalvas de UX | 81 s

## Objetivo

Como no Datadog/New Relic, o filtro de ambiente e o seletor de período ficam na URL (link compartilhável), mudam o que é contado e um ambiente sem dados diz isso em vez de mostrar zeros soltos.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 20 requisições `bff -> agenda`
2. Abrir `/?range=15m` (todos os ambientes)
3. Abrir o seletor "Environment" e escolher `qa-scn`
4. Conferir URL, rótulo do seletor e Active services contra a API do ambiente
5. Abrir o seletor "Time range" e escolher "Past 1 hour"
6. Abrir `/?env=qa-vazio&range=15m`

## Entrada (valores exatos)

- `qa-s-<RUN>-agenda`: 20 x `GET /horarios`, 25 ms, sem erro
- Ambiente inexistente para o vazio: `qa-vazio`

`<RUN>` nesta execução: `s6af134ae002`.

## Resultado esperado

1. Depois de escolher qa-scn: URL com `env=qa-scn`, seletor "Environment: qa-scn", Active services = API do ambiente
2. Depois de "Past 1 hour": URL com `range=1h` e seletor "Past 1 hour"
3. `qa-vazio`: "No services reporting in this range" na faixa e na tabela

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | UX | abrir /: utilizável em < 5 s | ok | 2.9 s |
| 4 | Tela | seletor começa em "All environments" | ok | Environment: All environments |
| 5 | Tela | clicar em "Environment" | ok |  |
| 6 | Tela | clicar em "qa-scn" | ok |  |
| 7 | Tela | URL contém /env=qa-scn/ | ok | /?range=15m&theme=kanagawa&env=qa-scn |
| 8 | Tela | seletor passa a mostrar qa-scn | ok | Environment: qa-scn |
| 9 | Tela | Active services igual à API do ambiente qa-scn | ok | tela 17 / API 17 |
| 10 | Tela | clicar em "Time range" | ok |  |
| 11 | Tela | clicar em "Past 1 hour" | ok |  |
| 12 | Tela | URL contém /range=1h/ | ok | /?range=1h&theme=kanagawa&env=qa-scn |
| 13 | Tela | o ambiente continua na URL depois de trocar o período | ok | /?range=1h&theme=kanagawa&env=qa-scn |
| 14 | Tela | seletor de período mostra "Past 1 hour" | ok | Time range: Past 1 hour |
| 15 | UX | abrir /: utilizável em < 5 s | ok | 1.8 s |
| 16 | Tela | ambiente sem dados explica o vazio | ok |  |
| 17 | Tela | ambiente sem dados: Active services 0 | ok | {"Throughput":"0","Error rate":"0%","Latency p95":"—","Apdex (T = 500 ms)":"—","Active services":"0"} |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Filtros aplicados: qa-scn, última hora: [results/01-filtros.png](results/01-filtros.png)

  ![Filtros aplicados: qa-scn, última hora](results/01-filtros.png)
- Ambiente sem dados: [results/02-vazio.png](results/02-vazio.png)

  ![Ambiente sem dados](results/02-vazio.png)
- Saída completa: [results/result.json](results/result.json)
