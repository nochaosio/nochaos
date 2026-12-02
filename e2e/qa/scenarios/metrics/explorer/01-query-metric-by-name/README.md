# Metrics > Metrics explorer: consultar uma métrica pelo nome

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:50 UTC (run `s6af13504009`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/explorer/01-consultar-metrica-pelo-nome/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 14 verificações ok, 0 falhas, 0 ressalvas de UX | 20 s

## Objetivo

Quem conhece o nome da métrica digita e vê as séries dela, com a consulta na URL; o número de séries bate com o enviado.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px (no desktop é o Grafana embutido)

## Passos

1. Enviar a gauge `qa.s_<RUN>.fila.tamanho` com 2 séries (queue=emails 10..16, queue=sms 4)
2. Abrir Metrics explorer no celular
3. Digitar `qa_s_<RUN>_fila_tamanho` e Enter
4. Conferir "2 series", o gráfico e a URL

## Entrada (valores exatos)

- gauge `{item}`, 7 pontos a cada 30 s; emails último 16, sms 4

`<RUN>` nesta execução: `s6af13504009`.

## Resultado esperado

1. Resultado "2 series"
2. URL `q=qa_s_<RUN>_fila_tamanho`
3. API: emails 16, sms 4

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas aceitas (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: séries no VictoriaMetrics (2 filas, contador 2700) | ok |  |
| 4 | API | API: emails 16, sms 4 | ok | {"emails":16,"sms":4} |
| 5 | UX | abrir /metrics: utilizável em < 5 s | ok | 2.6 s |
| 6 | Tela | tela mostra Result | ok |  |
| 7 | Tela | digitar "qa_s_s6af13504009_fila_tamanho" em "textarea[aria-label="Query"]" | ok |  |
| 8 | Tela | resultado mostra 2 séries | ok |  |
| 9 | Tela | URL contém /q=qa_s_s6af13504009_fila_tamanho/ | ok | /metrics?range=15m&theme=kanagawa&q=qa_s_s6af13504009_fila_tamanho |
| 10 | Tela | gráfico desenhado | ok | 2 elementos |
| 11 | Tela | sem "No data" | ok |  |
| 12 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 13 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 14 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Gauge consultada pelo nome: 2 séries: [results/01-metrica-nome.png](results/01-metrica-nome.png)

  ![Gauge consultada pelo nome: 2 séries](results/01-metrica-nome.png)
- Saída completa: [results/result.json](results/result.json)
