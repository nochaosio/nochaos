# Settings > Members: convidar um colega e revogar o convite

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af13855012`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/members/01-convidar-e-revogar-convite/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 17 verificações ok, 0 falhas, 1 ressalvas de UX | 13 s

## Objetivo

O admin convida alguém com um papel, vê o convite em "Open invitations" ocupando um assento e consegue revogar antes do aceite.

## Pré-condições

1. Conta `e2e-tests` (Pro, 8 assentos), dono logado

## Passos

1. Abrir Settings > Members e ler "N of 8 seats"
2. Digitar `qa-s-<RUN>@example.com` em E-mail, escolher Viewer e clicar "Send invitation"
3. Conferir o banner, a linha em "Open invitations" e o contador
4. Clicar Revoke na linha do convite
5. Conferir que sumiu da tela e da API e o contador voltou

## Entrada (valores exatos)

- E-mail `qa-s-<RUN>@example.com`, papel `viewer`

`<RUN>` nesta execução: `s6af13855012`.

## Resultado esperado

1. Banner "Invitation sent to qa-s-<RUN>@example.com"
2. Linha com o e-mail, badge Viewer e "expires"
3. Contador +1
4. Depois de Revoke: linha some, API sem o convite, contador volta

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /members: utilizável em < 5 s | ok | 2.8 s |
| 3 | Tela | Tip do cabeçalho: "1 of 8 seats" | ok | People with access to . 1 of 8 seats on the Pro plan (open invitations count). |
| 4 | Tela | digitar "qa-s-s6af13855012@example.com" em "input[type=email]" | ok |  |
| 5 | Tela | papel Viewer | ok |  |
| 6 | Tela | clicar em "Send invitation" | ok |  |
| 7 | Tela | tela mostra Invitation sent to qa-s-s6af13855012@example.com | ok |  |
| 8 | Tela | convite listado em Open invitations | ok |  |
| 9 | API | API: convite pendente com papel viewer | ok | {"role":"viewer","expires_at":"2026-11-16T03:05:00.269506Z"} |
| 10 | Tela | convite ocupa um assento | ok | People with access to . 2 of 8 seats on the Pro plan (open invitations count). |
| 11 | Tela | revogar o convite | ok |  |
| 12 | UX | revogar convite pede confirmação (como remover membro) | ressalva | Revoke age no clique, sem confirm (Members.jsx, botão Revoke das invitations) |
| 13 | Tela | convite some de Open invitations | ok |  |
| 14 | API | API sem o convite | ok |  |
| 15 | Tela | contador volta | ok | People with access to . 1 of 8 seats on the Pro plan (open invitations count). |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Members: "People with access to ." numa conta pessoal (nome da organização vazio)**. Subtítulo: "People with access to . 2 of 8 seats on the Pro plan (open invitations count)." (Members.jsx usa me.tenant.org_name, vazio em conta pessoal).
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Convite pendente: [results/01-convite.png](results/01-convite.png)

  ![Convite pendente](results/01-convite.png)
- Saída completa: [results/result.json](results/result.json)
