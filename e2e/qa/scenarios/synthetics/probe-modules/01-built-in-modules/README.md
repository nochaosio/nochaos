# Synthetics > Probe modules: lista dos módulos built-in

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:00 UTC (run `s6af13759010`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probe-modules/01-modulos-built-in/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 9 s

## Objetivo

Antes de criar um probe, o usuário confere quais formas de checar já existem (como os módulos do blackbox_exporter): nome, prober e o que cada um exige; built-ins não se editam nem se apagam, só se duplicam.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado

## Passos

1. Consultar `GET /api/probe-modules`
2. Abrir Synthetics > Probe modules
3. Ler o cartão "Built-in modules"
4. Conferir os botões de cada linha
5. Clicar em "Duplicate" no `http_2xx`
6. Clicar em "Cancel"

## Entrada (valores exatos)

- built-ins esperados: `http_2xx`, `http_post_2xx`, `http_head`, `tcp_connect`, `tls_connect`, `icmp`, `dns_a`

`<RUN>` nesta execução: `s6af13759010`.

## Resultado esperado

1. API: 7 built-ins com esses nomes
2. Cartão "Built-in modules (7)" com as 7 linhas
3. http_2xx: tag HTTP, "GET, expects 2xx", 0 probes; icmp: "3 pings, one reply is enough"
4. Built-ins: Duplicate sim, Edit/Delete não
5. Duplicate: editor "New module" com nome `http-2xx-custom` e prober HTTP

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API: os 7 built-ins | ok | http_2xx, http_post_2xx, http_head, tcp_connect, tls_connect, icmp, dns_a |
| 3 | UX | abrir /probe-modules: utilizável em < 5 s | ok | 4.4 s |
| 4 | Tela | tela mostra Built-in modules (7), http_2xx, http_post_2xx, http_head, tcp_connect, tls_connect, icmp, dns_a | ok |  |
| 5 | Tela | cartão built-in com 7 linhas | ok | 7 |
| 6 | Tela | http_2xx: HTTP, "GET, expects 2xx" | ok | http_2xx HTTP GET the URL, follow redirects, expect a 2xx status. \| GET, expects 2xx \| 0 \| Duplicate |
| 7 | Tela | icmp: "3 pings, one reply is enough" | ok | icmp ICMP (ping) Ping the host (3 echo requests); up when one is answered. \| 3 pings, one reply is enough \| 0 \| Duplicate |
| 8 | Tela | dns_a: registro A e servidor | ok | A at 1.1.1.1, needs an answer |
| 9 | Tela | built-ins: só Duplicate (sem Edit nem Delete) | ok |  |
| 10 | Tela | clicar em Duplicate no http_2xx | ok |  |
| 11 | Tela | tela mostra New module, Request headers, Test module | ok |  |
| 12 | Tela | cópia com nome http-2xx-custom | ok | http-2xx-custom |
| 13 | Tela | cópia com prober HTTP | ok | HTTP |
| 14 | Tela | clicar em "Cancel" | ok |  |
| 15 | Tela | Cancel fecha o editor sem criar nada | ok |  |
| 16 | API | nada criado ao cancelar | ok | 0 |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Os 7 módulos built-in: [results/01-built-ins.png](results/01-built-ins.png)

  ![Os 7 módulos built-in](results/01-built-ins.png)
- Saída completa: [results/result.json](results/result.json)
