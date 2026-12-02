# Heartbeats: pingar pela URL mostrada no cartão

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:56 UTC (run `s6af1365c006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/heartbeats/02-ping-pela-url-mostrada/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 17 verificações ok, 0 falhas, 0 ressalvas de UX | 24 s

## Objetivo

O job copia o curl do cartão e o executa; o heartbeat sai de "No data" para "OK" e o cartão mostra o último ping. GET também funciona e um token inválido não vaza nada (404).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Nenhuma chave de API: o token do heartbeat é a credencial

## Passos

1. Criar pela API um heartbeat de 1 hour
2. Abrir Heartbeats e ler o curl do cartão
3. Conferir o estado antes do primeiro ping
4. Executar o curl (POST) mostrado
5. Recarregar a tela
6. Fazer GET na mesma URL; POST com token desconhecido e malformado

## Entrada (valores exatos)

- `{ kind: "heartbeat", window_s: 3600, config: { heartbeat: "qa-s-<RUN>-relatorio" } }`
- Token desconhecido: `hb_` + 64 zeros; malformado: `nope`

`<RUN>` nesta execução: `s6af1365c006`.

## Resultado esperado

1. Antes: "never pinged" e badge "No data" (ou "Not evaluated")
2. curl POST: 200; depois: badge OK e "last ping" no cartão; API com last_ping_at recente
3. GET: 200
4. Token desconhecido e malformado: 404

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | criar o heartbeat pela API | ok | HTTP 201  |
| 3 | UX | abrir /heartbeats: utilizável em < 5 s | ok | 2.4 s |
| 4 | Tela | tela mostra qa-s-s6af1365c006-relatorio | ok |  |
| 5 | Tela | antes do ping: "never pinged" e No data/Not evaluated | ok | qa-s-s6af1365c006-relatorio Not evaluated critical expected every 1 hour, never pinged (arms on the first ping) History Edit Delete # ping on every run (GET als |
| 6 | Tela | cartão mostra a URL de ping | ok | https://nochaos.io/api/heartbeats/hb_fe33d6…/ping |
| 7 | API | curl -X POST da URL mostrada: 200 | ok |  |
| 8 | API | API: heartbeat OK depois do ping | ok |  |
| 9 | API | API: last_ping_at recente | ok | 2026-11-09T02:56:32.585532Z |
| 10 | UX | abrir /heartbeats: utilizável em < 5 s | ok | 1.6 s |
| 11 | Tela | depois do ping: badge OK e "last ping" no cartão | ok | qa-s-s6af1365c006-relatorio OK critical expected every 1 hour, last ping just now History Edit Delete # ping on every run (GET also works) curl -fsS -X POST htt |
| 12 | API | GET na mesma URL: 200 | ok |  |
| 13 | API | token desconhecido: 404 | ok |  |
| 14 | API | token malformado: 404 | ok |  |
| 15 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 16 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 17 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Heartbeat armado depois do primeiro ping: [results/01-cartao-ok.png](results/01-cartao-ok.png)

  ![Heartbeat armado depois do primeiro ping](results/01-cartao-ok.png)
- Saída completa: [results/result.json](results/result.json)
