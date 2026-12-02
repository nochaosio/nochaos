# APM > Services: ordenar por taxa de erro

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 01:36 UTC (run `s6af1238b002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/services/02-ordenar-por-taxa-de-erro/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 82 s

## Objetivo

Quem está de plantão ordena por taxa de erro para achar o serviço doente; a ordem tem que seguir os números enviados.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar `front -> pagamentos` (30 req, 12 com erro) e `front -> catalogo` (30 req, 0 erro)
2. Abrir APM > Services e filtrar por `<RUN>`
3. Clicar no cabeçalho "Error rate"
4. Conferir a primeira linha
5. Clicar de novo e conferir a ordem invertida

## Entrada (valores exatos)

- `pagamentos`: 30 x `POST /pagar`, 12 com HTTP 500 (40 %)
- `catalogo`: 30 x `GET /itens`, sem erro (0 %)

`<RUN>` nesta execução: `s6af1238b002`.

## Resultado esperado

1. API: pagamentos com error_rate 0,40 e catalogo 0
2. Primeiro clique: pagamentos na primeira linha, 40% visível
3. Segundo clique: pagamentos sai da primeira linha

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego de pagamentos aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do tráfego de catalogo aceita (HTTP 200) | ok | 200,200 |
| 4 | API | API: pagamentos com taxa de erro 0,40 | ok | 0.4 |
| 5 | API | API: catalogo com taxa de erro 0 | ok | 0 |
| 6 | UX | abrir /services: utilizável em < 5 s | ok | 3.9 s |
| 7 | Tela | digitar "qa-s-s6af1238b002" em "Filter services" | ok |  |
| 8 | Tela | tela mostra qa-s-s6af1238b002-pagamentos, qa-s-s6af1238b002-catalogo | ok |  |
| 9 | Tela | clicar em "Error rate" | ok |  |
| 10 | Tela | 1º clique: pagamentos no topo | ok | qa-s-s6af1238b002-pagamentos |
| 11 | Tela | taxa 40% na tela | ok |  |
| 12 | Tela | clicar em "Error rate" | ok |  |
| 13 | Tela | 2º clique: ordem invertida (pagamentos sai do topo) | ok | qa-s-s6af1238b002-catalogo |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Ordenado por taxa de erro (pior primeiro): [results/01-ordem-erro-desc.png](results/01-ordem-erro-desc.png)

  ![Ordenado por taxa de erro (pior primeiro)](results/01-ordem-erro-desc.png)
- Saída completa: [results/result.json](results/result.json)
