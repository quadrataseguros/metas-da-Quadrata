// Cópia do banco antigo para o novo. Só roda quando TEST_PG_ORIGEM e TEST_PG_DESTINO apontam para
// dois bancos Postgres vazios de teste (ex.: postgres://postgres:pg@localhost/origem). Sem elas, pula.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { copiarBancoAntigo } = require("../copiar-banco");

const ORIGEM = process.env.TEST_PG_ORIGEM, DESTINO = process.env.TEST_PG_DESTINO;
const pular = !ORIGEM || !DESTINO;
let o, d;

async function criaTabelas(url) {
  process.env.DATABASE_URL = url;
  delete require.cache[require.resolve("../store")];
  await require("../store").init();
}

before(async () => {
  if (pular) return;
  o = new Pool({ connectionString: ORIGEM }); d = new Pool({ connectionString: DESTINO });
  for (const p of [o, d]) await p.query("DROP TABLE IF EXISTS vendas, historico, config");
  await criaTabelas(ORIGEM); await criaTabelas(DESTINO);
  await o.query(`INSERT INTO vendas (id, vendedora, produto, seguradora, valor, data, obs, ts, cliente, tipo, percentual, comissao, origem)
    VALUES ('v1','alana','auto','PORTO',2134.55,'2026-12-01','',1765000000000,'Maria','novo',15,320.18,'wq-1'),
           ('v2','dyovanna','consorcio','PORTO',0,'2026-01-31','obs',1765000000001,'João','renovacao',NULL,NULL,NULL)`);
  await o.query(`UPDATE vendas SET credito = 100000 WHERE id = 'v2'`);
  await o.query(`INSERT INTO historico (chave, valores) VALUES ('2025-11', '{"PORTO":{"auto":1000.5}}')`);
  await o.query(`INSERT INTO config (id, dados) VALUES ('regras', '{"metasMes":{"2026-12":{"liberado":true}},"lista":[1,2]}')`);
});
after(async () => { if (o) await o.end(); if (d) await d.end(); });

test("copia as três tabelas sem mudar datas, números nem JSON", { skip: pular }, async () => {
  const r = await copiarBancoAntigo(ORIGEM, DESTINO);
  assert.equal(r.copiou, true);
  assert.deepEqual(r.total, { vendas: 2, historico: 1, config: 1 });
  const sel = "SELECT id, to_char(data,'YYYY-MM-DD') d, valor::text, credito::text, comissao::text, ts::text, origem, cliente FROM vendas ORDER BY id";
  assert.deepEqual((await d.query(sel)).rows, (await o.query(sel)).rows);
  const h = (await d.query("SELECT valores FROM historico")).rows[0].valores;
  assert.deepEqual(h, { PORTO: { auto: 1000.5 } });
  const c = (await d.query("SELECT dados FROM config")).rows[0].dados;
  assert.deepEqual(c, { metasMes: { "2026-12": { liberado: true } }, lista: [1, 2] });
});

test("não copia de novo quando o banco novo já tem dados", { skip: pular }, async () => {
  const r = await copiarBancoAntigo(ORIGEM, DESTINO);
  assert.equal(r.copiou, false);
  assert.equal((await d.query("SELECT count(*)::int n FROM vendas")).rows[0].n, 2);
});

test("sem endereço de origem não faz nada", async () => {
  assert.deepEqual(await copiarBancoAntigo("", "postgres://x"), { copiou: false, motivo: "sem variável" });
});
