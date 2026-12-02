# Alerts: filtrar, silenciar e excluir pela lista

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:06 UTC (run `s6af13899005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/alerts/03-silenciar-filtrar-e-excluir-pela-lista/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 29 verificações ok, 0 falhas, 0 ressalvas de UX | 110 s

## Objetivo

Na lista de regras, os filtros All/Firing/OK/Muted e a busca por texto funcionam; o botão de silenciar desliga a avaliação (como "Mute" no Datadog) e o de excluir pede confirmação e remove a regra.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 40 requisições `app -> frete`, 10 com erro
2. Criar pela API `frete-dispara` (> 10 %) e `frete-calmo` (> 90 %); esperar firing e OK
3. Abrir Alerts, digitar `<RUN>` em "Filter"
4. Clicar em "Firing", depois "OK", depois "All"
5. Clicar no sino (Mute) da `frete-dispara`; clicar em "Muted"
6. Clicar em Unmute
7. Excluir `frete-calmo` pela lixeira (confirmar)

## Entrada (valores exatos)

- `qa-s-<RUN>-frete`: 40 x `GET /frete`, 10 com HTTP 500 (25 %)
- `qa-s-<RUN>-frete-dispara`: error_rate > 0,1; `qa-s-<RUN>-frete-calmo`: error_rate > 0,9

`<RUN>` nesta execução: `s6af13899005`.

## Resultado esperado

1. Filtro de texto: 2 linhas, a que dispara primeiro
2. Firing: só frete-dispara; OK: só frete-calmo
3. Mute: badge "Muted", API enabled=false, aparece no filtro Muted
4. Unmute: enabled=true
5. Excluir: some da lista e a API responde 404
6. KPI "Firing" igual a `/api/alerts/summary`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | criar frete-dispara | ok | HTTP 201  |
| 4 | API | criar frete-calmo | ok | HTTP 201  |
| 5 | API | frete-dispara firing | ok |  |
| 6 | API | frete-calmo OK | ok |  |
| 7 | UX | abrir /alerts: utilizável em < 5 s | ok | 2.5 s |
| 8 | Tela | KPI Firing igual à API | ok | tela 1 / API 1 |
| 9 | Tela | digitar "qa-s-s6af13899005" em "Filter" | ok |  |
| 10 | Tela | filtro de texto: 2 linhas, a que dispara primeiro | ok | Firing qa-s-s6af13899005-frete-dispara APM warning error rate of qa-s-s6af13899005-frete > 10% over 15 min 25% just now  \|\| OK qa-s-s6af13899005-frete-calmo APM warning error rate of qa-s-s6af13899005-frete > 90% over  |
| 11 | Tela | clicar em "Firing" | ok |  |
| 12 | Tela | filtro Firing: só frete-dispara | ok | Firing qa-s-s6af13899005-frete-dispara APM warning error rate of qa-s-s6af13899005-frete > 10% over 15 min 25% just now  |
| 13 | Tela | clicar em "OK" | ok |  |
| 14 | Tela | filtro OK: só frete-calmo | ok | OK qa-s-s6af13899005-frete-calmo APM warning error rate of qa-s-s6af13899005-frete > 90% over 15 min 25% just now  |
| 15 | Tela | clicar em "All" | ok |  |
| 16 | Tela | clicar no sino "Mute" da frete-dispara | ok |  |
| 17 | API | API: frete-dispara com enabled=false | ok |  |
| 18 | Tela | badge "Muted" na linha | ok |  |
| 19 | Tela | clicar em "Muted" | ok |  |
| 20 | Tela | filtro Muted: só frete-dispara | ok | Muted qa-s-s6af13899005-frete-dispara APM warning error rate of qa-s-s6af13899005-frete > 10% over 15 min — —  |
| 21 | Tela | clicar em "Unmute" | ok |  |
| 22 | API | API: Unmute volta enabled=true | ok |  |
| 23 | Tela | clicar em "All" | ok |  |
| 24 | Tela | clicar na lixeira da frete-calmo (confirm aceito) | ok |  |
| 25 | Tela | frete-calmo some da lista | ok |  |
| 26 | API | API: regra excluída responde 404 | ok |  |
| 27 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 28 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 29 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Regra silenciada no filtro Muted: [results/01-muted.png](results/01-muted.png)

  ![Regra silenciada no filtro Muted](results/01-muted.png)
- Saída completa: [results/result.json](results/result.json)
