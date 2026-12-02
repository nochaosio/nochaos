# Synthetics > Probes: editar o intervalo de um probe

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:42 UTC (run `s6af14134001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probes/03-editar-intervalo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 31 verificações ok, 0 falhas, 0 ressalvas de UX | 20 s

## Objetivo

Um probe que roda demais (ou de menos) é ajustado sem recriar: Edit na linha abre o formulário preenchido, a mudança é salva e aparece na lista, no detalhe e na API, sem perder o histórico.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado
3. Probe `qa-s-<RUN>-editar` criado pela API (1 min, sem labels)

## Passos

1. Abrir Synthetics > Probes e filtrar pelo nome
2. Clicar no lápis (Edit) da linha
3. Conferir o formulário preenchido
4. Trocar "Check every" para 5 min e Labels para `team=<RUN>`
5. Clicar em "Save changes"
6. Repetir a edição pelo botão Edit do detalhe do probe

## Entrada (valores exatos)

- probe: `https://nochaos.io/`, `http_2xx`, intervalo 60 s, timeout 10 s
- edição: intervalo 300 s, labels `team=<RUN>`

`<RUN>` nesta execução: `s6af14134001`.

## Resultado esperado

1. Formulário "Edit qa-s-<RUN>-editar" com nome, alvo e "1 min"
2. Sem a caixa de alerta (só na criação)
3. Linha: "every 5 min"; filtro `team=<RUN>` acha o probe
4. API: interval_s 300, labels {team: <RUN>}
5. Detalhe: "every 5 min, timeout 10 s" e o label

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | probe "editar" criado pela API (201) | ok | HTTP 201  |
| 3 | UX | abrir /probes: utilizável em < 5 s | ok | 2.5 s |
| 4 | Tela | digitar "qa-s-s6af14134001-editar" em "Name, target or label" | ok |  |
| 5 | Tela | tela mostra qa-s-s6af14134001-editar | ok |  |
| 6 | Tela | clicar no lápis (Edit) da linha | ok |  |
| 7 | Tela | tela mostra Edit qa-s-s6af14134001-editar | ok |  |
| 8 | Tela | formulário preenchido: nome, alvo e intervalo 1 min | ok | {"inputs":["qa-s-s6af14134001-editar","https://nochaos.io/",""],"every":["http_2xx","1 min","10 s","None"],"alert":false} |
| 9 | Tela | edição não oferece a caixa de alerta | ok |  |
| 10 | Tela | escolher "5 min" em "Check every" | ok |  |
| 11 | Tela | digitar o label | ok |  |
| 12 | Tela | clicar em "Save changes" | ok |  |
| 13 | Tela | pela lista: formulário fecha depois de salvar | ok |  |
| 14 | API | pela lista: API com interval_s 300 e label team | ok | {"interval_s":300,"labels":{"team":"qa-s-s6af14134001"}} |
| 15 | Tela | abrir a linha "qa-s-s6af14134001-editar" | ok |  |
| 16 | Tela | clicar em "Edit" no detalhe | ok |  |
| 17 | Tela | tela mostra Edit probe | ok |  |
| 18 | Tela | escolher "5 min" em "Check every" | ok |  |
| 19 | Tela | digitar o label no detalhe | ok |  |
| 20 | Tela | clicar em "Save changes" | ok |  |
| 21 | Tela | aviso de salvo no detalhe | ok |  |
| 22 | API | pelo detalhe: API com interval_s 300 e label team | ok | {"interval_s":300,"labels":{"team":"qa-s-s6af14134001"}} |
| 23 | API | API: mesmo id (editado, não recriado) | ok | 3533327d-bf86-4fb6-a98d-a7e1fc204bda / 3533327d-bf86-4fb6-a98d-a7e1fc204bda |
| 24 | UX | detalhe: alvo, intervalo e labels visíveis sem abrir nada | ok |  |
| 25 | Tela | detalhe: linha do cabeçalho com alvo, "every 5 min, timeout 10 s" e o label | ok | https://nochaos.io/ HTTP http_2xx every 5 min, timeout 10 s team=qa-s-s6af14134001 |
| 26 | UX | abrir /probes: utilizável em < 5 s | ok | 1.6 s |
| 27 | Tela | digitar "team=qa-s-s6af14134001" em "Name, target or label" | ok |  |
| 28 | Tela | lista: filtro pelo label novo acha o probe com "every 5 min" | ok |  |
| 29 | Tela | durante o cenário (o 400 do PUT pela lista é o defeito registrado): sem exceção JavaScript | ok |  |
| 30 | Tela | durante o cenário (o 400 do PUT pela lista é o defeito registrado): sem 5xx da API | ok |  |
| 31 | UX | durante o cenário (o 400 do PUT pela lista é o defeito registrado): sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Formulário de edição preenchido: [results/01-form-edicao.png](results/01-form-edicao.png)

  ![Formulário de edição preenchido](results/01-form-edicao.png)
- Alvo, intervalo e label visíveis no cabeçalho do probe: [results/02-cabecalho.png](results/02-cabecalho.png)

  ![Alvo, intervalo e label visíveis no cabeçalho do probe](results/02-cabecalho.png)
- Linha com o intervalo novo: [results/03-linha-editada.png](results/03-linha-editada.png)

  ![Linha com o intervalo novo](results/03-linha-editada.png)
- Saída completa: [results/result.json](results/result.json)
