# Settings > API keys: criar, usar e revogar uma chave pela tela

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af1382d007`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/api-keys/01-criar-usar-e-revogar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

Ciclo de vida completo de uma chave de ingestão como um admin faz: criar no ambiente certo, copiar o segredo (só uma vez), mandar dados, revogar e ver a ingestão recusada no prazo que a tela promete (< 15 s).

## Pré-condições

1. Conta `e2e-tests` com 1 vaga de ambiente
2. Rodar sozinho (ambiente e chave próprios)

## Passos

1. API: criar o ambiente `qa-s-env-<RUN>`
2. Abrir Settings > API keys e escolher o ambiente em "Environment (scope)"
3. Clicar "Create API key" e ler o segredo no banner
4. Enviar 1 log com a chave: 200
5. Clicar Done e recarregar: segredo some, lista mostra só o prefixo
6. Revogar pela linha (confirmar) e medir até a ingestão ser recusada

## Entrada (valores exatos)

- Ambiente `qa-s-env-<RUN>`
- Log `qa-s-<RUN> antes de revogar`, serviço `qa-s-<RUN>-chaves`

`<RUN>` nesta execução: `s6af1382d007`.

## Resultado esperado

1. Banner "copy it now, it will not be shown again" com `oop_...`
2. Ingestão 200
3. Depois de recarregar: segredo ausente da tela e da API; linha `oop_xxxx••••` Active
4. Linha passa a Revoked; ingestão 401/403 em até 15 s

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /api-keys: utilizável em < 5 s | ok | 2.5 s |
| 3 | Tela | escolher qa-s-env-s6af1382d007 em "Environment (scope)" | ok |  |
| 4 | Tela | clicar em "Create API key" | ok |  |
| 5 | Tela | tela mostra copy it now, it will not be shown again | ok |  |
| 6 | Tela | segredo `oop_...` no banner | ok | oop_ty2h… |
| 7 | API | API lista a chave do ambiente, sem o segredo | ok | oop_ty2hA0 |
| 8 | API | ingestão com a chave nova: 200 | ok | HTTP 200 |
| 9 | Tela | clicar em "Done" | ok |  |
| 10 | UX | abrir /api-keys: utilizável em < 5 s | ok | 1.6 s |
| 11 | Tela | após recarregar, o segredo não aparece | ok |  |
| 12 | Tela | linha mostra só o prefixo mascarado | ok |  |
| 13 | Tela | revogar pela linha (confirmando) | ok |  |
| 14 | Tela | linha passa a Revoked | ok | oop_ty2hA0•••••••••••• qa-s-env-s6af1382d007 Revoked just now  |
| 15 | API | ingestão recusada (401/403) depois de revogar | ok | HTTP 401 em 0.6 s |
| 16 | API | recusa dentro dos 15 s prometidos pela tela | ok | 0.6 s |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Banner "copy it now" (segredo fora do recorte): [results/01-banner.png](results/01-banner.png)

  ![Banner "copy it now" (segredo fora do recorte)](results/01-banner.png)
- Chave revogada na lista: [results/02-revogada.png](results/02-revogada.png)

  ![Chave revogada na lista](results/02-revogada.png)
- Saída completa: [results/result.json](results/result.json)
