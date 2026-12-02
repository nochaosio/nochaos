# Infrastructure > Hosts: status pelo uso de CPU, memória e disco

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:03 UTC (run `s6af13800002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/hosts/02-status-pelo-uso/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 22 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

Quem olha a lista de hosts vê de cara quais estão apertados: o selo de status e a cor da célula seguem os limites (75 % alerta, 90 % crítico) e a ordem põe os mais ocupados primeiro.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar 3 hosts com usos conhecidos
2. Conferir os valores na API
3. Abrir Infrastructure > Hosts e filtrar por `<RUN>`
4. Ler o status e os números de cada linha
5. Conferir a ordem das linhas

## Entrada (valores exatos)

- `ok`: CPU 0,20, memória 0,50, disco 0,40, load 0,5, rede 2000/1000 B/s
- `cpu-alta`: CPU 0,80, memória 0,50, disco 0,40
- `disco-cheio`: CPU 0,10, memória 0,30, disco 0,95

`<RUN>` nesta execução: `s6af13800002`.

## Resultado esperado

1. ok = Healthy, cpu-alta = High usage, disco-cheio = Critical usage
2. Células: 20%/50%/40%, 80%, 95%; load 0.50; rede 2.0 KB/s e 1000 B/s
3. Ordem por CPU: cpu-alta, ok, disco-cheio

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas de 3 host(s) aceitas (HTTP 200) | ok | 200,200,200 |
| 3 | API | API: CPU 0,20 / 0,80 / 0,10 | ok | 0.19999999999999996 / 0.8 / 0.09999999999999998 |
| 4 | API | API: disco do disco-cheio 0,95 | ok | 0.95 |
| 5 | API | API: rede do ok 2000 / 1000 B/s | ok | 2000 / 1000 |
| 6 | UX | abrir /infrastructure/hosts: utilizável em < 5 s | ok | 4.6 s |
| 7 | Tela | digitar "qa-s-s6af13800002" em "Filter by host" | ok |  |
| 8 | Tela | tela mostra qa-s-s6af13800002-ok, qa-s-s6af13800002-cpu-alta, qa-s-s6af13800002-disco-cheio | ok |  |
| 9 | Tela | ok: Healthy | ok | Healthy |
| 10 | Tela | cpu-alta: High usage | ok | High usage |
| 11 | Tela | disco-cheio: Critical usage | ok | Critical usage |
| 12 | Tela | ok: CPU 20%, memória 50%, disco 40% | ok | 20% 50% 40% |
| 13 | Tela | ok: load 0.50 | ok | 0.50 |
| 14 | Tela | ok: rede de entrada 2.0 KB/s | ok | 2.0 KB/s |
| 15 | Tela | ok: rede de saída 1000 B/s (coluna Net out) | ok | 1000 B/s |
| 16 | Tela | cpu-alta: 80% | ok | 80% |
| 17 | Tela | disco-cheio: disco 95% | ok | 95% |
| 18 | Tela | disco 95% destacado (negrito), CPU e memória normais | ok | 400,400,600 |
| 19 | Tela | ordem: mais CPU primeiro (cpu-alta, ok, disco-cheio) | ok | cpu-alta, ok, disco-cheio |
| 20 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 21 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 22 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Healthy, High usage e Critical usage: [results/01-status.png](results/01-status.png)

  ![Healthy, High usage e Critical usage](results/01-status.png)
- Saída completa: [results/result.json](results/result.json)
