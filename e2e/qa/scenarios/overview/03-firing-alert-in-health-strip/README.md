# Overview: alerta disparando aparece na faixa de saúde

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:45 UTC (run `s6af133c8003`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/overview/03-alerta-disparando-na-faixa-de-saude/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 17 verificações ok, 0 falhas, 0 ressalvas de UX | 84 s

## Objetivo

Na Overview, a contagem de alertas disparando (sino "firing") é a mesma da API e leva à lista de alertas com a regra que disparou, como o "Triggered monitors" do Datadog.

## Pré-condições

1. Conta `e2e-tests` com sessão (módulo alerts ligado)
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 40 requisições `app -> pix` com 20 erros
2. Criar pela API a regra APM `qa-s-<RUN>-pix-erro`: error_rate > 10 % em 15 min, dispara imediatamente
3. Esperar a regra ficar firing
4. Abrir `/?env=qa-scn&range=15m` e ler o contador "firing"
5. Comparar com `/api/alerts/summary`
6. Clicar no contador e conferir a regra na lista

## Entrada (valores exatos)

- `qa-s-<RUN>-pix`: 40 x `POST /pix`, 20 com HTTP 500 (50 %)
- Regra: `{ kind: apm, config: { service: pix, metric: error_rate }, op: ">", threshold: 0.1, window_s: 900, for_s: 0 }`

`<RUN>` nesta execução: `s6af133c8003`.

## Resultado esperado

1. Regra firing com valor 0,5
2. Contador "firing" igual ao número de regras firing da API (>= 1)
3. Faixa de saúde em estado de erro
4. Clique leva a `/alerts` e a regra aparece como Firing

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | criar a regra pela API | ok | HTTP 201  |
| 4 | API | regra dispara com valor 0,5 | ok | firing 0.5 |
| 5 | UX | abrir /: utilizável em < 5 s | ok | 2.4 s |
| 6 | Tela | tela mostra firing | ok |  |
| 7 | Tela | contador "firing" igual à API | ok | tela "1 firing" / API 1 |
| 8 | API | API: a regra do cenário está no resumo de firing | ok |  |
| 9 | Tela | faixa de saúde em estado de erro | ok | health-strip error |
| 10 | Tela | clicar no contador "firing" | ok |  |
| 11 | Tela | tela mostra Rules | ok |  |
| 12 | Tela | URL contém /\/alerts$\|\/alerts\?/ | ok | /alerts |
| 13 | Tela | digitar "qa-s-s6af133c8003-pix-erro" em "Filter" | ok |  |
| 14 | Tela | lista mostra a regra como Firing | ok |  |
| 15 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 16 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 17 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Faixa de saúde com alertas disparando: [results/01-faixa-firing.png](results/01-faixa-firing.png)

  ![Faixa de saúde com alertas disparando](results/01-faixa-firing.png)
- A regra do cenário disparando na lista: [results/02-lista-firing.png](results/02-lista-firing.png)

  ![A regra do cenário disparando na lista](results/02-lista-firing.png)
- Saída completa: [results/result.json](results/result.json)
