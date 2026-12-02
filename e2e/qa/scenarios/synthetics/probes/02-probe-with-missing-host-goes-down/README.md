# Synthetics > Probes: probe para host inexistente fica fora do ar

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:01 UTC (run `s6af13794015`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probes/02-probe-com-host-inexistente-fica-down/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 31 verificações ok, 0 falhas, 0 ressalvas de UX | 53 s

## Objetivo

O valor de um monitor sintético é avisar quando o alvo cai: um host que não resolve tem que ficar Down com o motivo claro na lista, no filtro "Down" e no detalhe (incidente em aberto), como no Datadog Synthetics.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado

## Passos

1. New probe com o alvo `.invalid` e "Alert me after" desmarcado
2. Clicar em "Test"
3. Criar e esperar 1 check
4. Filtrar a lista pelo nome e clicar em "Down" e em "Up"
5. Abrir o probe

## Entrada (valores exatos)

- Name: `qa-s-<RUN>-fora`
- Target: `https://qa-s-<RUN>-fora.invalid/` (TLD reservado, nunca resolve)
- intervalo 30 s

`<RUN>` nesta execução: `s6af13794015`.

## Resultado esperado

1. Test: "Down" com erro de DNS (no such host)
2. Lista: ponto vermelho e o erro embaixo do alvo
3. "Down": a linha aparece; "Up": "No probe matches the filters"
4. Detalhe: selo Down, faixa "Down since", incidente "ongoing", check "down" no log
5. Sem alerta criado (caixa desmarcada)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /probes: utilizável em < 5 s | ok | 4.6 s |
| 3 | Tela | clicar em "New probe" | ok |  |
| 4 | Tela | digitar o nome | ok |  |
| 5 | Tela | digitar o alvo | ok |  |
| 6 | Tela | escolher "30 s" em "Check every" | ok |  |
| 7 | Tela | desmarcar "Alert me after" | ok |  |
| 8 | Tela | clicar em "Test" | ok |  |
| 9 | Tela | tela mostra Test result (not saved), Down | ok |  |
| 10 | Tela | Test: erro de DNS explicado | ok | dial tcp: lookup qa-s-s6af13794015-fora.invalid on 10.96.0.10:53: no such host |
| 11 | Tela | clicar em "Create probe" | ok |  |
| 12 | Tela | tela mostra "qa-s-s6af13794015-fora" saved | ok |  |
| 13 | API | API: probe com intervalo 30 s | ok | 30 |
| 14 | API | nenhum alerta criado (caixa desmarcada) | ok | 0 alertas |
| 15 | API | agendador: probe down com erro de DNS | ok | dial tcp: lookup qa-s-s6af13794015-fora.invalid on 10.96.0.10:53: no such host |
| 16 | UX | abrir /probes: utilizável em < 5 s | ok | 1.9 s |
| 17 | Tela | digitar "qa-s-s6af13794015-fora" em "Name, target or label" | ok |  |
| 18 | Tela | lista: ponto vermelho | ok | dot error |
| 19 | Tela | lista: erro visível embaixo do alvo | ok | qa-s-s6af13794015-fora HTTP https://qa-s-s6af13794015-fora.invalid/ dial tcp: lookup qa-s-s6af13794015-fora.invalid on 10.96.0.10:53: no such host 0.0% 0.0% — 11 ms just now, every 30 s —  |
| 20 | Tela | clicar em "Down" | ok |  |
| 21 | Tela | filtro "Down": a linha aparece | ok |  |
| 22 | Tela | clicar em "Up" | ok |  |
| 23 | Tela | filtro "Up": nenhuma linha, mensagem | ok |  |
| 24 | Tela | clicar em "All" | ok |  |
| 25 | Tela | abrir a linha "qa-s-s6af13794015-fora" | ok |  |
| 26 | Tela | URL do detalhe com o id do probe | ok | /probes/d6843e3f-c270-4a46-9d90-8179b59a6e60 |
| 27 | Tela | tela mostra Down since, ongoing, down | ok |  |
| 28 | Tela | selo do título: Down | ok | Down |
| 29 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 30 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 31 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Probe fora do ar com o motivo: [results/01-lista-down.png](results/01-lista-down.png)

  ![Probe fora do ar com o motivo](results/01-lista-down.png)
- Detalhe: faixa de incidente em aberto: [results/02-detalhe-down.png](results/02-detalhe-down.png)

  ![Detalhe: faixa de incidente em aberto](results/02-detalhe-down.png)
- Saída completa: [results/result.json](results/result.json)
