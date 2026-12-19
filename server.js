"use strict";
/*
 * Léo Locações e Terraplanagem – Sistema de Controle de Prestação de Serviço
 * Servidor Node.js (Express + PostgreSQL)
 *
 * Variáveis de ambiente:
 *   DATABASE_URL     conexão do PostgreSQL (Supabase ou Render)
 *   SENHA_EQUIPE     senha que a equipe usa para entrar
 *   SEGREDO_SESSAO   texto aleatório longo, usado para proteger o login
 *   NUMERO_INICIAL   (opcional) primeiro nº de controle. Padrão: 249
 *   PORT             (o Render define sozinho)
 */
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const { Pool } = require("pg");

const PORT = process.env.PORT || 3000;
const SENHA = process.env.SENHA_EQUIPE || "";
const SEGREDO = process.env.SEGREDO_SESSAO || "";
const NUM_INICIAL = parseInt(process.env.NUMERO_INICIAL || "249", 10);

if (!process.env.DATABASE_URL) { console.error("Falta a variável DATABASE_URL."); process.exit(1); }
if (SENHA.length < 6) { console.error("Defina SENHA_EQUIPE com pelo menos 6 caracteres."); process.exit(1); }
if (SEGREDO.length < 16) { console.error("Defina SEGREDO_SESSAO com pelo menos 16 caracteres."); process.exit(1); }

const local = /localhost|127\.0\.0\.1|\/tmp/.test(process.env.DATABASE_URL) || process.env.PGSSL === "off";
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 5 });

async function migrar() {
  await pool.query(`
    CREATE SEQUENCE IF NOT EXISTS controle_numero START ${Number.isFinite(NUM_INICIAL) && NUM_INICIAL > 0 ? NUM_INICIAL : 249};
    CREATE TABLE IF NOT EXISTS controles (
      id          SERIAL PRIMARY KEY,
      numero      INTEGER UNIQUE NOT NULL,
      token       TEXT UNIQUE NOT NULL,
      dados       JSONB NOT NULL DEFAULT '{}',
      sig_op      TEXT,
      sig_cli     TEXT,
      sig_cli_nome TEXT,
      sig_cli_em  TIMESTAMPTZ,
      sig_cli_ip  TEXT,
      criado      TIMESTAMPTZ NOT NULL DEFAULT now(),
      atualizado  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS controles_criado ON controles (criado DESC);
  `);
}

/* ---------- utilidades ---------- */
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  });
  next();
});

const assinar = (v) => crypto.createHmac("sha256", SEGREDO).update(v).digest("base64url");
function lerCookie(req, nome) {
  const c = req.headers.cookie || "";
  for (const p of c.split(";")) { const i = p.indexOf("="); if (i > 0 && p.slice(0, i).trim() === nome) return decodeURIComponent(p.slice(i + 1).trim()); }
  return "";
}
function logado(req) {
  const v = lerCookie(req, "leo_sessao");
  const [exp, sig] = v.split(".");
  if (!exp || !sig) return false;
  const esperado = assinar(exp);
  if (sig.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperado))) return false;
  return Number(exp) > Date.now();
}
function exigeLogin(req, res, next) { if (logado(req)) return next(); res.status(401).json({ erro: "Faça login novamente." }); }

const tentativas = new Map();
function bloqueado(ip) {
  const t = tentativas.get(ip); if (!t) return false;
  if (Date.now() - t.inicio > 15 * 60e3) { tentativas.delete(ip); return false; }
  return t.n >= 8;
}

const MAX_SIG = 300000;
const sigValida = (s) => typeof s === "string" && s.length < MAX_SIG && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s);
const txt = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const numOuNull = (v) => (v === null || v === "" || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const dataValida = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v) ? v : "");

function limparDados(d) {
  d = d || {};
  const r = {
    data: dataValida(d.data), cliNome: txt(d.cliNome, 120), cliTel: txt(d.cliTel, 30), local: txt(d.local, 200),
    equip: ["caminhao", "maquina"].includes(d.equip) ? d.equip : "", placa: txt(d.placa, 12).toUpperCase(),
    kmIni: numOuNull(d.kmIni), kmFim: numOuNull(d.kmFim), codigo: txt(d.codigo, 30), hsIni: numOuNull(d.hsIni), hsFim: numOuNull(d.hsFim),
    equipDesc: txt(d.equipDesc, 80), cob: ["horas", "diaria", "mensal"].includes(d.cob) ? d.cob : "",
    inicio: dataValida(d.inicio), termino: dataValida(d.termino), qtd: numOuNull(d.qtd), unit: numOuNull(d.unit), ajuste: numOuNull(d.ajuste),
    qtdManual: !!d.qtdManual, obs: txt(d.obs, 2000), opNome: txt(d.opNome, 80)
  };
  r.total = Math.round(((r.qtd || 0) * (r.unit || 0) + (r.ajuste || 0)) * 100) / 100;
  return r;
}
function paraEquipe(row) {
  return { id: row.id, numero: row.numero, token: row.token, ...row.dados, sigOp: row.sig_op || "", sigCli: row.sig_cli || "",
    sigCliNome: row.sig_cli_nome || "", sigCliEm: row.sig_cli_em, criado: row.criado, atualizado: row.atualizado };
}
function paraCliente(row) {
  const o = paraEquipe(row); delete o.id; delete o.token; return o;
}
const ass = (fn) => (req, res, next) => fn(req, res, next).catch(next);

