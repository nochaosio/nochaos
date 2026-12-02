# Frontend > Web vitals: dispositivos, drill-down para sessões e estado vazio

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:11 UTC (run `s6af139ed015`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/frontend/web-vitals/04-dispositivos-e-estado-vazio/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 16 verificações ok, 0 falhas, 2 ressalvas de UX | 32 s

## Objetivo

LCP de celular e de desktop são mundos diferentes: o usuário espera ver a divisão por dispositivo, filtrar os vitals por ela (como no Datadog RUM ou New Relic Browser) e chegar às sessões de um dispositivo. Sem dados, a tela diz como instalar o SDK.

## Pré-condições

1. Conta `e2e-tests` com sessão, módulo `rum` ligado
2. Snippet do navegador com a chave do ambiente `qa-scn`

## Passos

1. 2 visitantes de iPhone (390x844, toque) e 1 de desktop em `/loja-<RUN>`
2. Conferir `/api/rum/top?dimension=device_type` com `attr.run`
3. Abrir Frontend > Web vitals, ambiente qa-scn, 15 min; conferir o card Devices
4. Clicar em "mobile" no card Devices e buscar `<RUN>`
5. Procurar na tela um filtro por dispositivo ou página para os vitals; conferir `/api/rum/vitals?device_type=mobile`
6. Abrir `/rum?env=qa-s-<RUN>-vazio`

## Entrada (valores exatos)

- 2 sessões com user agent de iPhone (iOS 18.5, Safari), 1 com Chrome desktop Linux
- todas com atributo `run=<RUN>`

`<RUN>` nesta execução: `s6af139ed015`.

## Resultado esperado

1. API: mobile 2 sessões, desktop 1
2. Card Devices com as linhas mobile e desktop
3. Clique: `/sessions?device_type=mobile`, e com a busca `<RUN>` 2 sessões
4. Vitals filtráveis por dispositivo (lacuna conhecida RUM-15 se não)
5. Vazio: "No sessions in this range" e "Install the browser SDK" levando a `/setup?method=browser`

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 3 sessões do run registradas | ok | 3 |
| 3 | API | API top device_type: mobile 2, desktop 1 | ok | {"mobile":2,"desktop":1} |
| 4 | UX | abrir /rum: utilizável em < 5 s | ressalva | 5.1 s |
| 5 | Tela | tela mostra Devices | ok |  |
| 6 | Tela | card Devices lista mobile e desktop | ok | ["Desktop 54 3.7% err 3 s","Mobile 6 17% err 2 s"] |
| 7 | UX | Web vitals filtra por dispositivo/página | ressalva | 0 controles; device_type=mobile ignorado na API |
| 8 | Tela | abrir a linha "mobile" | ok |  |
| 9 | Tela | URL contém /\/sessions\?device_type=mobile/ | ok | /sessions?device_type=mobile&range=15m&env=qa-scn |
| 10 | Tela | digitar "s6af139ed015" em "user, url, attribute" | ok |  |
| 11 | Tela | sessões mobile do run: 2 | ok |  |
| 12 | Tela | 2 linhas, todas iOS mobile | ok | 2 linhas |
| 13 | UX | abrir /rum: utilizável em < 5 s | ok | 2.0 s |
| 14 | Tela | estado vazio com chamada para instalar o SDK | ok |  |
| 15 | Tela | "Install the browser SDK" leva a /setup?method=browser | ok | /setup?method=browser |
| 16 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 17 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 18 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- site local: http://127.0.0.1:35301
- controles de filtro na área principal de Web vitals: 0
- page_views: sem filtro x device_type=mobile: 62 x 62

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[média] Web vitals sem filtro por dispositivo, página ou atributo** (já conhecido: RUM-15 (qa/rum/FINDINGS.md)). A tela só tem ambiente e período (WebVitals.jsx chama api.rumVitals(range, env)); não dá para ver o LCP de celular x desktop nem de uma página/release. Na API, /api/rum/vitals?device_type=mobile responde 200 com todas as page views (62): o parâmetro é ignorado em silêncio (apps/services/internal/api/rum.go rumWindow só lê range, env, attr.* e bots).
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Card Devices (sessões no período): [results/01-devices.png](results/01-devices.png)

  ![Card Devices (sessões no período)](results/01-devices.png)
- Sessões mobile do cenário: [results/02-sessoes-mobile.png](results/02-sessoes-mobile.png)

  ![Sessões mobile do cenário](results/02-sessoes-mobile.png)
- Estado vazio de Web vitals: [results/03-vazio.png](results/03-vazio.png)

  ![Estado vazio de Web vitals](results/03-vazio.png)
- Saída completa: [results/result.json](results/result.json)
