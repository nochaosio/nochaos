# Settings > Data privacy: hash agrupável de um padrão próprio

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af13889016`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/privacy/02-hash-agrupavel/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 20 verificações ok, 0 falhas, 0 ressalvas de UX | 23 s

## Objetivo

Com "Hash (groupable)" o dado some, mas o mesmo cliente continua contável: o mesmo valor vira sempre o mesmo hash e valores diferentes viram hashes diferentes, na tela de teste e no dado gravado.

## Pré-condições

1. Conta `e2e-tests`; chave no ambiente `qa-scn`
2. Rodar sozinho (política da conta, restaurada no fim)

## Passos

1. Abrir Data privacy e adicionar `qa_s_<RUN>` = `QAS<RUN>-[0-9]{4}` com ação Hash
2. "Try it" com `QAS<RUN>-1234` duas vezes e `QAS<RUN>-9999`
3. Salvar
4. Enviar log com os três valores no corpo
5. Ler o log gravado
6. Remover a regra e salvar

## Entrada (valores exatos)

- Corpo `a=QAS<RUN>-1234 b=QAS<RUN>-1234 c=QAS<RUN>-9999`

`<RUN>` nesta execução: `s6af13889016`.

## Resultado esperado

1. Try it: `hash:...` igual para a e b, diferente para c
2. Log gravado com os mesmos hashes da tela de teste e sem os valores
3. Regra removida no fim

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /privacy: utilizável em < 5 s | ok | 2.3 s |
| 3 | Tela | digitar "qa_s_s6af13889016" em "rule_name" | ok |  |
| 4 | Tela | digitar "QASs6af13889016-[0-9]{4}" em "Regular expression" | ok |  |
| 5 | Tela | ação hash | ok |  |
| 6 | Tela | clicar em "Add pattern" | ok |  |
| 7 | Tela | regra nova na tabela e aviso de alteração não salva | ok |  |
| 8 | Tela | "Try it": mesmo valor -> mesmo hash, outro valor -> outro hash | ok | a=hash:de7892b66a656c2c b=hash:de7892b66a656c2c c=hash:654870c34389cfa3 |
| 9 | Tela | clicar em "Save changes" | ok |  |
| 10 | Tela | tela mostra Saved. New data is protected within seconds. | ok |  |
| 11 | API | ingestão de log 1 aceita (HTTP 200) | ok | HTTP 200 |
| 12 | API | log gravado com hash, sem os valores | ok | 9 s; qa-s-s6af13889016-env1 a=hash:de7892b66a656c2c b=hash:de7892b66a656c2c c=hash:654870c34389cfa3 |
| 13 | API | hashes gravados == hashes do "Try it" (estáveis) | ok | de7892b66a656c2c,de7892b66a656c2c,654870c34389cfa3 vs de7892b66a656c2c,de7892b66a656c2c,654870c34389cfa3 |
| 14 | Tela | remover a regra pela lixeira | ok |  |
| 15 | Tela | clicar em "Save changes" | ok |  |
| 16 | Tela | tela mostra Saved. New data is protected within seconds. | ok |  |
| 17 | API | API: regra removida | ok |  |
| 18 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 19 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 20 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- "Try it" com hash: [results/01-try-it-hash.png](results/01-try-it-hash.png)

  !["Try it" com hash](results/01-try-it-hash.png)
- Saída completa: [results/result.json](results/result.json)
