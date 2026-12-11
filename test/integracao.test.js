// Testes da entrada de vendas por chave de integração (funil do WhatsApp Equipe).
// Sobe o servidor com o arquivo local (sem Postgres) numa porta livre.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PORT = 3900 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = "chave-de-teste-integracao-1234567890";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-"));
let srv;

before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, DATABASE_URL: "", PORT: String(PORT), DATA_FILE: path.join(dir, "dados.json"), MASTER_PASSWORD: "master",
      PIN_DYOVANNA: "1", PIN_ANACLARA: "2", PIN_ALANA: "3", PIN_FABRICIO: "4", INTEGRACAO_KEY: KEY },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/healthz")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("servidor não subiu");
});
after(() => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

const venda = { vendedora: "alana", produto: "auto", seguradora: "PORTO", data: "2026-12-10", tipo: "novo", cliente: "Maria Souza", valor: 2134.55, percentual: 15 };
const put = (origem, body, key = KEY) => fetch(`${BASE}/api/integracao/vendas/${origem}`, {
  method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body),
});
const del = (origem, key = KEY) => fetch(`${BASE}/api/integracao/vendas/${origem}`, { method: "DELETE", headers: { authorization: `Bearer ${key}` } });
async function vendasMaster() {
  const login = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tipo: "master", senha: "master" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  return (await (await fetch(BASE + "/api/estado", { headers: { cookie } })).json()).vendas;
}

test("recusa chave errada ou ausente", async () => {
  assert.equal((await put("wq-11111111-aaaa", venda, "errada")).status, 401);
  const semChave = await fetch(`${BASE}/api/integracao/vendas/wq-11111111-aaaa`, { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(semChave.status, 401);
});

test("cria uma vez e repetir não duplica; atualizar mantém a mesma venda", async () => {
  const a = await (await put("wq-22222222-bbbb", venda)).json();
  assert.equal(a.criada, true);
  const b = await (await put("wq-22222222-bbbb", venda)).json();
  assert.equal(b.criada, false);
  assert.equal(b.id, a.id);
  await put("wq-22222222-bbbb", { ...venda, valor: 3000, seguradora: "AZUL" });
  const lista = (await vendasMaster()).filter((v) => v.id === a.id);
  assert.equal(lista.length, 1);
  assert.equal(lista[0].valor, 3000);
  assert.equal(lista[0].seguradora, "AZUL");
  assert.equal(lista[0].comissao, 450);
  assert.equal(lista[0].cliente, "Maria Souza");
});

test("valida a venda com as mesmas regras da tela", async () => {
  const r = await put("wq-33333333-cccc", { ...venda, seguradora: "INEXISTENTE" });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /Seguradora/);
  assert.equal((await put("wq-33333333-cccc", { ...venda, vendedora: "outra" })).status, 400);
  assert.equal((await put("origem invalida", venda)).status, 400);
});

test("consórcio usa o crédito e fica só na Porto", async () => {
  const r = await (await put("wq-44444444-dddd", { ...venda, produto: "consorcio", seguradora: "AZUL", credito: 100000, valor: 0 })).json();
  const v = (await vendasMaster()).find((x) => x.id === r.id);
  assert.equal(v.seguradora, "PORTO");
  assert.equal(v.valor, 0);
  assert.equal(v.comissao, 300);
});

test("retirar apaga a venda e repetir não dá erro", async () => {
  const { id } = await (await put("wq-55555555-eeee", venda)).json();
  assert.deepEqual(await (await del("wq-55555555-eeee")).json(), { ok: true, removida: true });
  assert.deepEqual(await (await del("wq-55555555-eeee")).json(), { ok: true, removida: false });
  assert.equal((await vendasMaster()).some((v) => v.id === id), false);
});
