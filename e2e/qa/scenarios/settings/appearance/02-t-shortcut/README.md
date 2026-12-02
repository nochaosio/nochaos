# Settings > Appearance: atalho de teclado t para trocar o tema

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:06 UTC (run `s6af138ce020`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/appearance/02-atalho-t/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 9 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

O atalho anunciado na tela ("Press T anywhere to cycle them") funciona fora da Appearance, volta com shift+t e não atrapalha quem digita num campo de busca.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir APM > Services sem ?theme
2. Pressionar t e ler `data-omarchy`
3. Pressionar shift+t
4. Focar "Filter services" e digitar `t`
5. Recarregar depois de um t

## Entrada (valores exatos)

- Teclas `t`, `Shift+T`; texto `t` no filtro

`<RUN>` nesta execução: `s6af138ce020`.

## Resultado esperado

1. t troca para outro tema
2. shift+t volta ao anterior
3. Digitar no filtro não troca o tema
4. Tema escolhido pelo atalho fica salvo

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /services: utilizável em < 5 s | ok | 2.5 s |
| 3 | Tela | t troca o tema | ok | kanagawa -> catppuccin |
| 4 | Tela | shift+t volta ao anterior | ok | kanagawa |
| 5 | Tela | digitar "t" num campo não troca o tema | ok | kanagawa |
| 6 | Tela | tema do atalho fica salvo | ok | catppuccin -> catppuccin |
| 7 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 8 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 9 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

_sem prints_
- Saída completa: [results/result.json](results/result.json)
