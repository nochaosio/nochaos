# Synthetics > Probes: criar um probe HTTP pela tela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:01 UTC (run `s6af1377f014`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probes/01-criar-probe-http-pela-ui/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 25 s

## Objetivo

Como no Datadog Synthetics ou no New Relic Synthetic monitors, o usuário cadastra uma URL pública, testa uma vez antes de salvar, cria o probe já com o alerta de "fora do ar" e vê o primeiro resultado aparecer.

## Pré-condições

1. Conta `e2e-tests` com sessão (plano Pro: intervalo mínimo 30 s, 30 probes)
2. Módulo synthetics ligado

## Passos

1. Abrir Synthetics > Probes e clicar em "New probe"
2. Preencher Name e Target, módulo `http_2xx` (padrão), intervalo 1 min (padrão)
3. Clicar em "Test"
4. Clicar em "Create probe" com "Alert me after 2 failures in a row" marcado (padrão)
5. Esperar o primeiro check e recarregar a lista

## Entrada (valores exatos)

- Name: `qa-s-<RUN>-portal`
- Target: `https://nochaos.io/` (a brief sugeria /api/healthz, que responde 404 de fora; o portal responde 200)
- Módulo `http_2xx`, a cada 1 min, timeout 10 s

`<RUN>` nesta execução: `s6af1377f014`.

## Resultado esperado

1. Test: resultado "Up", status 200, fases e certificado, marcado "not saved"
2. Aviso `"qa-s-<RUN>-portal" saved` e a linha na lista
3. API: probe com módulo http_2xx e intervalo 60 s; alerta `<nome> is down` (probe, failures >= 2)
4. Depois do 1º check: linha com uptime 100% e "every 1 min"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /probes: utilizável em < 5 s | ok | 4.3 s |
| 3 | Tela | clicar em "New probe" | ok |  |
| 4 | Tela | tela mostra New probe, Check every | ok |  |
| 5 | Tela | digitar o nome | ok |  |
| 6 | Tela | digitar o alvo | ok |  |
| 7 | Tela | clicar em "Test" | ok |  |
| 8 | Tela | tela mostra Test result (not saved), Up, Status, 200 | ok |  |
| 9 | Tela | Test mostra o certificado TLS | ok |  |
| 10 | Tela | "Alert me after" vem marcado em probe novo | ok | true |
| 11 | Tela | clicar em "Create probe" | ok |  |
| 12 | Tela | aviso de probe salvo | ok |  |
| 13 | API | API: probe criado com http_2xx, 60 s, timeout 10 s | ok | {"module":"http_2xx","interval_s":60,"timeout_s":10,"target":"https://nochaos.io/"} |
| 14 | API | API: alerta "<nome> is down", failures >= 2, critical | ok | {"name":"qa-s-s6af1377f014-portal is down","op":">=","threshold":2,"severity":"critical"} |
| 15 | Tela | linha do probe na lista | ok |  |
| 16 | API | agendador rodou o 1º check: sucesso | ok | last_success=true  1471.435 ms |
| 17 | UX | abrir /probes: utilizável em < 5 s | ok | 2.2 s |
| 18 | Tela | digitar "qa-s-s6af1377f014-portal" em "Name, target or label" | ok |  |
| 19 | Tela | linha: uptime 24 h 100% e "every 1 min" | ok | qa-s-s6af1377f014-portal HTTP https://nochaos.io/ 100% 100% 1.47 s 1.47 s just now, every 1 min 48 days  |
| 20 | Tela | ponto verde (up) na linha | ok | dot ok |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Test antes de salvar: Up, 200, fases e certificado: [results/01-teste.png](results/01-teste.png)

  ![Test antes de salvar: Up, 200, fases e certificado](results/01-teste.png)
- Probe novo na lista, já com o 1º check: [results/02-lista.png](results/02-lista.png)

  ![Probe novo na lista, já com o 1º check](results/02-lista.png)
- Saída completa: [results/result.json](results/result.json)
