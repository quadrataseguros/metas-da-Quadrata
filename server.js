// Quadrata - Metas: painel de metas da equipe da Quadrata Seguros.
// Três telas no mesmo endereço: #vendedoras, #master e #monitor.
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const store = require("./store");

const PORT = process.env.PORT || 3000;
const MASTER_PASSWORD = process.env.MASTER_PASSWORD || "";
const PINS = {
  dyovanna: process.env.PIN_DYOVANNA || "",
  anaclara: process.env.PIN_ANACLARA || "",
  alana: process.env.PIN_ALANA || "",
  fabricio: process.env.PIN_FABRICIO || "",
};
const MONITOR_KEY = process.env.MONITOR_KEY || "";
// Chave que outro sistema (o funil do WhatsApp Equipe) usa para lançar vendas. Vazia = integração desligada.
const INTEGRACAO_KEY = process.env.INTEGRACAO_KEY || "";
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const COOKIE = "arena_sessao";
const MAX_AGE_DAYS = 180;

if (!MASTER_PASSWORD || Object.values(PINS).some((p) => !p)) {
  console.warn("Aviso: defina MASTER_PASSWORD, PIN_DYOVANNA, PIN_ANACLARA, PIN_ALANA e PIN_FABRICIO nas variáveis de ambiente.");
}

// Percentual, comissão e nome do cliente são sigilosos: só o master recebe.
const SIGILO = ["cliente", "percentual", "comissao"];
// Consórcio e financiamento: comissão de 0,3% do crédito. Ficam fora da produção (valor = 0) e aparecem à parte.
const PCT_CREDITO = 0.3;
const publica = (v) => { const o = { ...v }; for (const k of [...SIGILO, "origem"]) delete o[k]; return o; };

const VENDEDORAS = ["dyovanna", "anaclara", "alana", "fabricio"];
const PRODUTOS = ["auto", "resid", "vida", "empre", "outros", "financ", "consorcio"];
const SO_PORTO = ["financ", "consorcio"];
const SEGURADORAS = ["PORTO", "AZUL", "ITAÚ", "ALLIANZ", "TOKIO MARINE", "BRADESCO", "YELLUM", "HDI", "SUHAI", "ZURICH", "MITSUI", "ALIRO", "OUTRA"];

