# Infrastructure > Hosts: cabeçalhos alinhados com as colunas

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:03 UTC (run `s6af13813004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/infrastructure/hosts/04-colunas-alinhadas/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 38 verificações ok, 0 falhas, 0 ressalvas de UX | 19 s

## Objetivo

Uma tabela de inventário só é legível se cada número está embaixo do seu cabeçalho; depois do PR #83 as colunas têm largura fixa, CPU/memória/disco têm a mesma largura e a rede tem uma coluna para entrada e outra para saída.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Portal com o PR #83 publicado

## Passos

1. Enviar 2 hosts (um com nome longo, valores de rede de tamanhos diferentes)
2. Abrir Infrastructure > Hosts (1440 px) e filtrar por `<RUN>`
3. Para cada coluna, comparar `getBoundingClientRect` do th com o do td da 1ª linha
4. Comparar a borda do texto do cabeçalho com a do conteúdo (esquerda ou direita conforme o alinhamento)
5. Repetir no detalhe do host (Filesystems)

## Entrada (valores exatos)

- `qa-s-<RUN>-alinha-a`: rede 14 MB/s de entrada e 300 B/s de saída
- `qa-s-<RUN>-alinha-b-com-um-nome-bem-mais-comprido`: rede 1000/500 B/s
- tolerância: 3 px

`<RUN>` nesta execução: `s6af13813004`.

## Resultado esperado

1. Cabeçalhos: Host, Status, CPU, Memory, Disk, Load 1m, Net in, Net out, Last seen
2. Borda esquerda e direita de cada th = do td (até 3 px)
3. Texto do cabeçalho alinhado com o conteúdo (até 3 px)
4. CPU, Memory e Disk com a mesma largura
5. Sem rolagem horizontal da página a 1440 px

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas de 2 host(s) aceitas (HTTP 200) | ok | 200,200 |
| 3 | UX | abrir /infrastructure/hosts: utilizável em < 5 s | ok | 2.8 s |
| 4 | Tela | digitar "qa-s-s6af13813004" em "Filter by host" | ok |  |
| 5 | Tela | tela mostra qa-s-s6af13813004-alinha-a, qa-s-s6af13813004-alinha-b-com-um-nome-bem-mais-comprido | ok |  |
| 6 | Tela | Net in e Net out são colunas separadas | ok | Host \| Status \| CPU \| Memory \| Disk \| Load 1m \| Net in \| Net out \| Last seen |
| 7 | Tela | cabeçalhos na ordem esperada | ok | Host \| Status \| CPU \| Memory \| Disk \| Load 1m \| Net in \| Net out \| Last seen |
| 8 | Tela | coluna "Host": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 9 | Tela | coluna "Host": texto do cabeçalho alinhado à esquerda com o valor | ok | 0.0 px |
| 10 | Tela | coluna "Status": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 11 | Tela | coluna "Status": texto do cabeçalho alinhado à esquerda com o valor | ok | 0.0 px |
| 12 | Tela | coluna "CPU": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 13 | Tela | coluna "CPU": texto do cabeçalho alinhado à esquerda com o valor | ok | 0.0 px |
| 14 | Tela | coluna "Memory": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 15 | Tela | coluna "Memory": texto do cabeçalho alinhado à esquerda com o valor | ok | 0.0 px |
| 16 | Tela | coluna "Disk": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 17 | Tela | coluna "Disk": texto do cabeçalho alinhado à esquerda com o valor | ok | 0.0 px |
| 18 | Tela | coluna "Load 1m": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 19 | Tela | coluna "Load 1m": texto do cabeçalho alinhado à direita com o valor | ok | 0.0 px |
| 20 | Tela | coluna "Net in": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 21 | Tela | coluna "Net in": texto do cabeçalho alinhado à direita com o valor | ok | 0.0 px |
| 22 | Tela | coluna "Net out": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 23 | Tela | coluna "Net out": texto do cabeçalho alinhado à direita com o valor | ok | 0.0 px |
| 24 | Tela | coluna "Last seen": th e td com as mesmas bordas | ok | esq 0.0 px, dir 0.0 px |
| 25 | Tela | coluna "Last seen": texto do cabeçalho alinhado à direita com o valor | ok | 0.0 px |
| 26 | Tela | CPU, Memory e Disk com a mesma largura | ok | 150 / 150 / 150 px |
| 27 | Tela | 2ª linha (nome longo) com as mesmas colunas da 1ª | ok | 0 px |
| 28 | Tela | nenhum cabeçalho cortado | ok |  |
| 29 | UX | sem rolagem horizontal da página a 1440 px | ok | 0 px |
| 30 | Tela | abrir a linha "qa-s-s6af13813004-alinha-a" | ok |  |
| 31 | Tela | tela mostra Mount point | ok |  |
| 32 | Tela | Filesystems "Mount point": cabeçalho alinhado com o valor | ok | célula 0.0/0.0 px, texto 0.0 px |
| 33 | Tela | Filesystems "Type": cabeçalho alinhado com o valor | ok | célula 0.0/0.0 px, texto 0.0 px |
| 34 | Tela | Filesystems "Size": cabeçalho alinhado com o valor | ok | célula 0.0/0.0 px, texto 0.0 px |
| 35 | Tela | Filesystems "Used": cabeçalho alinhado com o valor | ok | célula 0.0/0.0 px, texto 0.0 px |
| 36 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 37 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 38 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Colunas da lista de hosts: [results/01-hosts-colunas.png](results/01-hosts-colunas.png)

  ![Colunas da lista de hosts](results/01-hosts-colunas.png)
- Colunas da tabela de filesystems: [results/02-filesystems-colunas.png](results/02-filesystems-colunas.png)

  ![Colunas da tabela de filesystems](results/02-filesystems-colunas.png)
- Saída completa: [results/result.json](results/result.json)
