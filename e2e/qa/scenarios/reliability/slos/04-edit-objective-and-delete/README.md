# Reliability > SLOs: editar o objetivo e excluir

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:08 UTC (run `s6af13941009`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/reliability/slos/04-editar-objetivo-e-excluir/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 49 s

## Objetivo

Relaxar o objetivo de 99 % para 90 % pelo editor recalcula o orçamento sobre o histórico (de -400 % para 50 %), registra a versão 2, e o botão Delete do detalhe pede confirmação e remove o SLO.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 200 requisições ao login, 10 com erro
2. Criar pela API o SLO de 99 % (7 dias)
3. Abrir o detalhe e clicar em "Edit"
4. Conferir objetivo 99 e o aviso de versão 2
5. Digitar 90 em "Objective (%)" e clicar em "Save"
6. Conferir o detalhe
7. Clicar em "Delete" e confirmar

## Entrada (valores exatos)

- `qa-s-<RUN>-login`: 200 req, 10 erros (SLI 0,95)
- Objetivo 0,99 (restante -4) -> 0,90 (orçamento 20 erros, 10 gastos: restante 0,5)

`<RUN>` nesta execução: `s6af13941009`.

## Resultado esperado

1. Editor com objetivo 99 e "Saving creates version 2"
2. Depois de salvar: detalhe com orçamento 50% e "version 2"; API objective 0,9, version 2
3. Delete: volta para `/slos`, o SLO some e a API responde 404

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | preview do SLO conta 200 requisições | ok | 200 (HTTP 200) |
| 4 | API | criar o SLO pela API | ok | HTTP 201  |
| 5 | UX | abrir /slos/4b4142cbc0467138: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | detalhe antes: orçamento -400% | ok |  |
| 7 | Tela | clicar em "Edit" | ok |  |
| 8 | Tela | URL contém /\/slos\/4b4142cbc0467138\/edit/ | ok | /slos/4b4142cbc0467138/edit |
| 9 | Tela | editor carrega objetivo 99 | ok | 99 |
| 10 | Tela | aviso de nova versão | ok |  |
| 11 | Tela | digitar 90 em "Objective (%)" | ok |  |
| 12 | Tela | preview recalcula: orçamento 50% | ok |  |
| 13 | Tela | clicar em "Save" | ok |  |
| 14 | Tela | volta ao detalhe | ok | /slos/4b4142cbc0467138 |
| 15 | Tela | detalhe: orçamento 50% e versão 2 | ok |  |
| 16 | API | API: objetivo 0,9, versão 2, restante 0,5 | ok | 0.9 v2 0.5 |
| 17 | Tela | clicar em "Delete" | ok |  |
| 18 | Tela | volta para a lista | ok | /slos |
| 19 | API | API: SLO excluído responde 404 | ok |  |
| 20 | Tela | SLO some da lista | ok |  |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Depois de relaxar o objetivo para 90%: [results/01-editado.png](results/01-editado.png)

  ![Depois de relaxar o objetivo para 90%](results/01-editado.png)
- Saída completa: [results/result.json](results/result.json)
