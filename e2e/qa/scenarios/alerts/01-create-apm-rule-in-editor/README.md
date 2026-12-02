# Alerts: criar regra APM de taxa de erro pelo editor

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af13882004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/alerts/01-criar-regra-apm-pelo-editor/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 29 verificações ok, 0 falhas, 0 ressalvas de UX | 70 s

## Objetivo

Um usuário cria pelo formulário um alerta "taxa de erro do carrinho acima de 10 % em 15 min", confere no "Test against current data" que ele dispararia com o valor real (25 %), salva e vê a regra disparar, como num monitor APM do Datadog.

## Pré-condições

1. Conta `e2e-tests` com sessão (limite 30 regras)
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 40 requisições `loja -> carrinho`, 10 com erro
2. Esperar o carrinho no RED e na lista de serviços do editor (`/api/traces/services`)
3. Abrir Alerts e clicar em "New alert"
4. Tipo APM; Service = carrinho; Metric = Error rate; Is above; Threshold 10; Over the last 15 min; Fire after immediately; Name; Severity Critical
5. Conferir o resumo
6. Clicar em "Test against current data"
7. Clicar em "Create alert"
8. Esperar disparar e conferir o detalhe

## Entrada (valores exatos)

- `qa-s-<RUN>-carrinho`: 40 x `GET /carrinho`, 10 com HTTP 500 (25 %)
- Regra: `qa-s-<RUN>-carrinho-erros`, error rate > 10 % em 15 min, imediatamente, critical

`<RUN>` nesta execução: `s6af13882004`.

## Resultado esperado

1. Resumo "Alert when error rate of qa-s-<RUN>-carrinho > 10% over 15 min."
2. Teste: "Current value 25%: the alert would be firing"
3. Depois de criar: URL `/alerts/<id>` e a API com threshold 0,1, window 900, for 0, critical
4. Regra firing; detalhe com Firing, Current value 25% e Threshold > 10%

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | RED: 40 chamadas e 25 % de erro | ok | 40 / 0.25 |
| 4 | API | serviço disponível para o editor (/api/traces/services) | ok |  |
| 5 | UX | abrir /alerts: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | clicar em "New alert" | ok |  |
| 7 | Tela | URL contém /\/alerts\/new/ | ok | /alerts/new |
| 8 | Tela | tela mostra 1. What to watch | ok |  |
| 9 | Tela | escolher "qa-s-s6af13882004-carrinho" em "Service" | ok |  |
| 10 | Tela | escolher "Error rate" em "Metric" | ok |  |
| 11 | Tela | escolher "above" em "Is" | ok |  |
| 12 | Tela | digitar 10 em "Threshold (%)" | ok |  |
| 13 | Tela | escolher "15 min" em "Over the last" | ok |  |
| 14 | Tela | escolher "immediately" em "Fire after" | ok |  |
| 15 | Tela | digitar o nome da regra | ok |  |
| 16 | Tela | clicar em "Critical" | ok |  |
| 17 | Tela | resumo descreve a condição | ok | Summary qa-s-s6af13882004-carrinho-erros critical Alert when error rate of qa-s-s6af13882004-carrinho > 10% over 15 min. Test against current data Create alert Cancel |
| 18 | Tela | clicar em "Test against current data" | ok |  |
| 19 | Tela | teste: valor atual 25% e "would be firing" | ok | Current value 25%: the alert would be firing |
| 20 | Tela | clicar em "Create alert" | ok |  |
| 21 | Tela | URL contém /\/alerts\/[0-9a-z-]{8,}/ | ok | /alerts/ebb905fd-1403-489c-9010-ff8942b949c9 |
| 22 | API | API: regra gravada como preenchida | ok | {"n":"qa-s-s6af13882004-carrinho-erros","op":">","th":0.1,"w":900,"for":0,"sev":"critical","cfg":{"service":"qa-s-s6af13882004-carrinho","metric":"error_rate"}} |
| 23 | API | regra dispara com valor 0,25 | ok | firing 0.25 |
| 24 | UX | abrir /alerts/ebb905fd-1403-489c-9010-ff8942b949c9: utilizável em < 5 s | ok | 1.6 s |
| 25 | Tela | detalhe mostra Firing, 25% e o limiar > 10% | ok |  |
| 26 | Tela | atalho "Service <carrinho>" para investigar | ok |  |
| 27 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 28 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 29 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- opções de Service no editor: 98 opções; tem o carrinho: true

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Editor preenchido com o teste contra os dados atuais: [results/01-editor-preenchido.png](results/01-editor-preenchido.png)

  ![Editor preenchido com o teste contra os dados atuais](results/01-editor-preenchido.png)
- Detalhe: valor atual 25% acima do limiar 10%: [results/02-detalhe-firing.png](results/02-detalhe-firing.png)

  ![Detalhe: valor atual 25% acima do limiar 10%](results/02-detalhe-firing.png)
- Saída completa: [results/result.json](results/result.json)
