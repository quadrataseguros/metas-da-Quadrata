// Onde os dados ficam: Postgres quando DATABASE_URL existe (Render), senão um arquivo JSON local (testes).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const url = process.env.DATABASE_URL;

if (url) {
  const { Pool } = require("pg");
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false } });
  const q = (sql, args) => pool.query(sql, args);

  module.exports = {
    tipo: "postgres",
    async init() {
      await q(`CREATE TABLE IF NOT EXISTS vendas (
        id TEXT PRIMARY KEY, vendedora TEXT NOT NULL, produto TEXT NOT NULL, seguradora TEXT NOT NULL,
        valor NUMERIC NOT NULL DEFAULT 0, data DATE NOT NULL, obs TEXT NOT NULL DEFAULT '', ts BIGINT NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await q(`ALTER TABLE vendas ADD COLUMN IF NOT EXISTS cliente TEXT NOT NULL DEFAULT ''`);
      await q(`ALTER TABLE vendas ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'novo'`);
      await q(`ALTER TABLE vendas ADD COLUMN IF NOT EXISTS credito NUMERIC`);
      await q(`ALTER TABLE vendas ADD COLUMN IF NOT EXISTS percentual NUMERIC`);
      await q(`ALTER TABLE vendas ADD COLUMN IF NOT EXISTS comissao NUMERIC`);
      await q(`CREATE INDEX IF NOT EXISTS vendas_data ON vendas (data)`);
      // Venda vinda de outro sistema (ex.: funil do WhatsApp Equipe): o id de lá, para não duplicar.
      await q(`ALTER TABLE vendas ADD COLUMN IF NOT EXISTS origem TEXT`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS vendas_origem ON vendas (origem)`);
      await q(`CREATE TABLE IF NOT EXISTS historico (chave TEXT PRIMARY KEY, valores JSONB NOT NULL, atualizado TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await q(`CREATE TABLE IF NOT EXISTS config (id TEXT PRIMARY KEY, dados JSONB NOT NULL)`);
    },
    async estado() {
      const [v, h, c] = await Promise.all([
        q(`SELECT id, vendedora, produto, seguradora, valor::float AS valor, to_char(data,'YYYY-MM-DD') AS data, obs, ts,
                tipo, cliente, percentual::float AS percentual, comissao::float AS comissao, credito::float AS credito
           FROM vendas WHERE data >= (current_date - interval '400 days') ORDER BY data DESC, ts DESC`),
        q(`SELECT chave, valores FROM historico`),
        q(`SELECT id, dados FROM config WHERE id IN ('regras','capacitacao','renovacoes')`),
      ]);
      const cfg = Object.fromEntries(c.rows.map((r) => [r.id, r.dados]));
      const ts = (r) => ({ ...r, ts: Number(r.ts) });
      return {
        vendas: v.rows.map(ts),
        historico: Object.fromEntries(h.rows.map((r) => [r.chave, { valores: r.valores }])),
        regras: cfg.regras || null,
        capacitacao: cfg.capacitacao || {},
        renovacoes: cfg.renovacoes || {},
      };
    },
    async addVenda(v) {
      const id = crypto.randomUUID();
      await q(`INSERT INTO vendas (id, vendedora, produto, seguradora, valor, data, obs, ts, cliente, percentual, comissao, tipo, credito) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [id, v.vendedora, v.produto, v.seguradora, v.valor, v.data, v.obs, v.ts, v.cliente, v.percentual, v.comissao, v.tipo, v.credito]);
      return { id, ...v };
    },
    // Cria ou atualiza pela origem. Na atualização mantém id e ts (a TV não comemora de novo).
    async upsertOrigem(v) {
      const r = await q(`INSERT INTO vendas (id, vendedora, produto, seguradora, valor, data, obs, ts, cliente, percentual, comissao, tipo, credito, origem)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          ON CONFLICT (origem) DO UPDATE SET vendedora=$2, produto=$3, seguradora=$4, valor=$5, data=$6, cliente=$9, percentual=$10,
            comissao=$11, tipo=$12, credito=$13
          RETURNING id, ts, (xmax = 0) AS criada`,
        [crypto.randomUUID(), v.vendedora, v.produto, v.seguradora, v.valor, v.data, v.obs, v.ts, v.cliente, v.percentual, v.comissao, v.tipo, v.credito, v.origem]);
      const row = r.rows[0];
      return { venda: { ...v, id: row.id, ts: Number(row.ts) }, criada: row.criada };
    },
    async delOrigem(origem) { return (await q(`DELETE FROM vendas WHERE origem = $1`, [origem])).rowCount > 0; },
    delVenda: (id) => q(`DELETE FROM vendas WHERE id = $1`, [id]),
    zerarVendas: () => q(`DELETE FROM vendas`),
    async getVenda(id) {
      const r = await q(`SELECT id, vendedora, produto, seguradora, valor::float AS valor, to_char(data,'YYYY-MM-DD') AS data, obs, ts,
                tipo, cliente, percentual::float AS percentual, comissao::float AS comissao, credito::float AS credito FROM vendas WHERE id = $1`, [id]);
      return r.rows[0] ? { ...r.rows[0], ts: Number(r.rows[0].ts) } : null;
    },
    updVenda: (v) => q(`UPDATE vendas SET vendedora=$2, produto=$3, seguradora=$4, valor=$5, data=$6, tipo=$7, cliente=$8, percentual=$9, comissao=$10, credito=$11 WHERE id=$1`,
      [v.id, v.vendedora, v.produto, v.seguradora, v.valor, v.data, v.tipo, v.cliente, v.percentual, v.comissao, v.credito]),
    setHistorico: (chave, valores) => q(
      `INSERT INTO historico (chave, valores) VALUES ($1, $2) ON CONFLICT (chave) DO UPDATE SET valores = $2, atualizado = now()`,
      [chave, JSON.stringify(valores)]),
    setRegras: (r) => q(`INSERT INTO config (id, dados) VALUES ('regras', $1) ON CONFLICT (id) DO UPDATE SET dados = $1`, [JSON.stringify(r)]),
    setRenovacoes: (dados) => q(`INSERT INTO config (id, dados) VALUES ('renovacoes', $1) ON CONFLICT (id) DO UPDATE SET dados = $1`, [JSON.stringify(dados)]),
    // marca/desmarca um item de capacitação da vendedora (atualização atômica no JSONB)
    setCap: (vend, item, valor) => valor
      ? q(`INSERT INTO config (id, dados) VALUES ('capacitacao', jsonb_build_object($1::text, jsonb_build_object($2::text, $3::bigint)))
           ON CONFLICT (id) DO UPDATE SET dados = jsonb_set(config.dados, ARRAY[$1::text], COALESCE(config.dados->$1::text, '{}'::jsonb) || jsonb_build_object($2::text, $3::bigint))`, [vend, item, valor])
      : q(`UPDATE config SET dados = jsonb_set(dados, ARRAY[$1::text], COALESCE(dados->$1::text, '{}'::jsonb) - $2::text) WHERE id = 'capacitacao'`, [vend, item]),
  };
} else {
  const file = process.env.DATA_FILE || path.join(__dirname, "dados-local.json");
  let db = { vendas: [], historico: {}, regras: null, capacitacao: {}, renovacoes: {} };
  const save = () => fs.writeFileSync(file, JSON.stringify(db, null, 2));
  module.exports = {
    tipo: "arquivo local " + file,
    async init() { if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, "utf8")); },
    async estado() { return db; },
    async addVenda(v) { const venda = { id: crypto.randomUUID(), ...v }; db.vendas.unshift(venda); save(); return venda; },
    async upsertOrigem(v) {
      const antiga = db.vendas.find((x) => x.origem === v.origem);
      if (antiga) { Object.assign(antiga, { ...v, id: antiga.id, ts: antiga.ts, obs: antiga.obs }); save(); return { venda: antiga, criada: false }; }
      const venda = { id: crypto.randomUUID(), ...v }; db.vendas.unshift(venda); save(); return { venda, criada: true };
    },
    async delOrigem(origem) { const n = db.vendas.length; db.vendas = db.vendas.filter((v) => v.origem !== origem); save(); return db.vendas.length < n; },
    async delVenda(id) { db.vendas = db.vendas.filter((v) => v.id !== id); save(); },
    async zerarVendas() { db.vendas = []; save(); },
    async getVenda(id) { return db.vendas.find((v) => v.id === id) || null; },
    async updVenda(v) { db.vendas = db.vendas.map((x) => (x.id === v.id ? v : x)); save(); },
    async setHistorico(chave, valores) { db.historico[chave] = { valores }; save(); },
    async setRegras(r) { db.regras = r; save(); },
    async setRenovacoes(d) { db.renovacoes = d; save(); },
    async setCap(vend, item, valor) { db.capacitacao ??= {}; const m = (db.capacitacao[vend] ??= {}); if (valor) m[item] = valor; else delete m[item]; save(); },
  };
}
