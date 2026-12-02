# Synthetics > Probes: filtrar a lista de probes

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:02 UTC (run `s6af137c9018`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/synthetics/probes/05-filtrar-a-lista/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 18 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

Com dezenas de probes, o usuário acha os do time pelo label, pelo nome ou pelo tipo (HTTP, DNS, ping); o título diz quantos de quantos estão visíveis.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Módulo synthetics ligado
3. 3 probes criados pela API

## Passos

1. Abrir Synthetics > Probes
2. Digitar `<RUN>` no filtro
3. Escolher "DNS" em Prober
4. Voltar para "Any prober" e digitar `team=<RUN>-web`
5. Digitar parte do alvo `1.1.1.1`

## Entrada (valores exatos)

- `web`: HTTP `https://nochaos.io/`, labels team=<RUN>-web
- `dns`: DNS `nochaos.io` (dns_a)
- `ping`: ICMP `1.1.1.1` (icmp)

`<RUN>` nesta execução: `s6af137c9018`.

## Resultado esperado

1. `<RUN>`: as 3 linhas, título "3 of N probes" (ou "3 probes")
2. DNS: só o dns
3. `team=<RUN>-web`: só o web
4. `1.1.1.1`: só o ping

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | probe "web" criado pela API (201) | ok | HTTP 201  |
| 3 | API | probe "dns" criado pela API (201) | ok | HTTP 201  |
| 4 | API | probe "ping" criado pela API (201) | ok | HTTP 201  |
| 5 | UX | abrir /probes: utilizável em < 5 s | ok | 4.3 s |
| 6 | Tela | digitar "qa-s-s6af137c9018" em "Name, target or label" | ok |  |
| 7 | Tela | `<RUN>`: as 3 linhas | ok | qa-s-s6af137c9018-dns, qa-s-s6af137c9018-ping, qa-s-s6af137c9018-web |
| 8 | Tela | título diz quantos de quantos | ok | 3 of 4 probes0 up0 down1 paused |
| 9 | Tela | escolher "DNS" em "Prober" | ok |  |
| 10 | Tela | Prober DNS: só o dns | ok | qa-s-s6af137c9018-dns |
| 11 | Tela | escolher "Any prober" em "Prober" | ok |  |
| 12 | Tela | digitar "team=qa-s-s6af137c9018-web" em "Name, target or label" | ok |  |
| 13 | Tela | label `team=<RUN>-web`: só o web | ok | qa-s-s6af137c9018-web |
| 14 | Tela | digitar "1.1.1.1" em "Name, target or label" | ok |  |
| 15 | Tela | alvo `1.1.1.1`: o ping aparece, os outros não | ok | qa-s-s6af137c9018-ping |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Filtro por prober DNS: [results/01-filtro-dns.png](results/01-filtro-dns.png)

  ![Filtro por prober DNS](results/01-filtro-dns.png)
- Saída completa: [results/result.json](results/result.json)