/* ---------- sessão em cookie assinado ---------- */
const sign = (v) => crypto.createHmac("sha256", SESSION_SECRET).update(v).digest("base64url");
function makeToken(role, vendedora, ttlMs = MAX_AGE_DAYS * 864e5) {
  const body = Buffer.from(JSON.stringify({ role, vendedora, exp: Date.now() + ttlMs })).toString("base64url");
  return body + "." + sign(body);
}
function readToken(tok) {
  if (!tok || !tok.includes(".")) return null;
  const [body, sig] = tok.split(".");
  const good = sign(body);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const d = JSON.parse(Buffer.from(body, "base64url").toString());
    return d.exp > Date.now() ? { role: d.role, vendedora: d.vendedora || null } : null;
  } catch { return null; }
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach((c) => {
    const i = c.indexOf("=");
    if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
function setSession(res, role, vendedora) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${makeToken(role, vendedora)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_DAYS * 86400}${secure}`);
}
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "200kb" }));
// Sessão por cookie (uso normal) ou por token no cabeçalho "Authorization: Bearer" (Arena embutida no Equipe,
// onde navegadores bloqueiam cookie de terceiros). O SSE não aceita cabeçalho, então /api/ao-vivo aceita "?s=".
app.use((req, _res, next) => {
  const h = String(req.headers.authorization || "");
  let t = h.startsWith("Bearer ") ? readToken(h.slice(7).trim()) : null;
  if (!t && req.path === "/api/ao-vivo" && typeof req.query.s === "string") t = readToken(req.query.s);
  if (!t) t = readToken(cookies(req)[COOKIE]);
  req.role = t ? t.role : null;
  req.vendedora = t ? t.vendedora : null;
  next();
});

const need = (...roles) => (req, res, next) =>
  roles.includes(req.role) ? next() : res.status(req.role ? 403 : 401).json({ erro: req.role ? "Sem permissão para esta ação." : "Faça login." });

/* ---------- login ---------- */
const tries = new Map(); // limite simples contra chute de senha
function tooMany(ip) {
  const now = Date.now(), t = (tries.get(ip) || []).filter((x) => now - x < 10 * 60e3);
  tries.set(ip, t);
  return t.length >= 10;
}
app.post("/api/login", (req, res) => {
  if (tooMany(req.ip)) return res.status(429).json({ erro: "Muitas tentativas. Espere alguns minutos." });
  const { tipo, senha, vendedora } = req.body || {};
  if (tipo === "master" && MASTER_PASSWORD && same(senha, MASTER_PASSWORD)) { setSession(res, "master"); return res.json({ role: "master" }); }
  if (tipo === "equipe" && VENDEDORAS.includes(vendedora) && PINS[vendedora] && same(senha, PINS[vendedora])) {
    setSession(res, "equipe", vendedora);
    return res.json({ role: "equipe", vendedora });
  }
  tries.get(req.ip).push(Date.now());
  res.status(401).json({ erro: "Senha incorreta." });
});
app.post("/api/logout", (_req, res) => {
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});
// Link fixo para a TV: /tv?k=CHAVE entra como monitor (só leitura) e abre a tela do monitor.
app.get("/tv", (req, res) => {
  if (MONITOR_KEY && same(req.query.k || "", MONITOR_KEY)) { setSession(res, "monitor"); return res.redirect("/#monitor"); }
  res.status(401).send("Link do monitor inválido.");
});
app.get("/api/eu", (req, res) => res.json({ role: req.role || null, vendedora: req.vendedora || null }));

/* ---------- dados ---------- */
// Premiação do mês: premioPct% da comissão gerada pelo que passou do mesmo mês do ano anterior.
// A comissão fica só no servidor; o painel recebe apenas o valor da premiação.
function premiacoes(e) {
  const r = e.regras || {}, pct = +(r.premioPct ?? 10), gr = 1 + (+(r.crescimento ?? 18)) / 100;
  const meses = {};
  for (const v of e.vendas || []) (meses[v.data.slice(0, 7)] ??= []).push(v);
  const out = {};
  for (const [chave, lista] of Object.entries(meses)) {
    const tot = lista.filter((v) => !SO_PORTO.includes(v.produto)).reduce((a, v) => a + (+v.valor || 0), 0);
    const base = Object.values(((e.historico || {})[(+chave.slice(0, 4) - 1) + chave.slice(4)] || {}).valores || {})
      .reduce((a, prods) => a + Object.values(prods).reduce((b, x) => b + (+x || 0), 0), 0);
    const comp = lista.filter((v) => v.comissao != null && !SO_PORTO.includes(v.produto));
    const prem = comp.reduce((a, v) => a + (+v.valor || 0), 0), com = comp.reduce((a, v) => a + (+v.comissao || 0), 0);
    let pool = 0;
    if (base > 0 && tot > base && prem > 0 && !(r.premioSoNaMeta && tot < base * gr)) pool = (tot - base) * (com / prem) * pct / 100;
    out[chave] = Math.round(pool * 100) / 100;
  }
  return out;
}
// Mês oculto: o master marcou "não liberado", ou é um mês futuro ainda sem decisão.
// Olha os meses do histórico (ano anterior + 1) e os meses com plano salvo.
function mesesOcultos(e) {
  const mm = (e.regras || {}).metasMes || {}, d = new Date(), atual = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  const prox = [1, 2, 3].map((n) => { const x = new Date(d.getFullYear(), d.getMonth() + n, 1); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0"); });
  const meses = new Set([...Object.keys(mm), ...prox, ...Object.keys(e.historico || {}).map((k) => (+k.slice(0, 4) + 1) + k.slice(4))]);
  return [...meses].filter((k) => /^\d{4}-\d{2}$/.test(k) && (mm[k] ? mm[k].liberado === false : k > atual));
}
const READ = need("master", "equipe", "monitor");
app.get("/api/estado", READ, async (req, res, next) => {
  try {
    const e = await store.estado();
    const premiacao = premiacoes(e);
    // capacitação: o master vê todas; cada vendedora só a própria; a TV não vê
    const cap = e.capacitacao || {};
    const capacitacao = req.role === "master" ? cap : req.role === "equipe" ? { [req.vendedora]: cap[req.vendedora] || {} } : {};
    if (req.role === "master") return res.json({ ...e, capacitacao, premiacao });
    const { renovacoes: _r, ...pub } = e; // lista de clientes a renovar: só o master
    // metas de meses ainda não liberados ficam só com o master: some o histórico-base, a premiação e o plano do mês
    const ocultos = mesesOcultos(e);
    const regras = { ...(e.regras || {}), metasMes: Object.fromEntries(Object.entries((e.regras || {}).metasMes || {}).filter(([k]) => !ocultos.includes(k))), metasOcultas: ocultos };
    const historico = { ...(e.historico || {}) };
    for (const k of ocultos) { delete historico[(+k.slice(0, 4) - 1) + k.slice(4)]; delete premiacao[k]; }
    res.json({ ...pub, regras, historico, vendas: (e.vendas || []).map(publica), capacitacao, premiacao });
  } catch (e) { next(e); }
});

// Valida e monta uma venda. Na edição, a vendedora pode deixar cliente e % em branco para manter
// os dados que ela já tinha lançado (ela não recebe esses campos do servidor).
function montaVenda(b, req, antiga) {
  const produto = String(b.produto || "");
  const seguradora = SO_PORTO.includes(produto) ? "PORTO" : String(b.seguradora || "");
  const data = String(b.data || "");
  // Vendedora só lança no próprio nome; o master pode lançar por qualquer uma.
  const vendedora = req.role === "equipe" ? req.vendedora : b.vendedora;
  if (!VENDEDORAS.includes(vendedora)) return { erro: "Vendedora inválida." };
  if (!PRODUTOS.includes(produto)) return { erro: "Produto inválido." };
  if (!SEGURADORAS.includes(seguradora)) return { erro: "Seguradora inválida." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return { erro: "Data inválida." };
  const tipo = String(b.tipo || "");
  if (!["novo", "renovacao"].includes(tipo)) return { erro: "Informe se é novo seguro ou renovação." };
  let cliente = String(b.cliente || "").trim().slice(0, 80);
  if (!cliente && antiga) cliente = antiga.cliente || "";
  if (!cliente) return { erro: "Informe o nome do cliente." };
  let percentual, valor, comissao, credito = null;
  if (SO_PORTO.includes(produto)) {
    credito = Math.max(0, Math.min(1e10, +b.credito || 0));
    if (!(credito > 0)) return { erro: "Informe o valor do crédito." };
    percentual = PCT_CREDITO;
    valor = 0;
    comissao = Math.round(credito * PCT_CREDITO) / 100;
  } else {
    const txt = String(b.percentual ?? "").trim();
    percentual = txt === "" && antiga && !SO_PORTO.includes(antiga.produto) ? +antiga.percentual : Number(txt.replace(",", "."));
    if (!(percentual > 0 && percentual <= 100)) return { erro: "Informe o percentual de comissão (entre 0 e 100)." };
    valor = Math.max(0, Math.min(1e9, +b.valor || 0));
    if (!(valor > 0)) return { erro: "Informe o prêmio líquido." };
    comissao = Math.round(valor * percentual) / 100;
  }
  return { venda: { vendedora, produto, seguradora, data, valor, tipo, obs: "", cliente, percentual, comissao, credito } };
}
// A vendedora só mexe nas próprias vendas; o master mexe em todas.
async function vendaDona(req, res) {
  const v = await store.getVenda(req.params.id);
  if (!v) { res.status(404).json({ erro: "Venda não encontrada." }); return null; }
  if (req.role === "equipe" && v.vendedora !== req.vendedora) { res.status(403).json({ erro: "Você só pode alterar as suas vendas." }); return null; }
  return v;
}

app.post("/api/vendas", need("master", "equipe"), async (req, res, next) => {
  try {
    const m = montaVenda(req.body || {}, req);
    if (m.erro) return res.status(400).json({ erro: m.erro });
    const venda = await store.addVenda({ ...m.venda, ts: Date.now() });
    broadcast({ tipo: "venda", venda: publica(venda) });
    res.json(req.role === "master" ? venda : publica(venda));
  } catch (e) { next(e); }
});

app.put("/api/vendas/:id", need("master", "equipe"), async (req, res, next) => {
  try {
    const antiga = await vendaDona(req, res);
    if (!antiga) return;
    const m = montaVenda(req.body || {}, req, antiga);
    if (m.erro) return res.status(400).json({ erro: m.erro });
    if (req.role === "equipe") m.venda.vendedora = antiga.vendedora;
    const venda = { ...antiga, ...m.venda, id: antiga.id, ts: antiga.ts };
    await store.updVenda(venda);
    broadcast({ tipo: "mudou" });
    res.json(req.role === "master" ? venda : publica(venda));
  } catch (e) { next(e); }
});

app.delete("/api/vendas", need("master"), async (req, res, next) => {
  try {
    if ((req.body || {}).confirma !== "ZERAR") return res.status(400).json({ erro: "Confirmação inválida." });
    await store.zerarVendas(); broadcast({ tipo: "mudou" }); res.json({ ok: true });
  } catch (e) { next(e); }
});
app.delete("/api/vendas/:id", need("master", "equipe"), async (req, res, next) => {
  try { if (!(await vendaDona(req, res))) return; await store.delVenda(req.params.id); broadcast({ tipo: "mudou" }); res.json({ ok: true }); } catch (e) { next(e); }
});

/* ---------- integração: vendas vindas do funil do WhatsApp Equipe ---------- */
// Autentica só pela chave no cabeçalho "Authorization: Bearer ...", nunca por cookie.
// A venda é identificada pela origem (ex.: "wq-<id do cartão>"): repetir o pedido não duplica.
const ORIGEM = /^[a-z]{2,10}-[A-Za-z0-9-]{8,64}$/;
function chaveIntegracao(req, res, next) {
  if (!INTEGRACAO_KEY) return res.status(503).json({ erro: "Integração desligada na Arena." });
  if (tooMany(req.ip)) return res.status(429).json({ erro: "Muitas tentativas. Espere alguns minutos." });
  const h = String(req.headers.authorization || ""), k = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!k || !same(k, INTEGRACAO_KEY)) { tries.get(req.ip).push(Date.now()); return res.status(401).json({ erro: "Chave de integração inválida." }); }
  next();
}
function integracao(req, res, next) {
  chaveIntegracao(req, res, () => (ORIGEM.test(req.params.origem) ? next() : res.status(400).json({ erro: "Origem inválida." })));
}
// O Equipe pede aqui uma sessão curta para o painel embutido (iframe). A chave nunca vai para o navegador:
// só o token assinado, que vale 12 h, serve a esta Arena e não permite lançar vendas pela integração.
const EMBED_TTL = 12 * 3600e3;
app.post("/api/integracao/sessao", chaveIntegracao, (req, res) => {
  const { role, vendedora } = req.body || {};
  if (!["master", "equipe", "monitor"].includes(role)) return res.status(400).json({ erro: "Perfil inválido." });
  if (role === "equipe" && !VENDEDORAS.includes(vendedora)) return res.status(400).json({ erro: "Vendedora inválida." });
  res.json({ token: makeToken(role, role === "equipe" ? vendedora : undefined, EMBED_TTL), expiraEm: Date.now() + EMBED_TTL });
});
app.put("/api/integracao/vendas/:origem", integracao, async (req, res, next) => {
  try {
    const m = montaVenda(req.body || {}, { role: "integracao" });
    if (m.erro) return res.status(400).json({ erro: m.erro });
    const { venda, criada } = await store.upsertOrigem({ ...m.venda, ts: Date.now(), origem: req.params.origem });
    // Venda nova comemora na TV; atualização só redesenha.
    broadcast(criada ? { tipo: "venda", venda: publica(venda) } : { tipo: "mudou" });
    res.json({ id: venda.id, criada });
  } catch (e) { next(e); }
});
app.delete("/api/integracao/vendas/:origem", integracao, async (req, res, next) => {
  try {
    const removida = await store.delOrigem(req.params.origem);
    if (removida) broadcast({ tipo: "mudou" });
    res.json({ ok: true, removida });
  } catch (e) { next(e); }
});

app.put("/api/historico/:chave", need("master"), async (req, res, next) => {
  try {
    if (!/^\d{4}-\d{2}$/.test(req.params.chave)) return res.status(400).json({ erro: "Mês inválido." });
    const valores = {};
    for (const [sg, prods] of Object.entries((req.body || {}).valores || {})) {
      if (!SEGURADORAS.includes(sg) || typeof prods !== "object") continue;
      for (const [p, v] of Object.entries(prods)) {
        if (!PRODUTOS.includes(p) || (SO_PORTO.includes(p) && sg !== "PORTO")) continue;
        const n = Math.max(0, +v || 0);
        if (n) (valores[sg] ??= {})[p] = n;
      }
    }
    await store.setHistorico(req.params.chave, valores);
    broadcast({ tipo: "mudou" });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.put("/api/capacitacao", need("equipe"), async (req, res, next) => {
  try {
    const item = String((req.body || {}).item || "");
    if (!/^[a-z0-9_-]{1,40}$/.test(item)) return res.status(400).json({ erro: "Item inválido." });
    await store.setCap(req.vendedora, item, (req.body || {}).feito ? Date.now() : 0);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Checklist de renovações do mês (só master): a lista vem do relatório do SICS importado no navegador.
const txt = (v, n) => String(v ?? "").slice(0, n);
app.put("/api/renovacoes/:mes", need("master"), async (req, res, next) => {
  try {
    const mes = req.params.mes, itens = (req.body || {}).itens;
    if (!/^\d{4}-\d{2}$/.test(mes) || !Array.isArray(itens) || itens.length > 2000) return res.status(400).json({ erro: "Lista inválida." });
    const limpos = itens.map((i) => ({ id: txt(i.id, 60), cliente: txt(i.cliente, 100), seguradora: txt(i.seguradora, 40), produto: txt(i.produto, 20),
      ramo: txt(i.ramo, 60), venc: txt(i.venc, 10), preposto: txt(i.preposto, 40), apolice: txt(i.apolice, 40), premio: Math.max(0, +i.premio || 0) })).filter((i) => i.id && i.cliente);
    const r = (await store.estado()).renovacoes || {};
    r[mes] = { itens: limpos, feitos: (r[mes] || {}).feitos || {}, analise: (r[mes] || {}).analise || {}, importado: Date.now() };
    await store.setRenovacoes(r);
    res.json({ ok: true, n: limpos.length });
  } catch (e) { next(e); }
});
// marca várias apólices "em análise" de uma vez (planilha de cruzamento com as seguradoras)
app.put("/api/renovacoes/:mes/analise", need("master"), async (req, res, next) => {
  try {
    const r = (await store.estado()).renovacoes || {}, m = r[req.params.mes], itens = (req.body || {}).itens;
    if (!m || !Array.isArray(itens) || itens.length > 2000) return res.status(400).json({ erro: "Importe primeiro a lista do mês." });
    m.analise ??= {};
    for (const i of itens) if (i && i.id) m.analise[txt(i.id, 60)] = txt(i.motivo || "em análise", 200);
    await store.setRenovacoes(r);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.put("/api/renovacoes/:mes/item", need("master"), async (req, res, next) => {
  try {
    const r = (await store.estado()).renovacoes || {}, m = r[req.params.mes], id = txt((req.body || {}).id, 60);
    if (!m) return res.status(404).json({ erro: "Mês sem lista." });
    const b = req.body || {};
    if ("analise" in b) { m.analise ??= {}; if (b.analise) m.analise[id] = txt(b.analise, 200); else delete m.analise[id]; }
    else if (b.feito) m.feitos[id] = Date.now(); else delete m.feitos[id];
    await store.setRenovacoes(r);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.put("/api/regras", need("master"), async (req, res, next) => {
  try {
    const r = req.body || {};
    if (!Array.isArray(r.produtos) || !Array.isArray(r.niveis)) return res.status(400).json({ erro: "Regras inválidas." });
    if (JSON.stringify(r).length > 20000) return res.status(400).json({ erro: "Regras grandes demais." });
    await store.setRegras(r);
    broadcast({ tipo: "mudou" });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- tempo real (Server-Sent Events) ---------- */
const clients = new Set();
app.get("/api/ao-vivo", READ, (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write("retry: 5000\n\n");
  clients.add(res);
  req.on("close", () => clients.delete(res));
});
function broadcast(msg) {
  const line = `data: ${JSON.stringify(msg)}\n\n`;
  for (const c of clients) c.write(line);
}
setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 25e3);

/* ---------- páginas ---------- */
app.get("/healthz", (_req, res) => res.send("ok"));
// Páginas sempre revalidadas: depois de uma atualização, todos veem a versão nova sem limpar o cache.
const pagina = (res, f) => res.set("Cache-Control", "no-cache").sendFile(path.join(__dirname, "public", f));
app.get("/login", (_req, res) => pagina(res, "login.html"));
// Versão para iframe: o token vem no fragmento da URL (#t=...) e é tratado pelo próprio index.html.
// EMBED_ORIGIN (ex.: https://equipe.exemplo.com) limita quem pode embutir; vazio = sem limite.
const EMBED_ORIGIN = (process.env.EMBED_ORIGIN || "").trim();
app.get("/embed", (_req, res) => {
  if (EMBED_ORIGIN) res.set("Content-Security-Policy", `frame-ancestors 'self' ${EMBED_ORIGIN}`);
  pagina(res, "index.html");
});
app.get("/", (req, res) => (req.role ? pagina(res, "index.html") : res.redirect("/login")));
app.use(express.static(path.join(__dirname, "public"), { index: false }));

app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ erro: "Erro no servidor. Tente de novo." }); });

// Dados que o Claude preparou (ex.: produção de nov/2025 tirada do relatório do SICS): entram uma vez,
// só se ainda não existirem, para o Fabricio não precisar colar nada. Nunca sobrescreve o que já foi salvo.
async function aplicaSeed() {
  const f = path.join(__dirname, "data", "seed.json");
  if (!fs.existsSync(f)) return;
  const seed = JSON.parse(fs.readFileSync(f, "utf8")), e = await store.estado();
  for (const [k, valores] of Object.entries(seed.historico || {}))
    if (!(e.historico || {})[k]) { await store.setHistorico(k, valores); console.log("seed: histórico " + k); }
  for (const a of seed.ajustes || []) {
    const v = ((e.historico || {})[a.chave] || {}).valores;
    if (v && v[a.seguradora] && Math.abs((+v[a.seguradora][a.produto] || 0) - a.de) < 0.01) {
      await store.setHistorico(a.chave, { ...v, [a.seguradora]: { ...v[a.seguradora], [a.produto]: a.para } });
      console.log(`seed: ajuste ${a.chave} ${a.seguradora} ${a.produto} ${a.de} -> ${a.para}`);
    }
  }
  const mm = { ...((e.regras || {}).metasMes || {}) };
  const novos = Object.entries(seed.metasMes || {}).filter(([k]) => !mm[k]);
  for (const [k, v] of novos) mm[k] = v;
  // números do mês (renovações/novos) entram só se ainda não foram salvos no Master
  const valores = Object.entries(seed.metasValores || {}).filter(([k, v]) => !k.startsWith("_") && !(mm[k] && mm[k].renovacoes != null));
  for (const [k, v] of valores) mm[k] = { ...(mm[k] || { liberado: false }), ...v };
  if (novos.length || valores.length) { await store.setRegras({ ...(e.regras || {}), metasMes: mm }); console.log("seed: metas " + [...novos, ...valores].map(([k]) => k)); }
}
store.init().then(aplicaSeed).then(() => app.listen(PORT, () => console.log(`Quadrata - Metas no ar na porta ${PORT} (${store.tipo})` + (INTEGRACAO_KEY ? ", integração ligada" : ""))));
