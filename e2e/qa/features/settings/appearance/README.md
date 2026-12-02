# Settings > Appearance

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/settings/appearance/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 12 verificações ok, 0 falhas, 1 ressalvas de UX | 12 s

## Objetivo

Verificar a troca de tema pela tela, a persistência após recarregar, a aplicação nas outras páginas e a lista de temas (sem duplicatas).

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir `/appearance` e ler os cartões de tema
2. Clicar num tema claro e num escuro
3. Recarregar e conferir `data-omarchy`
4. Abrir `/services` e conferir o tema aplicado
5. Voltar ao tema padrão

## Entrada (valores exatos)

- Temas: `catppuccin-latte` (claro) e `kanagawa` (escuro)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. tema aplicado no clique
2. mantido após recarregar e em outra página
3. nomes de tema únicos (sem "Last Horizon" e "Lasthorizon")

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | Tela | cartões de tema listados | ok | 28 temas |
| 3 | UX | nomes de tema únicos | ressalva | Lasthorizon |
| 4 | Tela | clique aplica Catppuccin Latte | ok | catppuccin-latte |
| 5 | Tela | mantido após recarregar | ok |  |
| 6 | Tela | aplicado em outra página | ok |  |
| 7 | Tela | volta para Kanagawa | ok | kanagawa |
| 8 | Tela | Appearance: renderiza sem erro de tela | ok | 852 chars, em /appearance |
| 9 | Tela | Appearance: mostra os dados enviados | ok | /theme/i |
| 10 | UX | Appearance [mobile]: sem erros no console | ok |  |
| 11 | UX | Appearance [mobile]: sem chamadas de API falhando | ok |  |
| 12 | UX | Appearance [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 13 | UX | Appearance [390px]: sem rolagem horizontal | ok | 0px |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/appearance` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[baixa] Appearance: tema duplicado (Lasthorizon)** (já conhecido: producao-prontidao "tema duplicado (Last Horizon e Lasthorizon)"). Confirmado.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Cartões de tema: [results/01-appearance-temas.png](results/01-appearance-temas.png)

  ![Cartões de tema](results/01-appearance-temas.png)
- Tema claro selecionado: [results/02-appearance-claro.png](results/02-appearance-claro.png)

  ![Tema claro selecionado](results/02-appearance-claro.png)
- Saída completa: [results/result.json](results/result.json)
