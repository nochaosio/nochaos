# Settings > Data privacy (LGPD)

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/settings/privacy/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 20 verificações ok, 0 falhas, 1 ressalvas de UX | 14 s

## Objetivo

Verificar que a política de privacidade mascara e-mail e CPF, aplica hash a um padrão próprio e descarta atributos sensíveis na ingestão, que o "Try it" da tela mostra o efeito, e que a política original é restaurada.

## Pré-condições

1. Conta `e2e-tests`; chave no ambiente `qa-feat`
2. Atenção: a política vale para a conta toda por ~2 min (outros testes na mesma conta)

## Passos

1. Guardar a política atual
2. Testar `POST /api/privacy/test` com e-mail, CPF e `ORD-123456`
3. Padrão inválido `(a`: 400
4. Salvar a política; enviar log com e-mail no corpo e atributo `user.password`
5. Ler o log por LogsQL até vir mascarado
6. Abrir `/privacy`, digitar no "Try it" e recortar
7. Restaurar a política original

## Entrada (valores exatos)

- Política: detectores `email` e `cpf` ligados (mask), padrão `order_id` = `ORD-[0-9]{6}` (hash), drop `user.password`
- Texto de teste: `ana.silva@example.com paid ORD-123456 cpf 123.456.789-09`
- Log: `qa-privacy-<RUN> ana.silva@example.com bought ORD-654321`, atributos `user.password=hunter2`, `user.email=ana.silva@example.com`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. teste: `[REDACTED:email]`, `[REDACTED:cpf]`, sem `ORD-123456`
2. padrão inválido 400
3. log gravado sem o e-mail, sem `user.password`/`hunter2`, sem `ORD-654321`
4. tela mostra `order_id` e `user.password`
5. política restaurada

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | teste: e-mail e CPF mascarados, pedido com hash | ok | [REDACTED:email] paid hash:40319001f79af3b2 cpf [REDACTED:cpf] |
| 3 | API | padrão inválido recusado (400) | ok |  |
| 4 | API | política salva | ok | HTTP 200 |
| 5 | API | ingestão mascara o e-mail (corpo e atributo) | ok | 5 s; {"_msg":"qa-privacy-q6aed13a9 [REDACTED:email] bought hash:c9787617f7579bec","_stream":"{deployment.environment.name=\"qa-feat\",service.name=\"qa-priv-q6aed13a |
| 6 | API | ingestão descarta user.password | ok |  |
| 7 | API | ingestão aplica hash ao ORD-654321 | ok | qa-privacy-q6aed13a9 [REDACTED:email] bought hash:c9787617f7579bec |
| 8 | Tela | Data privacy: renderiza sem erro de tela | ok | 1747 chars, em /privacy |
| 9 | Tela | Data privacy: mostra os dados enviados | ok | order_id, user.password |
| 10 | UX | Data privacy [dark]: sem erros no console | ok |  |
| 11 | UX | Data privacy [dark]: sem chamadas de API falhando | ok |  |
| 12 | UX | Data privacy [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 13 | UX | Data privacy [light]: sem erros no console | ok |  |
| 14 | UX | Data privacy [light]: sem chamadas de API falhando | ok |  |
| 15 | UX | Data privacy [light]: utilizável em < 5 s | ok | 0.8 s, dados em 0.8 s |
| 16 | UX | Data privacy [mobile]: sem erros no console | ok |  |
| 17 | UX | Data privacy [mobile]: sem chamadas de API falhando | ok |  |
| 18 | UX | Data privacy [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 19 | UX | Data privacy [390px]: sem rolagem horizontal | ok | 0px |
| 20 | API | política original restaurada | ok |  |
| 21 | UX | todos os campos têm rótulo | ressalva | 10 sem rótulo |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)
- linhas gravadas sem máscara antes da política valer: 0 (propagação da política: 5 s)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/privacy` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/privacy` | desktop, tema claro | 0.8 s | 0.8 s | sim | 0 | 0 | - |
| `/privacy` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[baixa] Data privacy: campos sem rótulo acessível** (já conhecido: producao-prontidao "Campos sem rótulo: amostra em Data privacy"). 10 campo(s) sem label/aria-label/placeholder.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- "Try it" com e-mail mascarado e pedido com hash: [results/01-privacy-try-it.png](results/01-privacy-try-it.png)

  !["Try it" com e-mail mascarado e pedido com hash](results/01-privacy-try-it.png)
- Detectores ligados e padrão order_id: [results/02-privacy-detectores.png](results/02-privacy-detectores.png)

  ![Detectores ligados e padrão order_id](results/02-privacy-detectores.png)
- Atributo user.password descartado: [results/03-privacy-drop.png](results/03-privacy-drop.png)

  ![Atributo user.password descartado](results/03-privacy-drop.png)
- Atributo user.password descartado (tema claro): [results/04-privacy-drop-light.png](results/04-privacy-drop-light.png)

  ![Atributo user.password descartado (tema claro)](results/04-privacy-drop-light.png)
- Atributo user.password descartado (celular 390 px): [results/05-privacy-drop-mobile.png](results/05-privacy-drop-mobile.png)

  ![Atributo user.password descartado (celular 390 px)](results/05-privacy-drop-mobile.png)
- Saída completa: [results/result.json](results/result.json)
