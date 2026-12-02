# Settings > Environments

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:43 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/settings/environments/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 27 verificações ok, 0 falhas, 0 ressalvas de UX | 54 s

## Objetivo

Verificar criação de ambiente pela tela, validação de nome, limite do plano (Pro: 3), que dados enviados com a chave de um ambiente só aparecem nele, e a exclusão.

## Pré-condições

1. Conta `e2e-tests` (Pro, 3 ambientes): `production` e `qa-feat` já existem durante o run

## Passos

1. Em `/environments`, digitar `qa-env-<RUN>` e clicar "Create environment"
2. Tentar criar outro (deve bater no limite) e um nome inválido pela API
3. Criar chave no novo ambiente e enviar 10 requisições
4. Conferir `/api/red/services?env=<env>` e `env=production`
5. Revogar a chave e excluir o ambiente; tela e celular

## Entrada (valores exatos)

- Ambiente `qa-env-<RUN>`; nome inválido `Not Valid!`; 4º ambiente `qa-env-over`
- Serviço `qa-envsvc-<RUN>`, 10 requisições

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. ambiente criado e listado
2. limite: 4º recusado (4xx) e tela mostra "Environment limit of your plan reached"
3. nome inválido 400
4. dados no ambiente novo e não em production
5. exclusão 204

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | Tela | criado pela tela | ok | clique: true |
| 3 | API | nome inválido recusado (400) | ok |  |
| 4 | API | limite do plano (3) | ok | 3 ambientes; 4º: HTTP 409 environment limit of your plan reached: upgrade to create more |
| 5 | UX | tela avisa o limite do plano | ok |  |
| 6 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 7 | API | dados aparecem no ambiente da chave | ok |  |
| 8 | API | e não em production | ok |  |
| 9 | API | ambiente conta 1 chave ativa | ok | 1 |
| 10 | Tela | Services filtrado pelo ambiente: renderiza sem erro de tela | ok | 456 chars, em /services |
| 11 | Tela | Services filtrado pelo ambiente: mostra os dados enviados | ok | qa-envsvc-q6aed13a9 |
| 12 | UX | Services filtrado pelo ambiente [dark]: sem erros no console | ok |  |
| 13 | UX | Services filtrado pelo ambiente [dark]: sem chamadas de API falhando | ok |  |
| 14 | UX | Services filtrado pelo ambiente [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 15 | API | excluir ambiente | ok | HTTP 204  |
| 16 | Tela | Environments: renderiza sem erro de tela | ok | 641 chars, em /environments |
| 17 | Tela | Environments: mostra os dados enviados | ok | production |
| 18 | UX | Environments [dark]: sem erros no console | ok |  |
| 19 | UX | Environments [dark]: sem chamadas de API falhando | ok |  |
| 20 | UX | Environments [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 21 | UX | Environments [light]: sem erros no console | ok |  |
| 22 | UX | Environments [light]: sem chamadas de API falhando | ok |  |
| 23 | UX | Environments [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 24 | UX | Environments [mobile]: sem erros no console | ok |  |
| 25 | UX | Environments [mobile]: sem chamadas de API falhando | ok |  |
| 26 | UX | Environments [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 27 | UX | Environments [390px]: sem rolagem horizontal | ok | 0px |

Observações da execução:

- ambientes antes: production, qa-feat

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/services?env=qa-env-q6aed13a9&range=15m` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/environments` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/environments` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/environments` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Ambientes da conta com o novo: [results/01-environments-lista.png](results/01-environments-lista.png)

  ![Ambientes da conta com o novo](results/01-environments-lista.png)
- Aviso de limite: [results/02-environments-limite.png](results/02-environments-limite.png)

  ![Aviso de limite](results/02-environments-limite.png)
- Services com env=qa-env-q6aed13a9: só o serviço do ambiente: [results/03-services-por-ambiente.png](results/03-services-por-ambiente.png)

  ![Services com env=qa-env-q6aed13a9: só o serviço do ambiente](results/03-services-por-ambiente.png)
- Formulário de novo ambiente: [results/04-environments-tela.png](results/04-environments-tela.png)

  ![Formulário de novo ambiente](results/04-environments-tela.png)
- Formulário de novo ambiente (tema claro): [results/05-environments-tela-light.png](results/05-environments-tela-light.png)

  ![Formulário de novo ambiente (tema claro)](results/05-environments-tela-light.png)
- Formulário de novo ambiente (celular 390 px): [results/06-environments-tela-mobile.png](results/06-environments-tela-mobile.png)

  ![Formulário de novo ambiente (celular 390 px)](results/06-environments-tela-mobile.png)
- Saída completa: [results/result.json](results/result.json)
