# Settings > Get started: copiar o snippet com um clique

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:02 UTC (run `s6af137c3002`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/get-started/02-copiar-snippet/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 9 verificações ok, 0 falhas, 0 ressalvas de UX | 9 s

## Objetivo

O usuário copia a configuração do Collector sem selecionar texto à mão; o conteúdo copiado é idêntico ao mostrado e o botão confirma a cópia.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Navegador com permissão de área de transferência

## Passos

1. Abrir Get started
2. Clicar em "OpenTelemetry Collector"
3. Clicar em "Copy" do bloco de código
4. Ler a área de transferência
5. Conferir o rótulo "Copied" e a volta para "Copy"

## Entrada (valores exatos)

- Método `collector`

`<RUN>` nesta execução: `s6af137c3002`.

## Resultado esperado

1. Área de transferência == texto do bloco
2. Rótulo muda para "Copied" e volta para "Copy" em ~1,5 s

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /setup: utilizável em < 5 s | ok | 3.8 s |
| 3 | Tela | clicar em "OpenTelemetry Collector" | ok |  |
| 4 | Tela | botão confirma "Copied" | ok | Copied |
| 5 | Tela | área de transferência == snippet mostrado | ok | 779 vs 779 chars |
| 6 | Tela | rótulo volta para "Copy" | ok | Copy |
| 7 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 8 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 9 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Botão "Copied" depois do clique: [results/01-copiado.png](results/01-copiado.png)

  ![Botão "Copied" depois do clique](results/01-copiado.png)
- Saída completa: [results/result.json](results/result.json)
