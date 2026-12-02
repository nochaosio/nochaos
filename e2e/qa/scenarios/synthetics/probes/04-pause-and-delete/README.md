# Synthetics > Probes: pausar e excluir um probe

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:02 UTC (run `s6af137c2017`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probes/04-pausar-e-excluir/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 20 verificações ok, 0 falhas, 1 ressalvas de UX | 19 s

## Objetivo

Numa janela de manutenção o usuário pausa o probe (para não gerar falsos alertas) e depois, se não precisa mais, o exclui com confirmação; o link antigo do probe tem que dizer que ele não existe.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado
3. Probe `qa-s-<RUN>-pausar` criado pela API

## Passos

1. Abrir Synthetics > Probes e filtrar pelo nome
2. Clicar em Pause (relógio) na linha
3. Clicar no filtro "Paused"
4. Abrir o probe
5. Clicar em "Delete" e confirmar
6. Abrir de novo a URL do probe

## Entrada (valores exatos)

- probe: `https://nochaos.io/`, `http_2xx`, 1 min

`<RUN>` nesta execução: `s6af137c2017`.

## Resultado esperado

1. Depois de Pause: "Run now" desabilitado, botão vira Resume, API enabled=false
2. "Paused": a linha aparece
3. Detalhe: selo "Paused" e "Paused: no checks run until you resume it"
4. Delete pede confirmação, volta para /probes e a API responde 404
5. URL antiga: "This probe does not exist"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | probe "pausar" criado pela API (201) | ok | HTTP 201  |
| 3 | UX | abrir /probes: utilizável em < 5 s | ok | 4.7 s |
| 4 | Tela | digitar "qa-s-s6af137c2017-pausar" em "Name, target or label" | ok |  |
| 5 | Tela | tela mostra qa-s-s6af137c2017-pausar | ok |  |
| 6 | Tela | clicar em Pause na linha | ok |  |
| 7 | Tela | "Run now" desabilitado e botão vira "Resume" | ok | {"run":{"exists":true,"disabled":true,"title":"Run now"},"res":{"exists":true,"disabled":false,"title":"Resume"}} |
| 8 | API | API: enabled=false | ok |  |
| 9 | Tela | clicar em "Paused" | ok |  |
| 10 | Tela | filtro "Paused": a linha aparece | ok |  |
| 11 | Tela | abrir a linha "qa-s-s6af137c2017-pausar" | ok |  |
| 12 | Tela | tela mostra Paused: no checks run until you resume it, Resume | ok |  |
| 13 | Tela | clicar em "Delete" | ok |  |
| 14 | Tela | Delete pediu confirmação | ok | Delete the probe "qa-s-s6af137c2017-pausar" and its history? |
| 15 | Tela | volta para /probes | ok | https://nochaos.io/probes |
| 16 | API | API: GET do probe excluído responde 404 | ok |  |
| 17 | UX | abrir /probes/8658ee84-f038-4fc7-b837-596943ce15eb: utilizável em < 5 s | ok | 2.1 s |
| 18 | Tela | tela mostra This probe does not exist | ok |  |
| 19 | Tela | durante o cenário (o 404 do probe excluído é esperado): sem exceção JavaScript | ok |  |
| 20 | Tela | durante o cenário (o 404 do probe excluído é esperado): sem 5xx da API | ok |  |
| 21 | UX | durante o cenário (o 404 do probe excluído é esperado): sem erros no console nem 4xx | ressalva | console: Failed to load resource: the server responded with a status of 404 () \| console: Failed to load resource: the server responded with a status of 404 () \| 404 GET /api/probes/8658ee84-f038-4fc7-b837-596943ce15eb |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Probe pausado no filtro Paused: [results/01-pausado.png](results/01-pausado.png)

  ![Probe pausado no filtro Paused](results/01-pausado.png)
- URL de um probe excluído: [results/02-nao-existe.png](results/02-nao-existe.png)

  ![URL de um probe excluído](results/02-nao-existe.png)
- Saída completa: [results/result.json](results/result.json)
