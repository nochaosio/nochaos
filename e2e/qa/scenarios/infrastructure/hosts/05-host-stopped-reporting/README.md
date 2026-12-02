# Infrastructure > Hosts: host que parou de reportar

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af13823005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/hosts/05-host-que-parou-de-reportar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 23 s

## Objetivo

Um servidor que caiu tem que saltar aos olhos: o produto marca "Not reporting" quando o último ponto passa de 3 min (telemetry_infra.go), põe o host no topo e o tira de "Hosts reporting", como o "no data" do Datadog.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar o host `vivo` com pontos até agora
2. Enviar o host `parado` com o ponto mais novo de 4 min atrás (4 pontos de 4 a 5,5 min)
3. Conferir `up` na API
4. Abrir Infrastructure > Hosts e filtrar por `<RUN>`
5. Ler status, ordem, "Last seen" e o KPI

## Entrada (valores exatos)

- `qa-s-<RUN>-vivo`: CPU 0,30, último ponto há 1 s
- `qa-s-<RUN>-parado`: CPU 0,50, último ponto há 240 s

`<RUN>` nesta execução: `s6af13823005`.

## Resultado esperado

1. API: vivo up=true, parado up=false
2. parado com o selo "Not reporting" e na primeira linha
3. "Last seen" do parado = "4 min ago" (ou 5, conforme o tempo do pipeline)
4. KPI "Hosts reporting" = 1 / 2

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas de 2 host(s) aceitas (HTTP 200) | ok | 200,200 |
| 3 | API | API: host parado listado com up=false | ok | up=false, último ponto há 258 s |
| 4 | API | API: last_seen do parado ~240 s atrás | ok | 258 s |
| 5 | UX | abrir /infrastructure/hosts: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | digitar "qa-s-s6af13823005" em "Filter by host" | ok |  |
| 7 | Tela | tela mostra qa-s-s6af13823005-vivo, qa-s-s6af13823005-parado, Not reporting | ok |  |
| 8 | Tela | parado: selo "Not reporting" | ok | Not reporting |
| 9 | Tela | parado: "Last seen" em minutos | ok | 4 min ago |
| 10 | Tela | vivo: Healthy, visto "just now" | ok | Healthy / just now |
| 11 | Tela | parado na primeira linha (não reportando primeiro) | ok | qa-s-s6af13823005-parado |
| 12 | Tela | KPI "Hosts reporting" = 1 / 2 | ok | 1 / 2 |
| 13 | Tela | KPI "Average CPU" conta só o host que reporta (30%) | ok | 30% |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Host parado no topo como Not reporting: [results/01-not-reporting.png](results/01-not-reporting.png)

  ![Host parado no topo como Not reporting](results/01-not-reporting.png)
- Saída completa: [results/result.json](results/result.json)