/* ---------- login ---------- */
app.post("/api/login", (req, res) => {
  const ip = req.ip;
  if (bloqueado(ip)) return res.status(429).json({ erro: "Muitas tentativas. Espere 15 minutos." });
  const s = String((req.body && req.body.senha) || "");
  const a = crypto.createHash("sha256").update(s).digest(), b = crypto.createHash("sha256").update(SENHA).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    const t = tentativas.get(ip) || { n: 0, inicio: Date.now() }; t.n++; tentativas.set(ip, t);
    return res.status(401).json({ erro: "Senha incorreta." });
  }
  tentativas.delete(ip);
  const exp = String(Date.now() + 30 * 864e5);
  const seguro = req.secure ? "; Secure" : "";
  res.set("Set-Cookie", `leo_sessao=${exp}.${assinar(exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${seguro}`);
  res.json({ ok: true });
});
app.post("/api/logout", (req, res) => { res.set("Set-Cookie", "leo_sessao=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"); res.json({ ok: true }); });

/* ---------- API da equipe ---------- */
app.get("/api/controles", exigeLogin, ass(async (req, res) => {
  const q = txt(req.query.q, 60);
  const params = [];
  let where = "";
  if (q) {
    params.push("%" + q.toLowerCase() + "%");
    where = "WHERE lower(dados::text) LIKE $1 OR lpad(numero::text,4,'0') LIKE $1 OR lower(coalesce(sig_cli_nome,'')) LIKE $1";
  }
  const { rows } = await pool.query(
    `SELECT id, numero, token, dados, (sig_op IS NOT NULL) AS tem_op, (sig_cli IS NOT NULL) AS tem_cli, sig_cli_nome, sig_cli_em, criado, atualizado
     FROM controles ${where} ORDER BY numero DESC LIMIT 300`, params);
  const mes = await pool.query(`SELECT count(*)::int AS n, coalesce(sum((dados->>'total')::numeric),0)::float AS total,
      count(*) FILTER (WHERE sig_cli IS NULL OR sig_op IS NULL)::int AS pend,
      (SELECT count(*)::int FROM controles) AS todos
    FROM controles WHERE left(dados->>'data',7) = to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM')`);
  const prox = await pool.query("SELECT CASE WHEN is_called THEN last_value+1 ELSE last_value END AS n FROM controle_numero");
  res.json({
    itens: rows.map((r) => ({ id: r.id, numero: r.numero, token: r.token, ...r.dados, temOp: r.tem_op, temCli: r.tem_cli, sigCliNome: r.sig_cli_nome || "", sigCliEm: r.sig_cli_em })),
    resumo: { ...mes.rows[0], proximo: Number(prox.rows[0].n) }
  });
}));

app.get("/api/controles/:id", exigeLogin, ass(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM controles WHERE id=$1", [parseInt(req.params.id, 10) || 0]);
  if (!rows[0]) return res.status(404).json({ erro: "Controle não encontrado." });
  res.json(paraEquipe(rows[0]));
}));

app.post("/api/controles", exigeLogin, ass(async (req, res) => {
  const d = limparDados(req.body);
  const sigOp = sigValida(req.body.sigOp) ? req.body.sigOp : null;
  const token = crypto.randomBytes(18).toString("base64url");
  const { rows } = await pool.query(
    "INSERT INTO controles (numero, token, dados, sig_op) VALUES (nextval('controle_numero'), $1, $2, $3) RETURNING *",
    [token, d, sigOp]);
  res.json(paraEquipe(rows[0]));
}));

app.put("/api/controles/:id", exigeLogin, ass(async (req, res) => {
  const id = parseInt(req.params.id, 10) || 0;
  const atual = await pool.query("SELECT sig_cli FROM controles WHERE id=$1", [id]);
  if (!atual.rows[0]) return res.status(404).json({ erro: "Controle não encontrado." });
  if (atual.rows[0].sig_cli && !req.body.reabrir)
    return res.status(409).json({ erro: "Este controle já foi assinado pelo cliente. Para alterar, use Reabrir (a assinatura do cliente será apagada)." });
  const d = limparDados(req.body);
  const sigOp = sigValida(req.body.sigOp) ? req.body.sigOp : null;
  const { rows } = await pool.query(
    `UPDATE controles SET dados=$2, sig_op=$3, atualizado=now()
       ${req.body.reabrir ? ", sig_cli=NULL, sig_cli_nome=NULL, sig_cli_em=NULL, sig_cli_ip=NULL" : ""}
     WHERE id=$1 RETURNING *`, [id, d, sigOp]);
  res.json(paraEquipe(rows[0]));
}));

