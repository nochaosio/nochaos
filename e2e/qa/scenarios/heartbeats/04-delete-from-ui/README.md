# Heartbeats: excluir pela tela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:56 UTC (run `s6af13675008`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/heartbeats/04-excluir-pela-tela/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 16 verificações ok, 0 falhas, 0 ressalvas de UX | 7 s

## Objetivo

Excluir um heartbeat é reversível até a confirmação: cancelar o diálogo mantém o cartão; confirmar remove o cartão e invalida a URL de ping imediatamente.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Criar pela API um heartbeat de 1 hour e pingar uma vez
2. Abrir Heartbeats, clicar em "Delete" no cartão e CANCELAR
3. Clicar em "Delete" de novo e CONFIRMAR
4. Pingar a URL antiga

## Entrada (valores exatos)

- `{ kind: "heartbeat", window_s: 3600, config: { heartbeat: "qa-s-<RUN>-limpeza" } }`

`<RUN>` nesta execução: `s6af13675008`.

## Resultado esperado

1. Diálogo cita o nome e avisa que a URL para de funcionar
2. Cancelar: cartão continua e a API ainda tem o heartbeat
3. Confirmar: cartão some, API sem o heartbeat
4. Ping na URL antiga: 404

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | criar o heartbeat pela API | ok | HTTP 201  |
| 3 | API | ping inicial: 200 | ok |  |
| 4 | UX | abrir /heartbeats: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | tela mostra qa-s-s6af13675008-limpeza | ok |  |
| 6 | Tela | clicar em "Delete" (cancelar) | ok |  |
| 7 | Tela | diálogo cita o nome e o efeito na URL | ok | Delete the heartbeat "qa-s-s6af13675008-limpeza"? Its ping URL stops working immediately. |
| 8 | Tela | cancelar mantém o cartão | ok |  |
| 9 | API | cancelar: API ainda tem o heartbeat | ok |  |
| 10 | Tela | clicar em "Delete" (confirmar) | ok |  |
| 11 | Tela | confirmar remove o cartão | ok |  |
| 12 | API | confirmar: API sem o heartbeat | ok |  |
| 13 | API | URL antiga de ping: 404 | ok |  |
| 14 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 15 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 16 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

_sem prints_
- Saída completa: [results/result.json](results/result.json)
