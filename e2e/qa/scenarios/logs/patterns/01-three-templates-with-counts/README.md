# Logs > Log patterns: três templates com contagens exatas

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:52 UTC (run `s6af13568019`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/patterns/01-tres-templates-com-contagens/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 17 verificações ok, 0 falhas, 0 ressalvas de UX | 39 s

## Objetivo

Quem abre Log patterns vê as linhas agrupadas em templates com as partes variáveis mascaradas e contagens/percentuais que batem com o enviado.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink log-patterns ativo

## Passos

1. Enviar as 50 linhas para `qa-s-<RUN>-lp`
2. Esperar os templates na API (até 5 min)
3. Abrir Logs > Log patterns (15 min)
4. Digitar o serviço em "Search templates or services"
5. Conferir as 3 linhas, contagens, percentuais, severidade e os chips de máscara

## Entrada (valores exatos)

- 30 x `user <n> logged in from <ip>` (INFO)
- 15 x `payment <n> failed: timeout after <n> ms` (ERROR)
- 5 x `cache miss for key product:<n>` (WARN)

`<RUN>` nesta execução: `s6af13568019`.

## Resultado esperado

1. 3 linhas na tabela
2. contagens 30 / 15 / 5 e 60% / 30% / 10%
3. Severidades Info / Error / Warn
4. Template com chips `ip`/`num` (sem números crus)
5. KPI Log lines = soma da API

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: 3 templates 30/15/5 | ok | 30x user <num> logged in from <ip> \| 15x payment <num> failed: timeout after <num> ms \| 5x cache miss for key product:<num> |
| 4 | UX | abrir /log-patterns: utilizável em < 5 s | ok | 2.5 s |
| 5 | Tela | digitar "qa-s-s6af13568019-lp" em "Search templates or services" | ok |  |
| 6 | Tela | tela mostra logged in, payment, cache miss | ok |  |
| 7 | Tela | tabela com 3 templates | ok | 3 linhas |
| 8 | Tela | login: 30 (60%), Info | ok | user num logged in from ip qa-s-s6af13568019-lp qa-scn Info 30 60% 3.2 KB 1 min ago 2 min ago |
| 9 | Tela | pagamento: 15 (30%), Error | ok | payment num failed: timeout after num ms qa-s-s6af13568019-lp qa-scn Error 15 30% 1.6 KB 1 min ago 1 min ago |
| 10 | Tela | cache: 5 (10%), Warn | ok | cache miss for key product:num qa-s-s6af13568019-lp qa-scn Warn 5 10% 300 B 1 min ago 1 min ago |
| 11 | Tela | ordem padrão: mais frequente primeiro | ok | user num logged in from ip qa- \| payment num failed: timeout af \| cache miss for key product:num |
| 12 | Tela | template do login mascarado com chips (num/ip) | ok | num,ip |
| 13 | Tela | nenhum id/IP cru no template | ok | user num logged in from ip qa-s-s6af13568019-lp qa-scn Info 30 60% 3.2 KB 1 min  |
| 14 | Tela | KPIs: Patterns 3 in 1 service, Log lines 50 | ok | PATTERNS / 3 in 1 service / LOG LINES / 50 (5.1 KB) / NEW PATTERNS / 0 / SURGING PATTERNS / 0 |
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

- Os 3 templates com contagens e percentuais: [results/01-tres-templates.png](results/01-tres-templates.png)

  ![Os 3 templates com contagens e percentuais](results/01-tres-templates.png)
- Saída completa: [results/result.json](results/result.json)
