# Logs > Log patterns: filtrar por serviço e busca sem resultado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:47 UTC (run `s6af13433008`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/patterns/05-filtro-sem-resultado/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 46 s

## Objetivo

O seletor de serviço deixa só os templates do serviço escolhido, uma busca que não casa nada explica o vazio, e limpar a busca traz tudo de volta.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar as 50 linhas para `qa-s-<RUN>-lpsvc`
2. Abrir Log patterns, buscar o serviço, escolher-o no seletor "Service"
3. Limpar a busca: só os templates do serviço continuam
4. Digitar `zzz-<RUN>` na busca

## Entrada (valores exatos)

- `qa-s-<RUN>-lpsvc`, 3 templates

`<RUN>` nesta execução: `s6af13433008`.

## Resultado esperado

1. Seletor com o serviço: 3 linhas, todas do serviço
2. Busca `zzz`: "No pattern matches these filters" e nenhuma linha

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: 3 templates | ok | 3 |
| 4 | UX | abrir /log-patterns: utilizável em < 5 s | ok | 3.0 s |
| 5 | Tela | digitar "qa-s-s6af13433008-lpsvc" em "Search templates or services" | ok |  |
| 6 | Tela | tela mostra cache miss | ok |  |
| 7 | Tela | escolher "qa-s-s6af13433008-lpsvc" em "select[aria-label="Service"]" | ok |  |
| 8 | Tela | digitar "" em "Search templates or services" | ok |  |
| 9 | Tela | seletor de serviço: 3 linhas, todas do serviço | ok | qa-s-s6af13433008-lpsvc,qa-s-s6af13433008-lpsvc,qa-s-s6af13433008-lpsvc |
| 10 | Tela | digitar "zzz-qa-s-s6af13433008" em "Search templates or services" | ok |  |
| 11 | Tela | tela mostra No pattern matches these filters | ok |  |
| 12 | Tela | nenhuma linha | ok |  |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Filtro pelo seletor de serviço: [results/01-por-servico.png](results/01-por-servico.png)

  ![Filtro pelo seletor de serviço](results/01-por-servico.png)
- Busca sem resultado explica o vazio: [results/02-sem-resultado.png](results/02-sem-resultado.png)

  ![Busca sem resultado explica o vazio](results/02-sem-resultado.png)
- Saída completa: [results/result.json](results/result.json)
