# Settings > Data privacy: validação dos campos e alteração não salva

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:06 UTC (run `s6af138b2018`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/privacy/04-validacao-e-alteracao-nao-salva/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 24 verificações ok, 0 falhas, 1 ressalvas de UX | 14 s

## Objetivo

Erros de digitação numa política de privacidade são caros: a tela tem de explicar regex inválida, padrão que apaga tudo e atributos que a plataforma exige, e nada pode valer sem "Save changes".

## Pré-condições

1. Conta `e2e-tests`

## Passos

1. Digitar `qa_s_<RUN>` e o padrão `(a`
2. Trocar o padrão por `x*`
3. Digitar `service.name` em "attribute key"
4. Digitar `a$b`
5. Adicionar um padrão válido e recarregar sem salvar
6. API: `POST /api/privacy/test` com o padrão `(a`

## Entrada (valores exatos)

- Padrões `(a`, `x*`, `QAS<RUN>-[0-9]{4}`; atributos `service.name`, `a$b`

`<RUN>` nesta execução: `s6af138b2018`.

## Resultado esperado

1. "Invalid regular expression." e "Add pattern" desabilitado
2. "The pattern must not match empty text."
3. "service.name is required by the platform." e Add desabilitado
4. "Use letters, digits and . _ - / only."
5. Aviso "You have unsaved changes."; depois de recarregar a regra não existe (tela e API)
6. API 400

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /privacy: utilizável em < 5 s | ok | 2.3 s |
| 3 | Tela | digitar "qa_s_s6af138b2018" em "rule_name" | ok |  |
| 4 | Tela | digitar "(a" em "Regular expression" | ok |  |
| 5 | Tela | tela mostra Invalid regular expression. | ok |  |
| 6 | Tela | "Add pattern" desabilitado com regex inválida | ok |  |
| 7 | Tela | digitar "x*" em "Regular expression" | ok |  |
| 8 | Tela | tela mostra The pattern must not match empty text. | ok |  |
| 9 | Tela | digitar "service.name" em "attribute key" | ok |  |
| 10 | Tela | tela mostra service.name is required by the platform. | ok |  |
| 11 | Tela | Add do atributo desabilitado | ok |  |
| 12 | Tela | digitar "a$b" em "attribute key" | ok |  |
| 13 | Tela | tela mostra Use letters, digits and . _ - / only. | ok |  |
| 14 | Tela | digitar "" em "attribute key" | ok |  |
| 15 | Tela | digitar "QASs6af138b2018-[0-9]{4}" em "Regular expression" | ok |  |
| 16 | Tela | clicar em "Add pattern" | ok |  |
| 17 | Tela | tela mostra You have unsaved changes. | ok |  |
| 18 | UX | abrir /privacy: utilizável em < 5 s | ok | 1.4 s |
| 19 | Tela | sem salvar, a regra some ao recarregar | ok |  |
| 20 | API | API sem a regra não salva | ok |  |
| 21 | UX | avisa antes de sair com alterações não salvas | ressalva | recarregar descarta a regra sem beforeunload/confirm (Privacy.jsx só mostra o banner) |
| 22 | API | API recusa regex inválida (400) | ok | HTTP 400 rule qa_s_bad: invalid pattern: error parsing regexp: missing closing ): `(a` |
| 23 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 24 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 25 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Mensagens de validação: [results/01-validacao.png](results/01-validacao.png)

  ![Mensagens de validação](results/01-validacao.png)
- Saída completa: [results/result.json](results/result.json)
