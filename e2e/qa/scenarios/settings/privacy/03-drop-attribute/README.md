# Settings > Data privacy: descartar um atributo sensível

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:06 UTC (run `s6af138a0017`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/privacy/03-descartar-atributo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 18 s

## Objetivo

O admin manda descartar um atributo (como um header de autorização): ele deixa de ser gravado, enquanto os demais atributos do mesmo log continuam, e remover da lista volta a gravar.

## Pré-condições

1. Conta `e2e-tests`; chave no ambiente `qa-scn`
2. Rodar sozinho (política da conta, restaurada no fim)

## Passos

1. Abrir Data privacy, digitar `qa.s.<RUN>.segredo` em "attribute key" e clicar Add
2. Salvar
3. Enviar log com `qa.s.<RUN>.segredo=hunter2` e `qa.s.<RUN>.publico=ok`
4. Ler o log gravado
5. Tirar a etiqueta (x) e salvar

## Entrada (valores exatos)

- Atributos `qa.s.<RUN>.segredo=hunter2`, `qa.s.<RUN>.publico=ok`

`<RUN>` nesta execução: `s6af138a0017`.

## Resultado esperado

1. Etiqueta do atributo em "Drop attributes"; contador de controles ativos +1
2. Log gravado sem `segredo`/`hunter2` e com `publico=ok`
3. Depois de remover: API sem o atributo na lista

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /privacy: utilizável em < 5 s | ok | 2.3 s |
| 3 | Tela | digitar "qa.s.s6af138a0017.segredo" em "attribute key" | ok |  |
| 4 | Tela | clicar em "Add" | ok |  |
| 5 | Tela | etiqueta do atributo e aviso de não salvo | ok |  |
| 6 | Tela | contador de controles ativos +1 | ok | 0 -> 1 |
| 7 | Tela | clicar em "Save changes" | ok |  |
| 8 | Tela | tela mostra Saved. New data is protected within seconds. | ok |  |
| 9 | API | API: atributo na lista de descarte | ok |  |
| 10 | API | ingestão de log 1 aceita (HTTP 200) | ok | HTTP 200 |
| 11 | API | atributo descartado não é gravado | ok | 9 s, 1 envio(s) |
| 12 | API | os outros atributos seguem gravados | ok | "ok" |
| 13 | Tela | clicar em "Save changes" | ok |  |
| 14 | Tela | tela mostra Saved. New data is protected within seconds. | ok |  |
| 15 | API | API: atributo fora da lista | ok |  |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Atributo na lista de descarte: [results/01-drop.png](results/01-drop.png)

  ![Atributo na lista de descarte](results/01-drop.png)
- Saída completa: [results/result.json](results/result.json)
