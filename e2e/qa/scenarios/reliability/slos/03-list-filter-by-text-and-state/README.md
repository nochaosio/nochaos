# Reliability > SLOs: filtrar a lista por texto e por estado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:01 UTC (run `s6af137a4012`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/reliability/slos/03-lista-filtro-por-texto-e-estado/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 25 verificações ok, 0 falhas, 0 ressalvas de UX | 52 s

## Objetivo

Com vários SLOs, quem procura o que está queimando usa a busca e os filtros de estado; o estourado vem primeiro e cada filtro mostra só o que deve.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 100 requisições ao estoque (20 erros) e 100 ao perfil (sem erro)
2. Criar pela API um SLO de 99 % para cada
3. Abrir `/slos?env=qa-scn&range=1h` e digitar `<RUN>` no filtro
4. Clicar em "Breaching"
5. Clicar em "OK"
6. Clicar em "All" e digitar o nome do serviço perfil
7. Clicar na linha

## Entrada (valores exatos)

- `qa-s-<RUN>-estoque`: 100 req, 20 erros (SLI 80 %, orçamento estourado)
- `qa-s-<RUN>-perfil`: 100 req, 0 erro (SLI 100 %)
- SLOs `qa-s-<RUN>-estoque-slo` e `qa-s-<RUN>-perfil-slo`: availability 99 %, 7 dias

`<RUN>` nesta execução: `s6af137a4012`.

## Resultado esperado

1. Busca pelo RUN: 2 linhas, estoque primeiro
2. Breaching: só estoque (inclui "Budget exhausted")
3. OK: só perfil
4. Busca pelo serviço perfil: 1 linha
5. Clique abre `/slos/<id>` do perfil com 100%

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 4 | API | preview do SLO conta 100 requisições | ok | 100 (HTTP 200) |
| 5 | API | preview do SLO conta 100 requisições | ok | 100 (HTTP 200) |
| 6 | API | criar o SLO do estoque | ok | HTTP 201  |
| 7 | API | criar o SLO do perfil | ok | HTTP 201  |
| 8 | API | API: estoque breaching/exhausted, perfil ok | ok | exhausted / ok |
| 9 | UX | abrir /slos: utilizável em < 5 s | ok | 4.2 s |
| 10 | Tela | digitar "qa-s-s6af137a4012" em "Filter by name" | ok |  |
| 11 | Tela | busca pelo RUN: 2 linhas, estoque primeiro | ok | Budget exhausted qa-s-s6af137a4012-estoque-slo Availability, all operations qa-s-s6af137a4012-estoque qa-scn 99% / 7d 80% -1900% left 20.0× 20.0×  \|\| OK qa-s-s6af137a4012-perfil-slo Availability, all operations qa-s-s6 |
| 12 | Tela | cabeçalho "2 of N" | ok |  |
| 13 | Tela | clicar em "Breaching" | ok |  |
| 14 | Tela | filtro Breaching: só estoque | ok | Budget exhausted qa-s-s6af137a4012-estoque-slo Availability, all operations qa-s-s6af137a4012-estoque qa-scn 99% / 7d 80% -1900% left 20.0× 20.0×  |
| 15 | Tela | clicar em "OK" | ok |  |
| 16 | Tela | filtro OK: só perfil | ok | OK qa-s-s6af137a4012-perfil-slo Availability, all operations qa-s-s6af137a4012-perfil qa-scn 99% / 7d 100% 100% left 0× 0×  |
| 17 | Tela | clicar em "All" | ok |  |
| 18 | Tela | digitar "qa-s-s6af137a4012-perfil" em "Filter by name" | ok |  |
| 19 | Tela | busca pelo serviço perfil: 1 linha | ok | OK qa-s-s6af137a4012-perfil-slo Availability, all operations qa-s-s6af137a4012-perfil qa-scn 99% / 7d 100% 100% left 0× 0×  |
| 20 | Tela | abrir a linha "qa-s-s6af137a4012-perfil-slo" | ok |  |
| 21 | Tela | URL contém /\/slos\/f3b3a4fed72d9423/ | ok | /slos/f3b3a4fed72d9423/edit?env=qa-scn |
| 22 | Tela | detalhe do perfil com SLI 100% | ok |  |
| 23 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 24 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 25 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Busca pelo serviço perfil: [results/01-filtro.png](results/01-filtro.png)

  ![Busca pelo serviço perfil](results/01-filtro.png)
- Saída completa: [results/result.json](results/result.json)
