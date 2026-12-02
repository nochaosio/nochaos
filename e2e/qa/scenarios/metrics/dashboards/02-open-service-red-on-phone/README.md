# Metrics > Dashboards: abrir o RED e escolher o serviço (celular)

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:53 UTC (run `s6af135a9002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/dashboards/02-abrir-red-do-servico-no-celular/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 63 s

## Objetivo

Da lista, tocar no dashboard RED abre os painéis desenhados pelo portal; escolher o serviço na variável `service` filtra os painéis e fica na URL (`var-service`).

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px

## Passos

1. Enviar 30 requisições `dash-web -> dash-api` (3 com erro)
2. Abrir Dashboards no celular e tocar em "RED by service"
3. Conferir URL `d=oop-red` e os painéis
4. Escolher o serviço `qa-s-<RUN>-dash-api` na variável "service"
5. Conferir URL `var-service` e o painel Endpoints com `GET /api/orders`

## Entrada (valores exatos)

- 30 x `GET /api/orders` 40 ms, 3 com HTTP 500

`<RUN>` nesta execução: `s6af135a9002`.

## Resultado esperado

1. URL `/dashboards?d=oop-red`
2. Painéis Rate, Errors, Duration, Endpoints, Logs
3. Depois da escolha: `var-service=<svc>` e Endpoints só com o serviço

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | API: serviço no RED com 30 chamadas | ok | 30 |
| 4 | UX | abrir /dashboards: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | clicar em "RED by service" | ok |  |
| 6 | Tela | URL contém /d=oop-red/ | ok | /dashboards?d=oop-red&range=15m |
| 7 | Tela | painéis do RED desenhados | ok |  |
| 8 | Tela | variáveis service e env como seletores | ok | SERVICE,ENVIRONMENT |
| 9 | Tela | variável service oferece o serviço enviado | ok |  |
| 10 | Tela | URL contém /var-service=qa-s-s6af135a9002-dash-api/ | ok | /dashboards?d=oop-red&range=15m&var-service=qa-s-s6af135a9002-dash-api |
| 11 | Tela | Endpoints mostra GET /api/orders do serviço | ok |  |
| 12 | Tela | Endpoints só com o serviço escolhido | ok | qa-s-s6af135a9002-dash-api GET /api/orders 0.03 10.0% 41.3 |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- RED no celular filtrado por qa-s-s6af135a9002-dash-api: [results/01-red-celular.png](results/01-red-celular.png)

  ![RED no celular filtrado por qa-s-s6af135a9002-dash-api](results/01-red-celular.png)
- Saída completa: [results/result.json](results/result.json)
