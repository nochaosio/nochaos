# Heartbeats

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/heartbeats/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 35 verificações ok, 0 falhas, 0 ressalvas de UX | 182 s

## Objetivo

Verificar o ciclo de um heartbeat: criação pelo formulário da tela, URL de ping com token, ping por curl (GET/POST, sem chave), estados nodata -> ok -> firing após o silêncio -> ok, histórico e token inválido após excluir.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Nenhuma chave necessária (o token do heartbeat é a credencial)

## Passos

1. Em `/heartbeats`, clicar "New heartbeat", digitar o nome, intervalo "1 hour", criar
2. Copiar o curl mostrado no cartão e executar
3. Criar pela API um heartbeat de 1 min (`<slug>`) para ver o disparo
4. Pingar, esperar ok; esperar 60 s de silêncio até firing; pingar de novo até ok
5. Histórico; slug duplicado e inválido; token desconhecido e malformado
6. Excluir pela tela (confirmação) e pela API; ping com token excluído

## Entrada (valores exatos)

- Pela tela: nome `qa-hb-<RUN> nightly backup`, "Expected at least every" = 1 hour
- Pela API: `{ kind: "heartbeat", window_s: 60, config: { heartbeat: "qa-hb-<RUN>-fast" } }`
- Pings: `curl -fsS -X POST https://nochaos.io/api/heartbeats/<token>/ping` e GET

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. cartão novo com curl e token `hb_...`
2. ping 200; last ping registrado
3. nodata antes do 1º ping, ok depois, firing após ~60 s, ok no próximo ping
4. histórico ok->firing e firing->ok
5. duplicado e slug inválido 400; token desconhecido 404
6. excluído: ping 404

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | Tela | formulário "New heartbeat" abre | ok |  |
| 3 | Tela | heartbeat criado pela tela | ok | qa-hb-q6aed13a9-nightly-backup 3600s |
| 4 | Tela | slug derivado do nome | ok | qa-hb-q6aed13a9-nightly-backup |
| 5 | Tela | cartão mostra o curl com o token hb_ | ok | curl -fsS -X POST https://nochaos.io/api/heartbeats/hb_f08195…/ping |
| 6 | API | curl -X POST mostrado na tela: 200 | ok |  |
| 7 | API | último ping registrado | ok | 2026-11-05T23:41:35.405929Z |
| 8 | API | heartbeat de 1 min criado; comparação fixada em silêncio > janela | ok | > 60 |
| 9 | API | slug duplicado recusado | ok |  |
| 10 | API | slug inválido recusado | ok |  |
| 11 | API | nunca pingado: nodata | ok |  |
| 12 | API | ping GET 200 | ok |  |
| 13 | API | token desconhecido 404 | ok |  |
| 14 | API | token malformado 404 | ok |  |
| 15 | API | ok enquanto pinga | ok |  |
| 16 | API | dispara após 60 s de silêncio | ok | após 56 s sem ping, silêncio 60 s |
| 17 | Tela | Heartbeats (disparando): renderiza sem erro de tela | ok | 734 chars, em /heartbeats |
| 18 | Tela | Heartbeats (disparando): mostra os dados enviados | ok | qa-hb-q6aed13a9 fast, /firing\|silent/i |
| 19 | UX | Heartbeats (disparando) [dark]: sem erros no console | ok |  |
| 20 | UX | Heartbeats (disparando) [dark]: sem chamadas de API falhando | ok |  |
| 21 | UX | Heartbeats (disparando) [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 22 | UX | Heartbeats (disparando) [light]: sem erros no console | ok |  |
| 23 | UX | Heartbeats (disparando) [light]: sem chamadas de API falhando | ok |  |
| 24 | UX | Heartbeats (disparando) [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 25 | UX | Heartbeats (disparando) [mobile]: sem erros no console | ok |  |
| 26 | UX | Heartbeats (disparando) [mobile]: sem chamadas de API falhando | ok |  |
| 27 | UX | Heartbeats (disparando) [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 28 | UX | Heartbeats (disparando) [390px]: sem rolagem horizontal | ok | 0px |
| 29 | API | ping de novo | ok |  |
| 30 | API | recupera no próximo ping | ok |  |
| 31 | API | histórico ok->firing e firing->ok | ok | firing->ok ok->firing nodata->ok ok->nodata |
| 32 | Tela | excluir pela tela remove o heartbeat | ok |  |
| 33 | API | URL do heartbeat excluído responde 404 | ok |  |
| 34 | API | excluir heartbeat de 1 min | ok |  |
| 35 | API | token excluído responde 404 | ok |  |

Observações da execução:

- texto do botão de criar: Create — the ping URL appears below

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/heartbeats` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/heartbeats` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/heartbeats` | celular 390 px | 0.3 s | 0.3 s | sim | 0 | 0 | 0 px |

### Defeitos encontrados neste teste

- **[baixa] Heartbeats: botão de criar com texto longo ("Create — the ping URL appears below")** (já conhecido: producao-prontidao "texto do botão de criar heartbeat"). Confirmado.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Formulário de novo heartbeat preenchido: [results/01-heartbeat-formulario.png](results/01-heartbeat-formulario.png)

  ![Formulário de novo heartbeat preenchido](results/01-heartbeat-formulario.png)
- Cartão do heartbeat com o curl de ping: [results/02-heartbeat-cartao.png](results/02-heartbeat-cartao.png)

  ![Cartão do heartbeat com o curl de ping](results/02-heartbeat-cartao.png)
- Heartbeat de 1 min disparando (silêncio): [results/03-heartbeat-firing.png](results/03-heartbeat-firing.png)

  ![Heartbeat de 1 min disparando (silêncio)](results/03-heartbeat-firing.png)
- Heartbeat de 1 min disparando (silêncio) (tema claro): [results/04-heartbeat-firing-light.png](results/04-heartbeat-firing-light.png)

  ![Heartbeat de 1 min disparando (silêncio) (tema claro)](results/04-heartbeat-firing-light.png)
- Heartbeat de 1 min disparando (silêncio) (celular 390 px): [results/05-heartbeat-firing-mobile.png](results/05-heartbeat-firing-mobile.png)

  ![Heartbeat de 1 min disparando (silêncio) (celular 390 px)](results/05-heartbeat-firing-mobile.png)
- Saída completa: [results/result.json](results/result.json)
