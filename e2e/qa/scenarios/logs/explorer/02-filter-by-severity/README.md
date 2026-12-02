# Logs > Log explorer: filtrar por severidade

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:41 UTC (run `s6af140ce003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/explorer/02-filtrar-por-severidade/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 21 verificações ok, 0 falhas, 1 ressalvas de UX | 14 s

## Objetivo

Os chips Error/Warning filtram as linhas pela severidade, um segundo toque desfaz, e escolher dois níveis mostra os dois (como facetas no Datadog/New Relic).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px

## Passos

1. Enviar as 50 linhas (30 INFO, 15 ERROR, 5 WARN)
2. Abrir o explorer filtrado pelo serviço
3. Tocar em "Error"
4. Tocar em "Error" de novo
5. Tocar em "Warning"
6. Com "Warning" ligado, tocar em "Error"

## Entrada (valores exatos)

- `qa-s-<RUN>-sev`: 30 INFO, 15 ERROR, 5 WARN

`<RUN>` nesta execução: `s6af140ce003`.

## Resultado esperado

1. Error: 15 linhas, URL com `severity_text`
2. Desfazer: 50
3. Warning: 5
4. Warning + Error: 20 (união dos níveis)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: 50 linhas | ok | 50 |
| 4 | UX | abrir /logs: utilizável em < 5 s | ressalva | 5.1 s |
| 5 | Tela | tela mostra 50 logs | ok |  |
| 6 | Tela | clicar em "Error" | ok |  |
| 7 | Tela | Error: volume 15 logs | ok |  |
| 8 | Tela | Error: 15 linhas na lista | ok | 15 linhas |
| 9 | Tela | URL contém /severity_text/ | ok | /logs?q=severity_text:~"(?i)^(error\|err\|fatal\|critical\|crit\|alert\|emerg\|panic)"+AND+(service.name:="qa-s-s6af140ce003-sev")&range=15m&theme=kanagawa |
| 10 | Tela | chip Error marcado (aria-pressed) | ok | true |
| 11 | Tela | Error esconde as linhas INFO | ok |  |
| 12 | Tela | clicar em "Error" | ok |  |
| 13 | Tela | Error desfeito: volume 50 logs | ok |  |
| 14 | Tela | Error desfeito: 50 linhas na lista | ok | 50 linhas |
| 15 | Tela | clicar em "Warning" | ok |  |
| 16 | Tela | Warning: volume 5 logs | ok |  |
| 17 | Tela | Warning: 5 linhas na lista | ok | 5 linhas |
| 18 | Tela | clicar em "Error" | ok |  |
| 19 | Tela | Warning + Error: 20 linhas (união) | ok | 20 linhas; volume 20; URL ?q=severity_text:~"(?i)^(error\|err\|fatal\|critical\|crit\|alert\|emerg\|panic\|warn)"+AND+(service.name:="qa-s-s6af140ce003-sev")&range=15m&theme=kanagawa |
| 20 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 21 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 22 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Chip Error: só as 15 linhas de pagamento: [results/01-nivel-error.png](results/01-nivel-error.png)

  ![Chip Error: só as 15 linhas de pagamento](results/01-nivel-error.png)
- Warning + Error ligados: [results/02-nivel-dois.png](results/02-nivel-dois.png)

  ![Warning + Error ligados](results/02-nivel-dois.png)
- Saída completa: [results/result.json](results/result.json)
