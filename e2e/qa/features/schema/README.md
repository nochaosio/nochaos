# Telemetry > Schema changes

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/schema/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo schema desligado para a conta (modules.schema=false)) | 1 verificações ok, 0 falhas, 1 ressalvas de UX | 3 s

## Objetivo

Verificar se a feature Schema changes está disponível para a conta; se desligada, como o portal se comporta ao abrir a rota (problema conhecido: volta em silêncio para a Overview).

## Pré-condições

1. Conta `e2e-tests`

## Passos

1. Ler `modules.schema` em `/api/me`
2. `GET /api/schema/changes?range=1h`
3. Abrir `/schema` e conferir onde a navegação termina e o que a pessoa vê
4. Conferir se o menu mostra "Schema changes"

## Entrada (valores exatos)

- Nenhuma

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Se ligado: lista ou estado vazio
2. Se desligado: mensagem explicando (não redirecionar em silêncio)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | rota de módulo desligado explica o motivo | ressalva | redirecionou para / sem mensagem |

Observações da execução:

- modules.schema: false
- GET /api/schema/changes: HTTP 404 {"error":"this module is turned off for this account"}

- /schema termina em: /
- menu mostra "Schema changes": false

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[média] Rota de módulo desligado (/schema) volta em silêncio para a Overview** (já conhecido: producao-prontidao "Sem página 404; módulos desligados voltam em silêncio"). Confirmado: /schema -> / sem aviso; README e docs descrevem a feature.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../FINDINGS.md).

## Veredito

**BLOQUEADO**

## Evidências

- Onde /schema termina (Overview): [results/01-schema-redirect.png](results/01-schema-redirect.png)

  ![Onde /schema termina (Overview)](results/01-schema-redirect.png)
- Saída completa: [results/result.json](results/result.json)
