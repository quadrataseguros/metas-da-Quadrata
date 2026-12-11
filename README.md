# Quadrata - Metas

Painel de metas da equipe da Quadrata Seguros. Um único site com três telas que mostram os mesmos dados ao vivo:

- **Vendedoras** (`/#vendedoras`): cada uma entra com o próprio nome e PIN. A venda sai sempre no nome de quem entrou.
  Cada venda leva prêmio líquido, percentual de comissão e nome do cliente (obrigatórios). Percentual, comissão em R$ e cliente aparecem só no Master.
- **Master** (`/#master`): entra com a senha master. Lança as vendas do ano anterior por seguradora e produto (aceita colar do Excel), ajusta pontos, níveis e premiação e apaga vendas lançadas por engano.
- **Monitor** (`/tv?k=CHAVE`): link fixo para a TV, só leitura, atualiza sozinho e mostra um aviso em tela cheia a cada venda nova.

- **Funil do WhatsApp Equipe**: quando o cartão do cliente entra em "Proposta enviada", a venda chega sozinha, no nome da vendedora responsável, e comemora na TV. Se o cartão for para "Recusada", a venda sai. Detalhes em [Integração com o WhatsApp Equipe](#integração-com-o-whatsapp-equipe).

Financiamento e consórcio contam só pela Porto. A meta por seguradora é o mesmo mês do ano anterior mais o percentual de crescimento definido na tela master (10% por padrão).

## Publicar no Render

1. No Render, clique em **New > Blueprint** e escolha este repositório. O arquivo `render.yaml` cria o site e o banco Postgres.
2. Preencha as variáveis que o Render pedir:
   - `MASTER_PASSWORD`: a senha master (só do Fabricio).
   - `PIN_DYOVANNA`, `PIN_ANACLARA`, `PIN_ALANA` e `PIN_FABRICIO`: o PIN de cada vendedor.
3. Depois do deploy, abra **Environment** no serviço `arena-quadrata` e copie o valor de `MONITOR_KEY`. O link da TV é `https://SEU-ENDERECO.onrender.com/tv?k=MONITOR_KEY`.

Para trocar uma senha ou PIN, altere a variável no Render; o site reinicia sozinho. Quem já estava logado continua logado até sair. Para derrubar todos os acessos, gere um novo `SESSION_SECRET`.

## Rodar no computador

```
npm install
MASTER_PASSWORD=teste PIN_DYOVANNA=1 PIN_ANACLARA=2 PIN_ALANA=3 PIN_FABRICIO=4 MONITOR_KEY=tv npm start
```

Sem `DATABASE_URL`, os dados ficam no arquivo `dados-local.json`.

## Integração com o WhatsApp Equipe

O funil do WhatsApp Equipe lança e retira vendas por uma chave própria, sem senha nem PIN.

- `PUT /api/integracao/vendas/:origem` cria a venda ou, se a origem já existe, atualiza a mesma venda (não comemora de novo na TV). A origem é o id do cartão (`wq-<id>`), então repetir o pedido nunca duplica.
- `DELETE /api/integracao/vendas/:origem` retira a venda. Repetir não dá erro.
- Cabeçalho `Authorization: Bearer <INTEGRACAO_KEY>`. Sem a variável `INTEGRACAO_KEY`, a integração fica desligada (responde 503).
- O corpo é o mesmo da tela da vendedora e passa pelas mesmas validações: `vendedora`, `produto`, `seguradora`, `data` (AAAA-MM-DD), `tipo` (`novo` ou `renovacao`), `cliente`, `valor` e `percentual` (ou `credito` para consórcio e financiamento). Telefone e CPF não vêm.
- A vendedora e o master continuam podendo editar ou apagar essas vendas na Arena.

Para ligar: no Render, copie o valor de `INTEGRACAO_KEY` do serviço `arena-quadrata` (se não existir, crie a variável com um texto longo e aleatório) e cole no WhatsApp Equipe como `ARENA_INTEGRATION_KEY`, junto com `ARENA_URL` (o endereço da Arena).

Testar no computador: `npm test` (sobe o servidor com arquivo local e confere criar, repetir, atualizar, validar e retirar).

## Arena dentro do Dashboard do WhatsApp Equipe

O Dashboard do Equipe mostra a Arena num quadro (iframe) no topo. O navegador bloqueia cookie de terceiros, então a Arena embutida não usa cookie:

1. O servidor do Equipe chama `POST /api/integracao/sessao` com `Authorization: Bearer <INTEGRACAO_KEY>` e o corpo `{"role":"master"}`, `{"role":"equipe","vendedora":"alana"}` ou `{"role":"monitor"}`.
2. A Arena devolve um token assinado que vale 12 horas. A chave de integração fica só no servidor do Equipe.
3. O quadro abre `/embed#t=<token>`. A página guarda o token só naquela aba, tira ele do endereço e o envia no cabeçalho `Authorization` (e em `?s=` apenas no tempo real, que não aceita cabeçalho).

Variável opcional `EMBED_ORIGIN` (ex.: `https://whatsapp-quadrata.onrender.com`): só esse endereço pode embutir a Arena (`frame-ancestors`). Recomendado em produção. Sem ela, qualquer site pode embutir `/embed`, mas continua precisando de token.

Testar: `npm test` (inclui `test/embed.test.js`: sessão só com a chave, perfis, token adulterado, monitor só leitura, `?s=` só no tempo real, cabeçalho de embutir).
