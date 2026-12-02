# Logs > Log patterns: abrir um padrão e ir ao Log explorer

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:46 UTC (run `s6af13408006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/patterns/03-abrir-padrao-e-ir-ao-explorer/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 42 s

## Objetivo

Clicar num template abre o detalhe com contagem, template, exemplo mascarado e volume; "Open in Log explorer" mostra as linhas reais daquele template.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar as 50 linhas para `qa-s-<RUN>-lpdet`
2. Abrir Log patterns, buscar o serviço
3. Clicar na linha do template de pagamento
4. Conferir URL, "Lines in range" 15, Template, Example
5. Clicar em "Open in Log explorer"
6. Conferir a URL e as linhas no explorer

## Entrada (valores exatos)

- 15 x `payment 500NN failed: timeout after NNN ms` (ERROR)

`<RUN>` nesta execução: `s6af13408006`.

## Resultado esperado

1. URL `/log-patterns/<id>` (id da API)
2. Lines in range 15, share 30%
3. Exemplo sem o número do pagamento cru
4. Explorer `/logs?q=service.name:=... AND "payment"...` com as linhas de pagamento

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: template de pagamento com 15 | ok | 15 payment <num> failed: timeout after <num> ms |
| 4 | UX | abrir /log-patterns: utilizável em < 5 s | ok | 2.4 s |
| 5 | Tela | digitar "qa-s-s6af13408006-lpdet" em "Search templates or services" | ok |  |
| 6 | Tela | tela mostra payment | ok |  |
| 7 | Tela | abrir a linha "payment" | ok |  |
| 8 | Tela | URL contém /\/log-patterns\/fbce6d1998bf51e6/ | ok | /log-patterns/fbce6d1998bf51e6?range=15m |
| 9 | Tela | tela mostra Lines in range, Template, Example, qa-s-s6af13408006-lpdet | ok |  |
| 10 | Tela | Lines in range = 15 e share 30% | ok | LINES IN RANGE 15 SHARE OF SERVICE |
| 11 | Tela | exemplo mascarado (sem 500NN cru) | ok | service.name |
| 12 | Tela | clicar em "Open in Log explorer" | ok |  |
| 13 | Tela | URL contém /\/logs\?q=.*qa-s-s6af13408006-lpdet.*payment/ | ok | /logs?q=service.name:="qa-s-s6af13408006-lpdet"+AND+"payment"+AND+"timeout"+AND+"failed"&env=qa-scn&range=15m |
| 14 | Tela | tela mostra Log explorer | ok |  |
| 15 | Tela | explorer embutido recebe a consulta do padrão | ok | {"a":{"datasource":"logs","queries":[{"refId":"A","datasource":{"uid":"logs","type":"victoriametrics-logs-datasource"},"expr":"deployment.environment.name:=\"qa-scn\" AND (service.name:=\"qa-s-s6af134 |
| 16 | Tela | explorer mostra as linhas reais de pagamento | ok |  |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Template do padrão de pagamento: [results/01-detalhe-padrao.png](results/01-detalhe-padrao.png)

  ![Template do padrão de pagamento](results/01-detalhe-padrao.png)
- Log explorer aberto a partir do padrão: [results/02-explorer-do-padrao.png](results/02-explorer-do-padrao.png)

  ![Log explorer aberto a partir do padrão](results/02-explorer-do-padrao.png)
- Saída completa: [results/result.json](results/result.json)
