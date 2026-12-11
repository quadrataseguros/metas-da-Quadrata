// Testes da Arena embutida (iframe do WhatsApp Equipe): sessão por token, sem cookie.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PORT = 4500 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = "chave-de-teste-integracao-1234567890";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arena-embed-"));
let srv;

before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, DATABASE_URL: "", PORT: String(PORT), DATA_FILE: path.join(dir, "dados.json"), MASTER_PASSWORD: "master",
      PIN_DYOVANNA: "1", PIN_ANACLARA: "2", PIN_ALANA: "3", PIN_FABRICIO: "4", INTEGRACAO_KEY: KEY, EMBED_ORIGIN: "https://equipe.exemplo.com" },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/healthz")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("servidor não subiu");
});
after(() => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

const sessao = (body, key = KEY) => fetch(`${BASE}/api/integracao/sessao`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body),
});
const eu = (token) => fetch(`${BASE}/api/eu`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());

test("sem a chave de integração não há sessão", async () => {
  assert.equal((await sessao({ role: "master" }, "errada")).status, 401);
  assert.equal((await fetch(`${BASE}/api/integracao/sessao`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
});

test("perfil inválido ou vendedora inexistente é recusado", async () => {
  assert.equal((await sessao({ role: "admin" })).status, 400);
  assert.equal((await sessao({ role: "equipe", vendedora: "ninguem" })).status, 400);
});

test("token vale como sessão no cabeçalho, com o perfil pedido", async () => {
  const m = await (await sessao({ role: "master" })).json();
  assert.deepEqual(await eu(m.token), { role: "master", vendedora: null });
  const e = await (await sessao({ role: "equipe", vendedora: "alana" })).json();
  assert.deepEqual(await eu(e.token), { role: "equipe", vendedora: "alana" });
  const o = await (await sessao({ role: "monitor" })).json();
  assert.deepEqual(await eu(o.token), { role: "monitor", vendedora: null });
});

test("token adulterado não vale", async () => {
  const m = await (await sessao({ role: "monitor" })).json();
  const [corpo, assinatura] = m.token.split(".");
  const falso = Buffer.from(JSON.stringify({ role: "master", exp: Date.now() + 1e6 })).toString("base64url") + "." + assinatura;
  assert.equal((await eu(falso)).role, null);
  assert.equal((await eu(corpo + ".x")).role, null);
});

test("a chave de integração não serve como sessão", async () => {
  assert.equal((await eu(KEY)).role, null);
});

test("monitor lê o estado e não lança venda", async () => {
  const o = await (await sessao({ role: "monitor" })).json();
  const h = { authorization: `Bearer ${o.token}`, "content-type": "application/json" };
  assert.equal((await fetch(`${BASE}/api/estado`, { headers: h })).status, 200);
  const r = await fetch(`${BASE}/api/vendas`, { method: "POST", headers: h, body: JSON.stringify({ vendedora: "alana", produto: "auto", seguradora: "PORTO", data: "2026-12-10", tipo: "novo", valor: 100 }) });
  assert.equal(r.status, 403);
});

test("tempo real aceita o token em ?s=, e só nessa rota", async () => {
  const m = await (await sessao({ role: "master" })).json();
  const ctl = new AbortController();
  const ok = await fetch(`${BASE}/api/ao-vivo?s=${encodeURIComponent(m.token)}`, { signal: ctl.signal });
  assert.equal(ok.status, 200);
  ctl.abort();
  const fora = await fetch(`${BASE}/api/eu?s=${encodeURIComponent(m.token)}`).then((r) => r.json());
  assert.equal(fora.role, null);
});

test("/embed abre sem cookie e limita quem pode embutir", async () => {
  const r = await fetch(`${BASE}/embed`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy") || "", /frame-ancestors 'self' https:\/\/equipe\.exemplo\.com/);
  assert.match(await r.text(), /arena_embed/);
});
