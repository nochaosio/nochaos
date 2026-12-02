# Heartbeats: silêncio dispara e o próximo ping recupera

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:06 UTC (run `s6af138c9006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/heartbeats/03-silencio-dispara-e-recupera/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 120 s

## Objetivo

O dead man's switch funciona: depois do primeiro ping, um minuto sem ping dispara o alerta (cartão "Firing" com o tempo de silêncio), o próximo ping recupera e o histórico do alerta mostra as transições.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Criar pela API um heartbeat de 1 min, grace 0
2. Pingar uma vez e esperar OK
3. Ficar sem pingar até disparar (até ~3 min)
4. Abrir Heartbeats e conferir o cartão
5. Pingar de novo e esperar OK
6. Clicar em "History" no cartão

## Entrada (valores exatos)

- `{ kind: "heartbeat", window_s: 60, for_s: 0, config: { heartbeat: "qa-s-<RUN>-fila" } }`

`<RUN>` nesta execução: `s6af138c9006`.

## Resultado esperado

1. OK depois do 1º ping
2. Firing depois de ~60 s de silêncio; cartão com badge Firing e "silent for N min"
3. OK de novo depois do ping
4. "History" abre `/alerts/<id>` com OK → Firing e Firing → OK; API idem

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | criar o heartbeat pela API | ok | HTTP 201  |
| 3 | API | 1º ping: 200 | ok |  |
| 4 | API | OK depois do 1º ping | ok |  |
| 5 | API | dispara depois do silêncio | ok | após 62 s; silêncio 104 s |
| 6 | UX | abrir /heartbeats: utilizável em < 5 s | ok | 2.5 s |
| 7 | Tela | tela mostra qa-s-s6af138c9006-fila | ok |  |
| 8 | Tela | cartão: Firing e "silent for N min" | ok | qa-s-s6af138c9006-fila Firing critical expected every 1 min, last ping 1 min ago, silent for 2 min History Edit Delete # ping on every run (GET also works) curl -fsS -X POST https://nochaos.io/ap |
| 9 | API | ping de novo: 200 | ok |  |
| 10 | API | volta a OK no próximo ping | ok |  |
| 11 | UX | abrir /heartbeats: utilizável em < 5 s | ok | 1.6 s |
| 12 | Tela | clicar em "History" no cartão | ok |  |
| 13 | Tela | URL contém /\/alerts\/7aec5c6d-6fcb-4b0a-97ce-f4c11dcd62e2/ | ok | /alerts/7aec5c6d-6fcb-4b0a-97ce-f4c11dcd62e2 |
| 14 | Tela | histórico com OK → Firing e Firing → OK | ok |  |
| 15 | API | API: histórico ok->firing e firing->ok | ok | firing->ok ok->firing |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Heartbeat disparando por silêncio: [results/01-cartao-firing.png](results/01-cartao-firing.png)

  ![Heartbeat disparando por silêncio](results/01-cartao-firing.png)
- Histórico do heartbeat: [results/02-historico.png](results/02-historico.png)

  ![Histórico do heartbeat](results/02-historico.png)
- Saída completa: [results/result.json](results/result.json)
