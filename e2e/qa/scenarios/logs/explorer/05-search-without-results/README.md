# Logs > Log explorer: busca sem resultado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:44 UTC (run `s6af13397005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/explorer/05-busca-sem-resultado/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 11 verificações ok, 0 falhas, 0 ressalvas de UX | 11 s

## Objetivo

Uma consulta sem resultado deixa claro que nada casou (e não parece erro ou carregamento infinito), nos dois explorers; e uma consulta inválida mostra o erro.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir `/logs?q=service.name:="qa-s-<RUN>-nada-existe"&range=15m` no celular
2. Conferir o estado vazio
3. Digitar uma consulta LogsQL inválida `service.name:=` e Enter
4. Abrir a mesma URL no desktop e conferir o Grafana

## Entrada (valores exatos)

- serviço que nunca enviou logs: `qa-s-<RUN>-nada-existe`
- consulta inválida `service.name:=(`

`<RUN>` nesta execução: `s6af13397005`.

## Resultado esperado

1. Celular: "No logs match" e "No logs in the range."
2. Consulta inválida: mensagem de erro visível
3. Desktop: Grafana mostra "No data"/"No logs"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /logs: utilizável em < 5 s | ok | 2.4 s |
| 3 | Tela | tela mostra No logs match, No logs in the range | ok |  |
| 4 | Tela | nenhuma linha na lista | ok |  |
| 5 | Tela | digitar "service.name:=(" em "textarea[aria-label="Query"]" | ok |  |
| 6 | Tela | consulta inválida mostra erro | ok | logs query failed: cannot parse `query` arg [service.name:=( \| sort by (_time desc)]: cannot parse token after "=": compound token cannot start with "("; put it into quotes if needed; context: [servic |
| 7 | UX | abrir /logs: utilizável em < 5 s | ok | 3.2 s |
| 8 | Tela | Grafana embutido diz que não há dados | ok |  |
| 9 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 10 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 11 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Estado vazio no celular: [results/01-vazio-celular.png](results/01-vazio-celular.png)

  ![Estado vazio no celular](results/01-vazio-celular.png)
- Consulta LogsQL inválida: [results/02-consulta-invalida.png](results/02-consulta-invalida.png)

  ![Consulta LogsQL inválida](results/02-consulta-invalida.png)
- Estado vazio no Grafana embutido: [results/03-vazio-desktop.png](results/03-vazio-desktop.png)

  ![Estado vazio no Grafana embutido](results/03-vazio-desktop.png)
- Saída completa: [results/result.json](results/result.json)
