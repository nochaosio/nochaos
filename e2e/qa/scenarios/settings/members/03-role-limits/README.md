# Settings > Members: limites de troca de papel

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:05 UTC (run `s6af1386e014`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/members/03-limites-de-papel/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 10 verificações ok, 0 falhas, 0 ressalvas de UX | 4 s

## Objetivo

Ninguém se rebaixa nem se promove sem querer: a linha do próprio dono não tem seletor de papel nem lixeira; o convite oferece Admin/Member/Viewer (nunca Owner) e a tela explica cada papel.

## Pré-condições

1. Conta `e2e-tests`, dono logado (sem outros membros)

## Passos

1. Abrir Members
2. Ler a linha `e2e-tests (you)`: badge Owner, sem select nem lixeira
3. Ler as opções do papel no convite
4. Ler o cartão Roles
5. API: `PUT /api/members/<meu id> {"role":"viewer"}` e convite com `role=owner`

## Entrada (valores exatos)

- Papel `viewer` no próprio usuário; convite `qa-s-<RUN>-owner@example.com` com `owner`

`<RUN>` nesta execução: `s6af1386e014`.

## Resultado esperado

1. Linha do dono só com badge
2. Opções Admin, Member, Viewer
3. Cartão Roles com Owner, Admin, Member, Viewer
4. API: 400 "you cannot change your own role"; convite owner 400

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /members: utilizável em < 5 s | ok | 2.4 s |
| 3 | Tela | linha do dono: badge Owner, sem seletor nem botão | ok | {"select":false,"buttons":0} |
| 4 | Tela | convite oferece Admin, Member e Viewer (sem Owner) | ok | Admin, Member, Viewer |
| 5 | Tela | cartão Roles explica os papéis | ok |  |
| 6 | API | API: dono não troca o próprio papel (400) | ok | HTTP 400 you cannot change your own role |
| 7 | API | API: convite com papel owner recusado (400) | ok | HTTP 400 role must be admin, member or viewer |
| 8 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 9 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 10 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Cartão Roles: [results/01-papeis.png](results/01-papeis.png)

  ![Cartão Roles](results/01-papeis.png)
- Saída completa: [results/result.json](results/result.json)
