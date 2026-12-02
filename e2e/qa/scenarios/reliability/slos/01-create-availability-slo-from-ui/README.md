# Reliability > SLOs: criar SLO de disponibilidade pela tela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:07 UTC (run `s6af13907007`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/reliability/slos/01-criar-slo-de-disponibilidade-pela-tela/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 23 verificações ok, 0 falhas, 0 ressalvas de UX | 50 s

## Objetivo

Um SRE cria pelo formulário um SLO "99 % das requisições do cart com sucesso em 7 dias"; o preview ao vivo e o detalhe mostram o SLI (95 %), o orçamento estourado (-400 %) e o estado, batendo com as 200 requisições/10 erros enviados.

## Pré-condições

1. Conta `e2e-tests` com sessão (módulo slo ligado)
2. Chave no ambiente `qa-scn`
3. Job Flink de SLI por minuto ativo

## Passos

1. Enviar 200 requisições `web -> cart` (`GET /api/cart`), 10 com erro
2. Esperar o preview da API contar 200
3. Abrir SLOs com `env=qa-scn` e clicar em "New SLO"
4. Environment qa-scn; Service = cart; All operations; SLI Availability; Objective 99; Window 7 days; Name
5. Conferir o preview
6. Clicar em "Create SLO"
7. Conferir o detalhe e a API

## Entrada (valores exatos)

- `qa-s-<RUN>-cart`: 200 x `GET /api/cart`, 10 com HTTP 500 (SLI 0,95)
- SLO `qa-s-<RUN>-cart-disponibilidade`: availability, objetivo 99 %, janela 7 dias
- Orçamento: 1 % de 200 = 2 erros permitidos; 10 erros = 5x consumido, restante -400 %

`<RUN>` nesta execução: `s6af13907007`.

## Resultado esperado

1. Preview: SLI 95% e orçamento -400%
2. Depois de criar: URL `/slos/<id>`, título com o nome
3. Detalhe: SLI 95% / 99%, "Error budget remaining" -400%, estado Breaching ou Budget exhausted
4. API: total 200, good 190, bad 10, SLI 0,95, restante -4

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | preview do SLO conta 200 requisições | ok | 200 (HTTP 200) |
| 4 | UX | abrir /slos: utilizável em < 5 s | ok | 2.9 s |
| 5 | Tela | clicar em "New SLO" | ok |  |
| 6 | Tela | URL contém /\/slos\/new/ | ok | /slos/new?env=qa-scn |
| 7 | Tela | tela mostra 1. Scope | ok |  |
| 8 | Tela | escolher "qa-scn" em "Environment" | ok |  |
| 9 | Tela | digitar o serviço cart | ok |  |
| 10 | Tela | clicar em "Availability" | ok |  |
| 11 | Tela | digitar 99 em "Objective (%)" | ok |  |
| 12 | Tela | escolher "7 days" em "Window" | ok |  |
| 13 | Tela | digitar o nome do SLO | ok |  |
| 14 | Tela | preview: SLI 95% e orçamento -400% | ok |  |
| 15 | Tela | clicar em "Create SLO" | ok |  |
| 16 | Tela | URL contém /\/slos\/(?!new)[^/?]+/ | ok | /slos/e4ed4e200eb66225?env=qa-scn |
| 17 | Tela | detalhe com nome, SLI 95% e orçamento -400% | ok |  |
| 18 | Tela | estado Breaching ou Budget exhausted | ok |  |
| 19 | API | API: definição como preenchida | ok | {"svc":"qa-s-s6af13907007-cart","sli":"availability","o":0.99,"w":7,"env":"qa-scn","op":"*"} |
| 20 | API | API: 200 / 190 / 10, SLI 0,95, restante -4 | ok | 200/190/10 sli 0.95 rest -4 |
| 21 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 22 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 23 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Preview do SLO antes de salvar: [results/01-preview.png](results/01-preview.png)

  ![Preview do SLO antes de salvar](results/01-preview.png)
- Detalhe: SLI 95% contra 99%, orçamento -400%: [results/02-detalhe.png](results/02-detalhe.png)

  ![Detalhe: SLI 95% contra 99%, orçamento -400%](results/02-detalhe.png)
- Saída completa: [results/result.json](results/result.json)
