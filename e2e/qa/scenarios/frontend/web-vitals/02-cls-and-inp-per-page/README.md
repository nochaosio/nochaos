# Frontend > Web vitals: CLS e INP por página batem com o medido no navegador

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:10 UTC (run `s6af139c1013`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/web-vitals/02-cls-e-inp-por-pagina/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 14 verificações ok, 0 falhas, 0 ressalvas de UX | 44 s

## Objetivo

Um banner sem espaço reservado (CLS) e um botão que trava a thread principal (INP) são os problemas que a equipe de front procura na tabela Pages; os p75 precisam refletir as visitas reais, incluindo as visitas sem problema.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado
2. Snippet do navegador com a chave do ambiente `qa-scn`

## Passos

1. Servir `/layout-<RUN>` (com `?shift=1` um banner de 400 px entra no topo 800 ms depois) e `/botao-<RUN>` (clique roda 300 ms de JavaScript síncrono)
2. 4 visitantes em `/layout` (2 sem e 2 com o banner), viewport 1280x800
3. 3 visitantes em `/botao`, cada um clica no botão
4. Conferir valores guardados x oráculo e os p75 da API
5. Abrir Frontend > Web vitals e conferir as colunas CLS e INP das duas linhas

## Entrada (valores exatos)

- CLS do banner: fração de impacto 1 x distância 400/1280 = 0,3125 (poor); páginas sem banner: CLS 0
- p75 esperado de CLS = percentile_cont(0,75) de [0, 0, s, s] = s
- INP: clique com 300 ms de trabalho síncrono (≈ 300 a 350 ms, needs improvement)

`<RUN>` nesta execução: `s6af139c1013`.

## Resultado esperado

1. CLS guardado = oráculo (±0,001), 4 amostras (as estáveis contam como 0)
2. API `/layout`: cls_p75 = p75 das 4 visitas, rating poor
3. INP guardado ≈ oráculo (±24 ms), API `/botao` inp_p75 = p75 dos guardados
4. Tela: colunas CLS e INP = API formatada, rating Poor em `/layout`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | oráculo: CLS ≈ 0,3125 com banner e 0 sem | ok | [0,0,0.3125,0.3125] |
| 3 | API | 7 sessões do run registradas | ok | 7 |
| 4 | API | CLS guardado = oráculo (±0,001), inclusive os zeros | ok | {"guardado":[0,0,0.313,0.313],"oraculo":[0,0,0.3125,0.3125]} |
| 5 | API | INP guardado ≈ oráculo (±24 ms) | ok | {"guardado":[304,304,304],"oraculo":[304,304,304]} |
| 6 | API | API /layout: cls_p75 = 0.313, rating poor | ok | {"cls_p75":0.313,"rating":"poor"} |
| 7 | API | API /botao: inp_p75 = 304 (needs-improvement) | ok | {"inp_p75":304,"rating":"needs-improvement"} |
| 8 | UX | abrir /rum: utilizável em < 5 s | ok | 2.8 s |
| 9 | Tela | tela mostra /layout-s6af139c1013, /botao-s6af139c1013 | ok |  |
| 10 | Tela | linha /layout: CLS 0.313, rating Poor | ok | ["/layout-s6af139c1013 http://127.0.0.1:40589","Poor","407 ms","—","0.313","2 ms","415 ms","4","4","0%"] |
| 11 | Tela | linha /botao: INP 304 ms, rating Needs work | ok | ["/botao-s6af139c1013 http://127.0.0.1:40589","Needs work","474 ms","304 ms","0.000","2 ms","478 ms","3","3","0%"] |
| 12 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 13 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 14 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- site local: http://127.0.0.1:40589
- oráculo: {"cls":[0,0,0.3125,0.3125],"inp":[304,304,304]}

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Pages: CLS da página com banner e INP do botão lento: [results/01-pages.png](results/01-pages.png)

  ![Pages: CLS da página com banner e INP do botão lento](results/01-pages.png)
- Saída completa: [results/result.json](results/result.json)
