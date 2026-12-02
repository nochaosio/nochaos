# Settings > Appearance: trocar o tema e mantê-lo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:06 UTC (run `s6af138c1019`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/appearance/01-trocar-tema-e-persistir/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 14 verificações ok, 0 falhas, 1 ressalvas de UX | 14 s

## Objetivo

O usuário escolhe um tema claro para uma apresentação: a troca é imediata, o cartão fica marcado como ativo, e o tema continua depois de recarregar e em outras telas.

## Pré-condições

1. Conta `e2e-tests` com sessão; navegador sem tema salvo

## Passos

1. Abrir Appearance (sem ?theme na URL)
2. Clicar no cartão "Catppuccin Latte"
3. Conferir `data-omarchy`, o badge "active" e o grupo Light
4. Recarregar
5. Abrir APM > Services
6. Voltar e clicar em "Kanagawa"

## Entrada (valores exatos)

- Temas `catppuccin-latte` e `kanagawa`

`<RUN>` nesta execução: `s6af138c1019`.

## Resultado esperado

1. `data-omarchy=catppuccin-latte` no clique e cartão com aria-pressed e "active"
2. Mantido após recarregar e em /services
3. Kanagawa aplicado ao final

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /appearance: utilizável em < 5 s | ok | 2.5 s |
| 3 | Tela | cartões de tema listados (grupos Dark e Light) | ok | 28 cartões |
| 4 | UX | nomes de tema únicos | ressalva | Lasthorizon |
| 5 | Tela | grupos Dark (N) e Light (N) | ok |  |
| 6 | Tela | clicar em "Catppuccin Latte" | ok |  |
| 7 | Tela | clique aplica catppuccin-latte | ok | catppuccin-latte |
| 8 | Tela | cartão marcado como ativo | ok | Catppuccin Latte active |
| 9 | Tela | mantido após recarregar | ok | catppuccin-latte |
| 10 | Tela | aplicado em outra página | ok | catppuccin-latte |
| 11 | Tela | clicar no cartão Kanagawa | ok | Kanagawa kanagawa |
| 12 | Tela | volta para Kanagawa | ok | kanagawa |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Appearance: tema duplicado na lista (Lasthorizon)**. Dois cartões para o mesmo tema com grafias diferentes (ids last-horizon e lasthorizon).
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Catppuccin Latte ativo: [results/01-latte.png](results/01-latte.png)

  ![Catppuccin Latte ativo](results/01-latte.png)
- Services no tema claro: [results/02-services-claro.png](results/02-services-claro.png)

  ![Services no tema claro](results/02-services-claro.png)
- Saída completa: [results/result.json](results/result.json)
