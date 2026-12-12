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

## Mudar do Render para o Railway

O arquivo `railway.json` já diz ao Railway como subir o site (`npm start`, verificação em `/healthz`). Os dados do banco antigo são copiados sozinhos na primeira subida, pela variável `COPIAR_DE_DATABASE_URL` (código em `copiar-banco.js`). A cópia só acontece se o banco novo estiver vazio, então repetir o deploy não duplica nada.

1. No Railway, abra o projeto de produção (o mesmo do Quadrata App).
2. **New > Database > PostgreSQL**. Renomeie para `Postgres-Arena`.
3. **New > GitHub Repo** e escolha `metas-da-Quadrata`. Renomeie o serviço para `arena-quadrata`.
4. Na aba **Variables** do serviço `arena-quadrata`, crie:
   - `DATABASE_URL` = `${{Postgres-Arena.DATABASE_URL}}`
   - `NODE_ENV` = `production`
   - `SESSION_SECRET` = `${{secret(48)}}` (o Railway gera sozinho; todos precisarão entrar de novo)
   - Copiados do Render (serviço `arena-quadrata`, aba Environment), com o mesmo valor: `MONITOR_KEY` (mantém o link da TV), `INTEGRACAO_KEY` (mantém a ligação com o weZap), `MASTER_PASSWORD`, `PIN_DYOVANNA`, `PIN_ANACLARA`, `PIN_ALANA`, `PIN_FABRICIO`.
   - `COPIAR_DE_DATABASE_URL` = o **External Database URL** do banco `arena-quadrata-db` no Render (botão **Connect**, aba External).
5. Faça o deploy. Nos logs deve aparecer `cópia do banco antigo: {"vendas":…,"historico":…,"config":…}`. Se aparecer `Falha ao iniciar`, nada foi gravado: confira o endereço e faça o deploy de novo.
6. Em **Settings > Networking**, gere o domínio do Railway e entre como Master para conferir as vendas e metas.
7. Apague a variável `COPIAR_DE_DATABASE_URL`.
8. Troque o endereço da Arena onde ele é usado: o link da TV (`https://NOVO-ENDERECO/tv?k=MONITOR_KEY`) e a variável `ARENA_URL` do weZap.
9. Depois de uma semana sem problemas, suspenda e apague o serviço `arena-quadrata` e o banco `arena-quadrata-db` no Render.

Faça a troca num horário sem vendas sendo lançadas: o que for lançado no Render depois da cópia não vai para o Railway.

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
