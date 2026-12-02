# APM > Failure patterns: estados vazios e filtro de serviço

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:42 UTC (run `s6af14f32003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/failure-patterns/03-estados-vazios-e-filtro-de-servico/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 7 s

## Objetivo

Quem chega por um link de serviço sem episódios, ou digita um filtro que não casa, tem que entender o porquê e conseguir voltar à lista completa.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir `/failure-patterns?env=qa-vazio` (ambiente sem dados)
2. Abrir `/failure-patterns?service=<svc sem episódios>`
3. Conferir o chip do serviço e clicar em "Clear"
4. Digitar `zzz-<RUN>` em "Filter by service or text"

## Entrada (valores exatos)

- Nenhum dado enviado; `qa-s-<RUN>-nada` não existe

`<RUN>` nesta execução: `s6af14f32003`.

## Resultado esperado

1. Ambiente vazio: "No failure patterns in this range" com a explicação de como os padrões são achados
2. Com service: chip com o nome e botão Clear; Clear tira `service=` da URL
3. Filtro de texto sem resultado: "Nothing matches these filters"

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API: nenhum padrão para o serviço inexistente | ok | HTTP 200, 0 |
| 3 | UX | abrir /failure-patterns: utilizável em < 5 s | ok | 2.4 s |
| 4 | Tela | ambiente vazio: estado vazio com explicação | ok |  |
| 5 | UX | abrir /failure-patterns: utilizável em < 5 s | ok | 1.6 s |
| 6 | Tela | chip do serviço com Clear | ok |  |
| 7 | Tela | Timeline diz "involving <svc>" | ok |  |
| 8 | Tela | clicar em "Clear" | ok |  |
| 9 | Tela | Clear tira service= da URL | ok | /failure-patterns?range=1h&theme=kanagawa |
| 10 | Tela | Timeline volta a "episodes per caller → callee" | ok |  |
| 11 | Tela | digitar "zzz-qa-s-s6af14f32003-nada" em "Filter by service or text" | ok |  |
| 12 | Tela | filtro sem resultado: "Nothing matches these filters" | ok |  |
| 13 | Tela | filtro sem resultado: nenhuma linha | ok |  |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Ambiente sem padrões: [results/01-vazio-env.png](results/01-vazio-env.png)

  ![Ambiente sem padrões](results/01-vazio-env.png)
- Filtro de serviço vindo do link: [results/02-chip-servico.png](results/02-chip-servico.png)

  ![Filtro de serviço vindo do link](results/02-chip-servico.png)
- Saída completa: [results/result.json](results/result.json)
