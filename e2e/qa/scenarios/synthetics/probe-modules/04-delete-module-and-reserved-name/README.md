# Synthetics > Probe modules: excluir um módulo e nome reservado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:01 UTC (run `s6af13775013`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probe-modules/04-excluir-modulo-e-nome-reservado/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 17 verificações ok, 0 falhas, 1 ressalvas de UX | 9 s

## Objetivo

Módulos que ninguém usa são apagados com confirmação; e o produto impede criar um módulo com o nome de um built-in (http_2xx), explicando o motivo na tela.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado
3. Módulo `qa-s-<RUN>-apagar` (TCP, sem probes) criado pela API

## Passos

1. Abrir Synthetics > Probe modules
2. Clicar na lixeira da linha do módulo e confirmar
3. Clicar em "New module", nome `http_2xx`, "Create module"

## Entrada (valores exatos)

- módulo `qa-s-<RUN>-apagar`: prober TCP, TLS
- nome reservado: `http_2xx`

`<RUN>` nesta execução: `s6af13775013`.

## Resultado esperado

1. Confirmação "Delete the module ..."
2. Linha some, "Your modules" diminui, API sem o módulo
3. Criar `http_2xx`: erro visível no formulário (400), nada criado

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | módulo "apagar" criado pela API (201) | ok | HTTP 201  |
| 3 | UX | abrir /probe-modules: utilizável em < 5 s | ok | 2.6 s |
| 4 | Tela | tela mostra qa-s-s6af13775013-apagar | ok |  |
| 5 | Tela | linha do módulo: TCP, "TLS handshake", 0 probes | ok | qa-s-s6af13775013-apagar TCP TLS handshake 0 Duplicate |
| 6 | Tela | clicar na lixeira da linha | ok |  |
| 7 | Tela | pediu confirmação | ok | Delete the module "qa-s-s6af13775013-apagar"? |
| 8 | Tela | linha some depois de confirmar | ok |  |
| 9 | Tela | contagem de "Your modules" diminui 1 | ok | Your modules (2) -> Your modules (1) |
| 10 | API | API: módulo apagado | ok |  |
| 11 | Tela | clicar em "New module" | ok |  |
| 12 | Tela | digitar o nome http_2xx | ok |  |
| 13 | Tela | clicar em "Create module" | ok |  |
| 14 | Tela | erro do nome reservado visível | ok |  |
| 15 | API | API: só existe o built-in http_2xx | ok | 1 |
| 16 | Tela | durante o cenário (o 400 do nome reservado é esperado): sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário (o 400 do nome reservado é esperado): sem 5xx da API | ok |  |
| 18 | UX | durante o cenário (o 400 do nome reservado é esperado): sem erros no console nem 4xx | ressalva | console: Failed to load resource: the server responded with a status of 400 () \| 400 POST /api/probe-modules |

Observações da execução:

- mensagem: "http_2xx" is a built-in module; pick another name

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Nome de built-in recusado: [results/01-nome-reservado.png](results/01-nome-reservado.png)

  ![Nome de built-in recusado](results/01-nome-reservado.png)
- Saída completa: [results/result.json](results/result.json)
