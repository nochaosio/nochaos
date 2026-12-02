# Alerts: editar o limiar e ver a regra recuperar

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:50 UTC (run `s6af134ff004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/alerts/02-editar-limiar-e-recuperar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 24 verificações ok, 0 falhas, 0 ressalvas de UX | 80 s

## Objetivo

Quem ajusta um alerta barulhento abre "Edit", sobe o limiar, salva e vê a regra voltar a OK, com a transição registrada no histórico do detalhe.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 40 requisições `app -> boleto`, 10 com erro (25 %)
2. Criar pela API a regra error_rate > 10 % em 15 min e esperar firing
3. Abrir o detalhe e clicar em "Edit"
4. Conferir que o limiar vem como 10 (%)
5. Trocar para 90 e clicar em "Save changes"
6. Esperar OK e conferir o histórico no detalhe

## Entrada (valores exatos)

- `qa-s-<RUN>-boleto`: 40 x `GET /boletos`, 10 com HTTP 500
- Regra `qa-s-<RUN>-boleto-erros`: > 0,1 -> editada para > 0,9

`<RUN>` nesta execução: `s6af134ff004`.

## Resultado esperado

1. Editor abre com Threshold (%) = 10 e o nome da regra
2. Depois de salvar: volta ao detalhe, API com threshold 0,9 e "> 90%" na tela
3. Regra volta a OK
4. Histórico: "Firing →" seguido de OK; API com ->firing e firing->ok

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | criar a regra pela API | ok | HTTP 201  |
| 4 | API | regra dispara (25 % > 10 %) | ok | firing 0.25 |
| 5 | UX | abrir /alerts/7c2ab77a-c702-48b9-aed6-9139e75657d8: utilizável em < 5 s | ok | 2.9 s |
| 6 | Tela | tela mostra qa-s-s6af134ff004-boleto-erros, Firing | ok |  |
| 7 | Tela | clicar em "Edit" | ok |  |
| 8 | Tela | URL contém /\/alerts\/7c2ab77a-c702-48b9-aed6-9139e75657d8\/edit/ | ok | /alerts/7c2ab77a-c702-48b9-aed6-9139e75657d8/edit |
| 9 | Tela | tela mostra Edit alert | ok |  |
| 10 | Tela | limiar carregado como 10 (%) | ok | 10 |
| 11 | Tela | nome carregado | ok | qa-s-s6af134ff004-boleto-erros |
| 12 | Tela | trocar o limiar para 90 | ok |  |
| 13 | Tela | resumo passa a "> 90%" | ok | Summary qa-s-s6af134ff004-boleto-erros warning Alert when error rate of qa-s-s6af134ff004-boleto > 90% over 15 min. Test against current data Save changes Cance |
| 14 | Tela | clicar em "Save changes" | ok |  |
| 15 | Tela | volta ao detalhe da regra | ok | /alerts/7c2ab77a-c702-48b9-aed6-9139e75657d8 |
| 16 | API | API: limiar 0,9 gravado, resto igual | ok | 0.9 900 qa-s-s6af134ff004-boleto |
| 17 | Tela | detalhe mostra o limiar > 90% | ok |  |
| 18 | API | regra volta a OK | ok | ok |
| 19 | UX | abrir /alerts/7c2ab77a-c702-48b9-aed6-9139e75657d8: utilizável em < 5 s | ok | 1.6 s |
| 20 | Tela | histórico mostra a transição Firing → OK | ok |  |
| 21 | API | API: histórico com ->firing e firing->ok | ok | firing->ok ok->firing |
| 22 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 23 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 24 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Histórico: Firing -> OK depois da edição: [results/01-historico.png](results/01-historico.png)

  ![Histórico: Firing -> OK depois da edição](results/01-historico.png)
- Saída completa: [results/result.json](results/result.json)
