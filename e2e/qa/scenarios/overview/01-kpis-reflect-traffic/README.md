# Overview: KPIs refletem o tráfego enviado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:49 UTC (run `s6af134ae001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/overview/01-kpis-refletem-o-trafego/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 13 verificações ok, 0 falhas, 0 ressalvas de UX | 70 s

## Objetivo

Quem abre a Overview filtrada por um ambiente vê nos cartões de Throughput, Error rate e Active services os mesmos números que a API calcula, já contando o tráfego que acabou de mandar (como o "Service summary" do Datadog/New Relic).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn` (o ambiente é carimbado pela chave)

## Passos

1. Enviar 60 requisições `vitrine -> checkout`, 6 com erro
2. Esperar o checkout no RED com 60 chamadas
3. Abrir `/?env=qa-scn&range=15m`
4. Ler os cartões Throughput, Error rate e Active services
5. Consultar `/api/red/overview?range=15m&env=qa-scn` no mesmo instante e comparar (até 3 tentativas, outros cenários mandam dados no mesmo ambiente)

## Entrada (valores exatos)

- `qa-s-<RUN>-checkout`: 60 x `GET /api/checkout`, 30 ms, 6 com HTTP 500 (10 %), 2 a 1 min atrás
- Ambiente `qa-scn` (compartilhado com outros cenários: comparação com a API, não com o valor absoluto)

`<RUN>` nesta execução: `s6af134ae001`.

## Resultado esperado

1. RED do checkout: 60 chamadas, 10 % de erro
2. Throughput, Error rate e Active services na tela iguais ao formatado da API
3. Seletor de ambiente mostra qa-scn
4. API conta >= 1 serviço ativo e rps > 0

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | RED do checkout: 60 chamadas e 10 % de erro | ok | 60 chamadas, erro 0.1 |
| 4 | UX | abrir /: utilizável em < 5 s | ok | 2.9 s |
| 5 | Tela | tela mostra Throughput, Error rate, Active services | ok |  |
| 6 | Tela | seletor de ambiente mostra qa-scn | ok | Environment: qa-scn |
| 7 | API | API: overview do ambiente com rps > 0 e >= 1 serviço | ok | rps 0.6777777777777778, 17 serviços |
| 8 | Tela | cartão Throughput igual à API | ok | tela 0.68 / API 0.68 |
| 9 | Tela | cartão Error rate igual à API | ok | tela 19% / API 19% |
| 10 | Tela | cartão Active services igual à API | ok | tela 17 / API 17 |
| 11 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 12 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 13 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- tentativa 1: tela {"Throughput":"0.68","Error rate":"19%","Latency p95":"61 ms","Apdex (T = 500 ms)":"0.80","Active services":"17"} | API {"Throughput":"0.68","Error rate":"19%","Active services":"17"} (rps 0.6777777777777778, services 17)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- KPIs da Overview no ambiente qa-scn: [results/01-kpis.png](results/01-kpis.png)

  ![KPIs da Overview no ambiente qa-scn](results/01-kpis.png)
- Saída completa: [results/result.json](results/result.json)
