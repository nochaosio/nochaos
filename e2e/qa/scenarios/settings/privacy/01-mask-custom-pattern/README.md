# Settings > Data privacy: mascarar um padrão próprio

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af13872015`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/privacy/01-mascarar-padrao-proprio/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 21 verificações ok, 0 falhas, 0 ressalvas de UX | 23 s

## Objetivo

O admin cadastra o formato de um identificador interno (como um número de conta), vê o efeito no "Try it" antes de salvar e, depois de salvar, o valor não chega mais ao armazenamento: nem no corpo nem nos atributos do log.

## Pré-condições

1. Conta `e2e-tests`; chave no ambiente `qa-scn`
2. Rodar sozinho: a política vale para a conta toda (volta ao original no fim)

## Passos

1. Abrir Data privacy
2. Em "rule_name" digitar `qa_s_<RUN>`, padrão `QAS<RUN>-[0-9]{4}`, ação Mask; "Add pattern"
3. Digitar no "Try it" um texto com `QAS<RUN>-1234`
4. Clicar "Save changes"
5. Enviar log com o valor no corpo e no atributo `qa.conta`
6. Ler o log gravado (LogsQL)
7. Remover a regra pela lixeira e salvar

## Entrada (valores exatos)

- Regra `qa_s_<RUN>` = `QAS<RUN>-[0-9]{4}`, Mask
- Log: corpo `conta QAS<RUN>-1234 aprovada`, atributo `qa.conta=QAS<RUN>-1234`

`<RUN>` nesta execução: `s6af13872015`.

## Resultado esperado

1. "Try it" mostra `[REDACTED:qa_s_<RUN>]`
2. Banner "Saved."; API com a regra ligada
3. Log gravado com `[REDACTED:qa_s_<RUN>]` no corpo e no atributo, sem o valor original
4. Depois de remover: regra fora da API

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /privacy: utilizável em < 5 s | ok | 2.4 s |
| 3 | Tela | digitar "qa_s_s6af13872015" em "rule_name" | ok |  |
| 4 | Tela | digitar "QASs6af13872015-[0-9]{4}" em "Regular expression" | ok |  |
| 5 | Tela | ação mask | ok |  |
| 6 | Tela | clicar em "Add pattern" | ok |  |
| 7 | Tela | regra nova na tabela e aviso de alteração não salva | ok |  |
| 8 | Tela | "Try it" mascara antes de salvar | ok | cliente com conta [REDACTED:qa_s_s6af13872015] pagou |
| 9 | Tela | clicar em "Save changes" | ok |  |
| 10 | Tela | tela mostra Saved. New data is protected within seconds. | ok |  |
| 11 | API | API: regra salva e ligada | ok |  |
| 12 | API | ingestão de log 1 aceita (HTTP 200) | ok | HTTP 200 |
| 13 | API | log gravado sem o valor original (corpo e atributo) | ok | 9 s, 1 envio(s); {"msg":"qa-s-s6af13872015-env1 conta [REDACTED:qa_s_s6af13872015] aprovada","attr":"[REDACTED:qa_s_s6af13872015]"} |
| 14 | API | corpo e atributo com [REDACTED:<regra>] | ok | qa-s-s6af13872015-env1 conta [REDACTED:qa_s_s6af13872015] aprovada \| [REDACTED:qa_s_s6af13872015] |
| 15 | Tela | remover a regra pela lixeira | ok |  |
| 16 | Tela | clicar em "Save changes" | ok |  |
| 17 | Tela | tela mostra Saved. New data is protected within seconds. | ok |  |
| 18 | API | API: regra removida | ok |  |
| 19 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 20 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 21 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- "Try it" com o padrão mascarado: [results/01-try-it.png](results/01-try-it.png)

  !["Try it" com o padrão mascarado](results/01-try-it.png)
- Regra própria na tabela: [results/02-regra.png](results/02-regra.png)

  ![Regra própria na tabela](results/02-regra.png)
- Saída completa: [results/result.json](results/result.json)
