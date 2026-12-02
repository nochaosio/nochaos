# Logs > Log patterns: ordenar e marcadores NEW/SURGE

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:47 UTC (run `s6af1342b007`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/patterns/04-ordenar-e-marcadores/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 46 s

## Objetivo

Trocar a ordenação reordena a tabela igual à API, e os marcadores NEW/SURGE e os KPIs New/Surging batem com o que a API diz desses templates.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar as 50 linhas para `qa-s-<RUN>-lpsort`
2. Abrir Log patterns e buscar o serviço
3. Escolher "Most bytes" em Sort
4. Escolher "Newest first"
5. Conferir NEW/SURGE de cada linha contra `is_new`/`surging` da API

## Entrada (valores exatos)

- 3 templates: login 30 linhas (~38 B cada), pagamento 15 (~42 B), cache 5 (~29 B); cache é o mais recente (enviado por último, 70 s atrás)

`<RUN>` nesta execução: `s6af1342b007`.

## Resultado esperado

1. Most bytes: mesma ordem da API `sort=bytes`
2. Newest first: mesma ordem da API `sort=new`
3. Marcadores iguais aos flags da API

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: 3 templates | ok | 3 |
| 4 | UX | abrir /log-patterns: utilizável em < 5 s | ok | 2.8 s |
| 5 | Tela | digitar "qa-s-s6af1342b007-lpsort" em "Search templates or services" | ok |  |
| 6 | Tela | tela mostra cache miss | ok |  |
| 7 | Tela | escolher "Most bytes" em "select[aria-label="Sort"]" | ok |  |
| 8 | Tela | Most bytes: tela na mesma ordem da API | ok | tela login,pagamento,cache / API login,pagamento,cache |
| 9 | Tela | dica do cartão diz "most bytes" | ok |  |
| 10 | Tela | escolher "Newest first" em "select[aria-label="Sort"]" | ok |  |
| 11 | Tela | Newest first: tela na mesma ordem da API | ok | tela cache,pagamento,login / API cache,pagamento,login |
| 12 | Tela | dica do cartão diz "newest first" | ok |  |
| 13 | Tela | marcadores de "user <num> logged in from <ip>" batem com a API (new=false, surge=false) | ok | user num logged in from ip qa-s-s6af1342b007-lpsort qa-scn Info 30 60% 3.2 KB 1 min ago 2 min ago |
| 14 | Tela | marcadores de "payment <num> failed: timeout " batem com a API (new=false, surge=false) | ok | payment num failed: timeout after num ms qa-s-s6af1342b007-lpsort qa-scn Error 15 30% 1.6 KB 1 min ago 2 min ago |
| 15 | Tela | marcadores de "cache miss for key product:<nu" batem com a API (new=false, surge=false) | ok | cache miss for key product:num qa-s-s6af1342b007-lpsort qa-scn Warn 5 10% 300 B 1 min ago 1 min ago |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- flags da API: user <num> logged in new=false surge=false | payment <num> failed new=false surge=false | cache miss for key p new=false surge=false

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Ordenado por Newest first: [results/01-ordenado.png](results/01-ordenado.png)

  ![Ordenado por Newest first](results/01-ordenado.png)
- Saída completa: [results/result.json](results/result.json)