app.delete("/api/controles/:id", exigeLogin, ass(async (req, res) => {
  await pool.query("DELETE FROM controles WHERE id=$1", [parseInt(req.params.id, 10) || 0]);
  res.json({ ok: true });
}));

app.put("/api/proximo-numero", exigeLogin, ass(async (req, res) => {
  const n = parseInt(req.body && req.body.numero, 10);
  if (!(n > 0)) return res.status(400).json({ erro: "Número inválido." });
  const max = await pool.query("SELECT coalesce(max(numero),0) AS m FROM controles");
  if (n <= Number(max.rows[0].m)) return res.status(400).json({ erro: "Já existe controle com número " + max.rows[0].m + ". Escolha um número maior." });
  await pool.query("SELECT setval('controle_numero', $1, false)", [n]);
  res.json({ ok: true, proximo: n });
}));

app.get("/api/exportar.csv", exigeLogin, ass(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM controles ORDER BY numero");
  const COB = { horas: "Horas", diaria: "Diária", mensal: "Mensal" }, EQ = { caminhao: "Caminhão", maquina: "Máquina" };
  const cols = ["Nº", "Data", "Contratante", "Telefone", "Local", "Equipamento", "Placa", "KM inicial", "KM final", "Código", "HS inicial", "HS final", "Descrição", "Cobrança", "Início", "Término", "Quantidade", "Valor unitário", "Ajuste", "Total", "Observações", "Motorista/Operador", "Assinado pelo cliente", "Assinado por", "Assinado em"];
  const esc = (v) => { v = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const n = (v) => (v == null ? "" : String(v).replace(".", ","));
  const linhas = [cols.map(esc).join(";")];
  for (const r of rows) {
    const d = r.dados;
    const br = (x) => (x ? x.slice(8, 10) + "/" + x.slice(5, 7) + "/" + x.slice(0, 4) + (x.length > 10 ? " " + x.slice(11, 16) : "") : "");
    linhas.push([String(r.numero).padStart(4, "0"), br(d.data), d.cliNome, d.cliTel, d.local, EQ[d.equip] || "", d.placa, n(d.kmIni), n(d.kmFim), d.codigo, n(d.hsIni), n(d.hsFim), d.equipDesc,
      COB[d.cob] || "", br(d.inicio), br(d.termino), n(d.qtd), n(d.unit), n(d.ajuste), n(d.total), d.obs, d.opNome,
      r.sig_cli ? "Sim" : "Não", r.sig_cli_nome || "", r.sig_cli_em ? new Date(r.sig_cli_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : ""].map(esc).join(";"));
  }
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="controles-leo-locacoes.csv"' });
  res.send("\ufeff" + linhas.join("\r\n"));
}));

/* ---------- link do cliente (público) ---------- */
const tokenOk = (t) => typeof t === "string" && /^[A-Za-z0-9_-]{20,40}$/.test(t);
app.get("/api/publico/:token", ass(async (req, res) => {
  if (!tokenOk(req.params.token)) return res.status(404).json({ erro: "Link inválido." });
  const { rows } = await pool.query("SELECT * FROM controles WHERE token=$1", [req.params.token]);
  if (!rows[0]) return res.status(404).json({ erro: "Este controle não existe ou foi removido." });
  res.json(paraCliente(rows[0]));
}));
app.post("/api/publico/:token/assinar", ass(async (req, res) => {
  if (!tokenOk(req.params.token)) return res.status(404).json({ erro: "Link inválido." });
  const nome = txt(req.body && req.body.nome, 80);
  const sig = req.body && req.body.assinatura;
  if (!nome) return res.status(400).json({ erro: "Escreva seu nome." });
  if (!sigValida(sig)) return res.status(400).json({ erro: "Faça sua assinatura no quadro." });
  const { rows } = await pool.query(
    `UPDATE controles SET sig_cli=$2, sig_cli_nome=$3, sig_cli_em=now(), sig_cli_ip=$4, atualizado=now()
     WHERE token=$1 AND sig_cli IS NULL RETURNING *`, [req.params.token, sig, nome, req.ip]);
  if (!rows[0]) return res.status(409).json({ erro: "Este controle já foi assinado." });
  res.json(paraCliente(rows[0]));
}));

/* ---------- páginas ---------- */
const pub = path.join(__dirname, "public");
app.get("/", (req, res) => res.sendFile(path.join(pub, logado(req) ? "app.html" : "login.html")));
app.get("/c/:token", (req, res) => res.sendFile(path.join(pub, "cliente.html")));
app.get("/saude", ass(async (req, res) => { await pool.query("SELECT 1"); res.send("ok"); }));
app.use(express.static(pub, { index: false, maxAge: "1h" }));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ erro: "Erro no servidor. Tente de novo em instantes." });
});

migrar()
  .then(() => app.listen(PORT, () => console.log("Sistema de controles no ar na porta " + PORT)))
  .catch((e) => { console.error("Não consegui conectar ao banco de dados:", e.message); process.exit(1); });
