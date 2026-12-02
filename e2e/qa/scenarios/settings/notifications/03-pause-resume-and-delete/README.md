# Settings > Notifications: pausar, retomar e excluir um canal

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:56 UTC (run `s6af13653003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/notifications/03-pausar-retomar-e-excluir/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 10 s

## Objetivo

Durante uma manutenção, o admin pausa o canal (para de receber sem perder a configuração), retoma depois e, quando não precisa mais, exclui com confirmação.

## Pré-condições

1. Conta `e2e-tests` com sessão de admin

## Passos

1. Criar pela API um canal Discord (URL falsa bem formada), warning e acima, todos os ambientes
2. Abrir Settings > Notifications e conferir a linha
3. Clicar em "Pause"
4. Clicar em "Resume"
5. Clicar na lixeira e confirmar

## Entrada (valores exatos)

- `{ kind: "discord", name: "qa-s-<RUN>-discord-ops", min_severity: "warning", environment: "" }`

`<RUN>` nesta execução: `s6af13653003`.

## Resultado esperado

1. Linha com Discord, "Warning and critical", "All environments", Active, "Nothing sent yet"
2. Pause: badge Paused, botão vira Resume, "N active" cai 1, API enabled=false
3. Resume: Active, API enabled=true
4. Excluir: linha some, API sem o canal

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | criar canal Discord pela API | ok | HTTP 201  |
| 3 | UX | abrir /notifications: utilizável em < 5 s | ok | 2.5 s |
| 4 | Tela | tela mostra qa-s-s6af13653003-discord-ops | ok |  |
| 5 | Tela | linha: Discord, Warning and critical, All environments, Active, Nothing sent yet | ok | qa-s-s6af13653003-discord-ops Discord discord.com/…d4df Warning and critical All environments Active Nothing sent yet Send test Pause |
| 6 | Tela | clicar em "Pause" | ok |  |
| 7 | API | API: enabled=false | ok |  |
| 8 | Tela | linha: Paused e botão Resume | ok | qa-s-s6af13653003-discord-ops Discord discord.com/…d4df Warning and critical All environments Paused Nothing sent yet Send test Resume |
| 9 | Tela | contagem "N active" cai 1 | ok | 1 -> 0 |
| 10 | Tela | clicar em "Resume" | ok |  |
| 11 | API | API: enabled=true | ok |  |
| 12 | Tela | linha: Active e botão Pause | ok | qa-s-s6af13653003-discord-ops Discord discord.com/…d4df Warning and critical All environments Active Nothing sent yet Send test Pause |
| 13 | Tela | clicar na lixeira (confirm aceito) | ok |  |
| 14 | Tela | linha some depois de excluir | ok |  |
| 15 | API | API: canal excluído | ok |  |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Canal pausado: [results/01-pausado.png](results/01-pausado.png)

  ![Canal pausado](results/01-pausado.png)
- Saída completa: [results/result.json](results/result.json)
