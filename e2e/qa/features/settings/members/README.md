# Settings > Members

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/settings/members/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 15 verificações ok, 0 falhas, 2 ressalvas de UX | 7 s

## Objetivo

Verificar a tela e a API de membros numa conta pessoal: o dono listado, a explicação de que membros são de contas empresa e o comportamento do convite. Convites de conta empresa dependem de e-mail (B7) e não são exercidos aqui.

## Pré-condições

1. Conta `e2e-tests` (pessoal, plano Pro, max_members 8)

## Passos

1. `GET /api/members`
2. `POST /api/members/invitations` com `qa-invite-<RUN>@example.com`
3. Abrir `/members` (escuro, claro, celular) e conferir o texto (Pro pessoal tem 8 assentos: tela completa)
4. Procurar o texto "People with access to ." (problema conhecido)
5. Conferir se o menu de Settings mostra "Members" para conta pessoal

## Entrada (valores exatos)

- convite: `{ "email": "qa-invite-<RUN>@example.com", "role": "member" }`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. dono `e2e-tests` com papel owner
2. convite recusado em conta pessoal (4xx com motivo) ou criado e revogado
3. tela lista o dono (conta com assentos) ou explica que membros são de contas empresa
4. sem "People with access to ."

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | dono listado | ok | ["e2e-tests:owner"] |
| 3 | API | convite criado | ok | HTTP 201 |
| 4 | Tela | Members: renderiza sem erro de tela | ok | 551 chars, em /members |
| 5 | Tela | Members: mostra os dados enviados | ok | e2e-tests |
| 6 | UX | Members [dark]: sem erros no console | ok |  |
| 7 | UX | Members [dark]: sem chamadas de API falhando | ok |  |
| 8 | UX | Members [dark]: utilizável em < 5 s | ok | 0.6 s, dados em 0.6 s |
| 9 | UX | Members [light]: sem erros no console | ok |  |
| 10 | UX | Members [light]: sem chamadas de API falhando | ok |  |
| 11 | UX | Members [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 12 | UX | Members [mobile]: sem erros no console | ok |  |
| 13 | UX | Members [mobile]: sem chamadas de API falhando | ok |  |
| 14 | UX | Members [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 15 | UX | Members [390px]: sem rolagem horizontal | ok | 0px |
| 16 | UX | sem "People with access to ." (nome vazio) | ressalva | texto presente |
| 17 | UX | página de membros alcançável pelo menu de Settings | ressalva | ausente no menu, mas a página funciona e aceita convites |

Observações da execução:

- tipo e limite: personal, max_members 8
- convite: conta personal com 8 assentos aceita convite (HTTP 201); convite revogado em seguida. O e-mail do convite não sai do cluster (B7).
- link Members no menu de Settings: ausente

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/members` | desktop, tema escuro | 0.6 s | 0.6 s | sim | 0 | 0 | - |
| `/members` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/members` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[baixa] Members: "People with access to ." em conta pessoal** (já conhecido: producao-prontidao (Members.jsx:66, 94, 98)). Confirmado.
- **[baixa] Members: conta pessoal com assentos (Pro, 8) tem a página e aceita convites, mas o item não aparece no menu de Settings**. Só se chega por /members digitado. Ou mostrar no menu, ou deixar claro que convites são de contas empresa.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Convidar colega: [results/01-members-tela.png](results/01-members-tela.png)

  ![Convidar colega](results/01-members-tela.png)
- Cabeçalho "People with access to ...": [results/02-members-cabecalho.png](results/02-members-cabecalho.png)

  ![Cabeçalho "People with access to ..."](results/02-members-cabecalho.png)
- Convidar colega (tema claro): [results/03-members-tela-light.png](results/03-members-tela-light.png)

  ![Convidar colega (tema claro)](results/03-members-tela-light.png)
- Convidar colega (celular 390 px): [results/04-members-tela-mobile.png](results/04-members-tela-mobile.png)

  ![Convidar colega (celular 390 px)](results/04-members-tela-mobile.png)
- Saída completa: [results/result.json](results/result.json)
