# Telemetry > Telemetry flow: rota e menu com o módulo desligado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:49 UTC (run `s6af134a5001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/telemetry/flow/01-modulo-desligado-rota-e-menu/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo flow desligado para a conta (modules.flow=false)) | 6 verificações ok, 0 falhas, 1 ressalvas de UX | 7 s

## Objetivo

Conferir o que a pessoa vê quando o módulo `flow` está desligado para a conta: o item some do menu e a rota `/flow` deveria explicar que o módulo está desligado (tela bloqueada/upsell), não voltar em silêncio para a Overview.

## Pré-condições

1. Conta `e2e-tests` (Pro) com `modules.flow=false` em `/api/me`

## Passos

1. Ler `modules.flow` em `/api/me`
2. Abrir `/flow` pela URL
3. Conferir onde a navegação termina e o que a tela diz
4. Conferir se o menu lateral mostra "Telemetry flow"

## Entrada (valores exatos)

- Nenhuma

`<RUN>` nesta execução: `s6af134a5001`.

## Resultado esperado

1. Menu sem "Telemetry flow"
2. Rota `/flow`: tela que explica o módulo desligado (ressalva e defeito se redireciona em silêncio)
3. Veredito BLOQUEADO: módulo desligado para a conta

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /flow: utilizável em < 5 s | ok | 3.8 s |
| 3 | Tela | menu lateral não mostra "Telemetry flow" | ok | oculto |
| 4 | UX | rota de módulo desligado explica o motivo (tela bloqueada) | ressalva | redirecionou para / sem mensagem |
| 5 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 6 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 7 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- modules.flow: false
- /flow termina em: /: Overview All environments Past 1 hour 3 services critical Health from error rate (≥ 1% degraded, ≥ 5% critical) and Apde

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[média] Rota de módulo desligado (/flow) volta em silêncio para a Overview, sem tela de bloqueio** (já conhecido: producao-prontidao "módulos desligados voltam em silêncio"). Um link compartilhado ou favorito para /flow cai na Overview sem dizer que o módulo está desligado nem como ligar. Causa: Gate em apps/portal/src/App.jsx:65-67 faz <Navigate to="/" replace />. Datadog/New Relic mostram a página com aviso/upsell.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**BLOQUEADO**

## Evidências

- Onde /flow termina com o módulo desligado: [results/01-onde-termina.png](results/01-onde-termina.png)

  ![Onde /flow termina com o módulo desligado](results/01-onde-termina.png)
- Saída completa: [results/result.json](results/result.json)
