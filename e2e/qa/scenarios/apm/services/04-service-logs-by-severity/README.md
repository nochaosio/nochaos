# APM > Services: logs do serviço por severidade e texto

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:45 UTC (run `s6af133c6001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/services/04-logs-do-servico-por-severidade/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 21 verificações ok, 0 falhas, 0 ressalvas de UX | 69 s

## Objetivo

No detalhe do serviço, o card de logs mostra as linhas do próprio serviço e os botões Errors/Warnings e a busca por texto filtram de verdade.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar tráfego `portal -> estoque` e 9 linhas de log do estoque (5 INFO, 3 WARN, 1 ERROR)
2. Abrir `/services/<estoque>` e clicar na aba "Logs"
3. Clicar em "Errors"
4. Clicar em "Warnings"
5. Clicar em "All levels" e digitar `sku-777` em "Text in the message"

## Entrada (valores exatos)

- INFO `reserva ok sku-<i>` x5
- WARN `estoque baixo sku-777` x3
- ERROR `falha ao gravar reserva: deadlock` x1

`<RUN>` nesta execução: `s6af133c6001`.

## Resultado esperado

1. Errors: só a linha do deadlock
2. Warnings: as linhas de estoque baixo, sem o deadlock
3. Texto `sku-777`: só as 3 linhas de estoque baixo

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão de logs aceita (HTTP 200) | ok | HTTP 200 |
| 4 | API | API de logs: 9 linhas do estoque | ok | 9 linhas (HTTP 200) |
| 5 | UX | abrir /services/qa-s-s6af133c6001-estoque: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | clicar em "Logs" | ok |  |
| 7 | Tela | URL contém /tab=logs/ | ok | /services/qa-s-s6af133c6001-estoque?range=15m&theme=kanagawa&tab=logs |
| 8 | Tela | aba Logs mostra as linhas do serviço | ok |  |
| 9 | Tela | clicar em "Errors" | ok |  |
| 10 | Tela | tela mostra deadlock | ok |  |
| 11 | Tela | Errors esconde os WARN | ok |  |
| 12 | Tela | clicar em "Warnings" | ok |  |
| 13 | Tela | tela mostra estoque baixo | ok |  |
| 14 | Tela | Warnings esconde o ERROR | ok |  |
| 15 | Tela | clicar em "All levels" | ok |  |
| 16 | Tela | digitar "sku-777" em "Text in the message" | ok |  |
| 17 | Tela | tela mostra estoque baixo | ok |  |
| 18 | Tela | busca por texto esconde as outras linhas | ok |  |
| 19 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 20 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 21 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Filtro Errors: só a linha do deadlock: [results/01-logs-errors.png](results/01-logs-errors.png)

  ![Filtro Errors: só a linha do deadlock](results/01-logs-errors.png)
- Busca por texto sku-777: [results/02-logs-texto.png](results/02-logs-texto.png)

  ![Busca por texto sku-777](results/02-logs-texto.png)
- Saída completa: [results/result.json](results/result.json)
