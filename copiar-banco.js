// Cópia única do banco antigo para o novo (mudança do Render para o Railway).
// Liga só quando a variável COPIAR_DE_DATABASE_URL existe e o banco novo ainda está vazio.
// Copia as tabelas vendas, historico e config numa transação só. Depois da cópia, apague a variável.
const { Pool } = require("pg");

const TABELAS = ["vendas", "historico", "config"];
// Lê tudo como texto: datas, números e JSON voltam exatamente como estavam, sem conversão de fuso.
const comoTexto = { getTypeParser: () => (v) => v };

function abre(url) {
  const local = /localhost|127\.0\.0\.1/.test(url);
  return new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, types: comoTexto, max: 2 });
}

async function copiarBancoAntigo(origemUrl, destinoUrl) {
  if (!origemUrl || !destinoUrl) return { copiou: false, motivo: "sem variável" };
  if (origemUrl === destinoUrl) return { copiou: false, motivo: "origem igual ao destino" };
  const origem = abre(origemUrl), destino = abre(destinoUrl);
  const cli = await destino.connect();
  try {
    await cli.query("BEGIN");
    // Trava para dois processos não copiarem ao mesmo tempo.
    await cli.query("SELECT pg_advisory_xact_lock(4242001)");
    for (const t of TABELAS) {
      const { rows } = await cli.query(`SELECT 1 FROM ${t} LIMIT 1`);
      if (rows.length) { await cli.query("ROLLBACK"); return { copiou: false, motivo: `banco novo já tem dados em ${t}` }; }
    }
    const total = {};
    for (const t of TABELAS) {
      const { rows, fields } = await origem.query(`SELECT * FROM ${t}`);
      const destinoCols = new Set((await cli.query(`SELECT * FROM ${t} LIMIT 0`)).fields.map((f) => f.name));
      const cols = fields.map((f) => f.name).filter((c) => destinoCols.has(c));
      const lista = cols.map((c) => `"${c}"`).join(", ");
      const marcas = cols.map((_, i) => `$${i + 1}`).join(", ");
      for (const r of rows) await cli.query(`INSERT INTO ${t} (${lista}) VALUES (${marcas})`, cols.map((c) => r[c]));
      total[t] = rows.length;
    }
    await cli.query("COMMIT");
    return { copiou: true, total };
  } catch (e) {
    await cli.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    cli.release();
    await Promise.all([origem.end(), destino.end()]);
  }
}

module.exports = { copiarBancoAntigo };
