# AI > Prices and budget: orçamento mensal estourado aparece no overview

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:10 UTC (run `s6af139a0010`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/ai/prices/03-orcamento-estourado/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 23 verificações ok, 0 falhas, 1 ressalvas de UX | 33 s

## Objetivo

Quem define um teto de gasto com LLM vê no overview o mês até agora contra o orçamento e um aviso claro quando passou; tirar o orçamento volta ao padrão (sem card).

## Pré-condições

1. Conta `e2e-tests` com sessão (owner), módulo `llm` ligado
2. Chave no ambiente `qa-scn`
3. As configurações de AI da conta são restauradas no fim

## Passos

1. Enviar 1 chamada `claude-opus-5-5` (100 000 / 10 000 tokens, $0,60) sob `qa-s-<RUN>-orcamento`
2. Em Prices and budget, digitar `0.5` em "Monthly budget" e clicar em "Save settings"
3. Abrir o LLM overview filtrado pelo serviço
4. Conferir o card "Budget this month"
5. Voltar, apagar o orçamento e salvar
6. Conferir que o card some

## Entrada (valores exatos)

- 1 x `claude-opus-5-5`: 100 000 / 10 000 tokens (lista $4 / $20) = $0,60
- Orçamento: $0,50 por mês

`<RUN>` nesta execução: `s6af139a0010`.

## Resultado esperado

1. "Saved. The AI pages use it from their next refresh."
2. API: budget.monthly_usd 0,5 e spent_usd >= 0,60
3. Card: "<gasto> of $0.50" e "Over budget: <gasto> spent of $0.50." em vermelho
4. Sem orçamento: card "Budget this month" ausente; API budget null

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão dos spans GenAI aceita (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | UX | abrir /llm-prices: utilizável em < 5 s | ok | 2.6 s |
| 4 | Tela | digitar "0.5" em "e.g. 2000" | ok |  |
| 5 | Tela | clicar em "Save settings" | ok |  |
| 6 | UX | aviso "Saved." aparece depois de salvar | ressalva | nenhum aviso em 8 s, configuração gravada |
| 7 | API | API: orçamento 0,5 gravado, resto igual | ok | {"attribution":"","monthly_budget_usd":0.5,"loop_tool_calls":5,"runaway_calls":25} |
| 8 | API | API: budget 0,5 e gasto do mês >= 0,60 (inclui a chamada) | ok | {"monthly_usd":0.5,"spent_usd":2.8556000000000004,"projected_usd":10.534048628964031,"since":"2026-11-01T00:00:00Z"} |
| 9 | UX | abrir /llm: utilizável em < 5 s | ok | 2.8 s |
| 10 | Tela | tela mostra Budget this month | ok |  |
| 11 | Tela | card mostra "$2.86 of $0.50" | ok | Budget this month since November 1, UTC Change $2.86 of $0.50 Over budget: $2.86 spent of $0.50. |
| 12 | Tela | card avisa "Over budget: $2.86 spent of $0.50." | ok | Budget this month since November 1, UTC Change $2.86 of $0.50 Over budget: $2.86 spent of $0.50. |
| 13 | Tela | aviso de estouro em vermelho (badge error) | ok | badge error |
| 14 | Tela | clicar em "Change" | ok |  |
| 15 | Tela | URL contém /\/llm-prices/ | ok | /llm-prices |
| 16 | Tela | digitar "" em "e.g. 2000" | ok |  |
| 17 | Tela | clicar em "Save settings" | ok |  |
| 18 | API | API: orçamento 0 (sem orçamento) | ok | {"attribution":"","monthly_budget_usd":0,"loop_tool_calls":5,"runaway_calls":25} |
| 19 | UX | abrir /llm: utilizável em < 5 s | ok | 2.0 s |
| 20 | Tela | tela mostra Spend in the range | ok |  |
| 21 | Tela | sem orçamento, o card some | ok |  |
| 22 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 23 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 24 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- configurações antes: {"attribution":"","monthly_budget_usd":0,"loop_tool_calls":5,"runaway_calls":25}

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Prices and budget: "Save settings" não confirma (aviso "Saved." some na hora)**. Ao salvar, SettingsForm marca saved=true e chama onSaved -> data.reload(); o form tem key={JSON.stringify(data.data.settings)} (apps/portal/src/pages/LlmPrices.jsx), então com as configurações novas a key muda, o form é remontado e o estado "saved" se perde. O usuário não vê confirmação nenhuma (a gravação acontece).
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Orçamento do mês estourado: [results/01-estourado.png](results/01-estourado.png)

  ![Orçamento do mês estourado](results/01-estourado.png)
- Saída completa: [results/result.json](results/result.json)
