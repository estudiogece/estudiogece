// Worker do Estúdio Gecê — serve o site estático (binding ASSETS), API de
// briefing (Resend), autenticação (D1 + cookie de sessão assinado) e a API
// de dados do painel/portal.
//
// Bindings: ASSETS (assets), DB (D1 "estudiogece-db").
// Secrets: RESEND_API_KEY, SESSION_SECRET, ADMIN_PASSWORD.

const DESTINO = "falecom@estudiogece.com.br";
const REMETENTE = "Briefing Estúdio Gecê <briefing@estudiogece.com.br>";

const SECOES = [
  ["1. Identificação do solicitante", [
    ["nome", "Nome completo"],
    ["decisor", "É quem contrata/decide?"],
    ["email", "E-mail"],
    ["telefone", "Telefone / WhatsApp"],
    ["pf_pj", "Pessoa física / jurídica"],
    ["cidade", "Cidade"],
    ["uf", "UF"],
    ["origem", "Como conheceu o Estúdio"],
  ]],
  ["2. Natureza do projeto", [
    ["tipo_imovel", "Tipo de imóvel"],
    ["perfil", "O projeto é"],
    ["servicos", "Serviços que busca"],
    ["obra_tipo", "Construção nova / intervenção"],
  ]],
  ["3. Dados do imóvel", [
    ["endereco", "Endereço / localização"],
    ["situacao_imovel", "Situação do imóvel"],
    ["area_terreno", "Área do terreno (m²)"],
    ["area_construida", "Área construída (m²)"],
    ["estagio", "Estágio atual"],
    ["regularizado", "Regularizado?"],
    ["possui_planta", "Possui projeto/planta?"],
    ["condominio", "Condomínio com normas?"],
    ["pavimentos", "Pavimentos (atuais/desejados)"],
  ]],
];

const SECAO_RES = ["4. Programa de necessidades — Residencial", [
  ["res_moradores", "Quem vai morar (adultos/crianças/idosos)"],
  ["res_pets", "Pets"],
  ["res_quartos", "Quartos (e suítes)"],
  ["res_ambientes", "Ambientes desejados"],
  ["res_acessibilidade", "Acessibilidade / mobilidade"],
  ["res_incomodo", "O que mais incomoda hoje"],
  ["res_inegociavel", "Inegociável no projeto"],
  ["res_estilo", "Estilo / referências"],
]];

const SECAO_COM = ["4. Programa de necessidades — Comercial", [
  ["com_ramo", "Ramo do negócio"],
  ["com_funcionarios", "Funcionários / postos"],
  ["com_publico", "Atende público presencialmente?"],
  ["com_ambientes", "Ambientes necessários"],
  ["com_marca", "Comunicar a marca / branding"],
  ["com_ponto", "Ponto definido?"],
  ["com_inegociavel", "Inegociável no projeto"],
  ["com_referencias", "Referências"],
]];

const SECOES_FIM = [
  ["5. Prazo, investimento e expectativas", [
    ["inicio_projeto", "Início do projeto"],
    ["inicio_obra", "Início da obra"],
    ["verba", "Verba prevista para o projeto"],
    ["investimento", "Faixa de investimento (obra)"],
    ["execucao", "Executar de uma vez / etapas"],
    ["ja_arquiteto", "Já trabalhou com arquiteto"],
    ["urgencia", "Nível de urgência"],
  ]],
  ["6. Finalização", [
    ["algo_mais", "Algo mais importante"],
    ["disponibilidade", "Disponibilidade para reunião"],
  ]],
];

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])
  );
}
function fmt(v) {
  if (Array.isArray(v)) return v.filter(Boolean).join(", ");
  return v == null ? "" : String(v).trim();
}
function json(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders },
  });
}

function montarSecoes(data) {
  const lista = SECOES.slice();
  if (data.perfil === "Comercial") lista.push(SECAO_COM);
  else lista.push(SECAO_RES);
  return lista.concat(SECOES_FIM);
}

// Cria um lead no painel a partir do questionário do site. Não lança: se o
// banco falhar, o briefing por e-mail continua sendo enviado normalmente.
// Reenvios do mesmo e-mail em até 12h atualizam o lead existente (sem duplicar).
async function criarLeadDoQuestionario(env, data) {
  if (!env.DB) return;
  const nome = fmt(data.nome), email = fmt(data.email), telefone = fmt(data.telefone);
  if (!nome) return;
  const interesse = [fmt(data.perfil), fmt(data.tipo_imovel)].filter(Boolean).join(" · ") || null;
  const linhasNotas = [
    ["Cidade", fmt(data.cidade)],
    ["UF", fmt(data.uf)],
    ["Como conheceu", fmt(data.origem)],
    ["Serviços", fmt(data.servicos)],
    ["Verba (projeto)", fmt(data.verba)],
    ["Investimento (obra)", fmt(data.investimento)],
    ["Urgência", fmt(data.urgencia)],
    ["Início do projeto", fmt(data.inicio_projeto)],
    ["Disponibilidade", fmt(data.disponibilidade)],
    ["Algo mais", fmt(data.algo_mais)],
  ].filter(([, v]) => v !== "").map(([k, v]) => `${k}: ${v}`);
  const notas = ["Via questionário do site.", ...linhasNotas].join("\n");
  const agora = Date.now();
  const recente = email
    ? await env.DB.prepare(
        "SELECT id FROM leads WHERE email=? AND created_at > ? ORDER BY created_at DESC LIMIT 1"
      ).bind(email, agora - 12 * 60 * 60 * 1000).first()
    : null;
  if (recente) {
    await env.DB.prepare(
      "UPDATE leads SET nome=?, telefone=?, interesse=?, notas=?, created_at=? WHERE id=?"
    ).bind(nome, telefone || null, interesse, notas, agora, recente.id).run();
    return;
  }
  await env.DB.prepare(
    `INSERT INTO leads (id, nome, telefone, email, origem, interesse, status, notas, convertido, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).bind(crypto.randomUUID(), nome, telefone || null, email || null,
    "Questionário do site", interesse, "novo", notas, agora).run();
}

async function handleOrcamento(request, env) {
  try {
    const rl = await rateLimit(env, "orcamento:" + clientIp(request), 6, 10 * 60 * 1000);
    if (!rl.ok) return tooMany(rl.retryAfter);
    if (!env.RESEND_API_KEY) {
      return json({ ok: false, error: "Configuração de envio ausente." }, 500);
    }
    const ct = request.headers.get("content-type") || "";
    let data = {};
    if (ct.includes("application/json")) data = await request.json();
    else {
      const fd = await request.formData();
      for (const k of fd.keys()) {
        const all = fd.getAll(k);
        data[k] = all.length > 1 ? all : all[0];
      }
    }
    if (data.website) return json({ ok: true });
    if (!fmt(data.nome) || !fmt(data.telefone) || !fmt(data.email)) {
      return json({ ok: false, error: "Nome, e-mail e telefone são obrigatórios." }, 400);
    }
    // Registra o lead no painel antes do e-mail: se o envio falhar, o contato não se perde.
    try { await criarLeadDoQuestionario(env, data); } catch (e) { console.error("lead:", e); }
    const secoes = montarSecoes(data);
    let html = `<div style="font-family:system-ui,Arial,sans-serif;max-width:660px">
      <h2 style="color:#561624;margin:0 0 4px">Novo briefing — Estúdio Gecê</h2>
      <p style="color:#666;margin:0 0 18px">Projeto ${esc(fmt(data.perfil) || "—")}</p>`;
    const txt = ["NOVO BRIEFING — ESTÚDIO GECÊ", ""];
    for (const [titulo, campos] of secoes) {
      const linhas = campos.map(([k, label]) => [label, fmt(data[k])]).filter(([, v]) => v !== "");
      if (!linhas.length) continue;
      html += `<h3 style="color:#561624;border-bottom:1px solid #eee;padding-bottom:4px;margin:18px 0 8px;font-size:15px">${esc(titulo)}</h3>
        <table style="border-collapse:collapse;font-size:14px;width:100%">`;
      html += linhas.map(([label, v]) =>
        `<tr><td style="padding:5px 12px 5px 0;color:#561624;font-weight:600;white-space:nowrap;vertical-align:top">${esc(label)}</td><td style="padding:5px 0">${esc(v)}</td></tr>`
      ).join("");
      html += `</table>`;
      txt.push(titulo);
      linhas.forEach(([label, v]) => txt.push(`  ${label}: ${v}`));
      txt.push("");
    }
    html += `</div>`;
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: REMETENTE, to: [DESTINO],
        reply_to: fmt(data.email) ? [fmt(data.email)] : undefined,
        subject: `Briefing — ${fmt(data.nome).slice(0, 70)} (${fmt(data.perfil) || "projeto"})`,
        html, text: txt.join("\n"),
      }),
    });
    if (!resp.ok) {
      console.error("resend:", await resp.text());
      return json({ ok: false, error: "Falha ao enviar o e-mail." }, 502);
    }
    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: "Erro inesperado." }, 500);
  }
}

// ============================================================
// Autenticação e sessão
// - Admin: conta única (ADMIN_EMAIL) validada pelo secret ADMIN_PASSWORD.
// - Clientes: contas em D1 (users, role='client'), senha com PBKDF2-SHA256.
// - Sessão: cookie assinado (HMAC-SHA256) com { sub, role, exp }.
// ============================================================
const ADMIN_EMAIL = "gcamara@estudiogece.com.br";
const SESSION_COOKIE = "gece_session";
const SESSION_TTL = 60 * 60 * 24 * 7; // 7 dias

const _enc = new TextEncoder();
const _dec = new TextDecoder();
const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => { const a = new Uint8Array(hex.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(hex.substr(i * 2, 2), 16); return a; };

function bytesToB64url(bytes) {
  let bin = ""; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlToBytes(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(str); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
const strToB64url = (s) => bytesToB64url(_enc.encode(s));
const b64urlToStr = (s) => _dec.decode(b64urlToBytes(s));

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function pbkdf2(password, saltBytes, iterations = 100000) {
  const key = await crypto.subtle.importKey("raw", _enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: toHex(salt), hash: toHex(await pbkdf2(password, salt)) };
}
async function verifyPassword(password, saltHex, hashHex) {
  return safeEqual(toHex(await pbkdf2(password, fromHex(saltHex))), hashHex);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", _enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signSession(claims, secret) {
  const payload = { ...claims, exp: Math.floor(Date.now() / 1000) + SESSION_TTL };
  const data = strToB64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), _enc.encode(data));
  return data + "." + bytesToB64url(new Uint8Array(sig));
}
async function verifySession(token, secret) {
  if (!token || !secret || token.indexOf(".") < 0) return null;
  const [data, sig] = token.split(".");
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64urlToBytes(sig), _enc.encode(data));
    if (!ok) return null;
    const payload = JSON.parse(b64urlToStr(data));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const m = raw.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}
function sessionCookie(token, maxAge) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
async function sessionFrom(request, env) {
  return verifySession(getCookie(request, SESSION_COOKIE), env.SESSION_SECRET);
}

async function readBody(request) {
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/json")) return request.json();
  const fd = await request.formData(); const o = {};
  for (const k of fd.keys()) o[k] = fd.get(k);
  return o;
}
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

// Formulários públicos só aceitam POST vindo do próprio site (barra envio automático de outras origens).
function sameOrigin(request) {
  const o = request.headers.get("Origin");
  if (!o) return true; // navegadores sempre mandam Origin em POST de fetch; clientes sem Origin caem no rate limit
  try { return new URL(o).host === new URL(request.url).host; } catch { return false; }
}

async function handleRegister(request, env) {
  if (!env.SESSION_SECRET) return json({ ok: false, error: "Servidor não configurado." }, 500);
  const rl = await rateLimit(env, "register:" + clientIp(request), 5, 60 * 60 * 1000);
  if (!rl.ok) return tooMany(rl.retryAfter);
  if (!sameOrigin(request)) return json({ ok: false, error: "Origem não permitida." }, 403);
  const b = await readBody(request);
  // Armadilha anti-robô: campo invisível no formulário. Gente não preenche; robô preenche.
  // Responde "ok" sem criar nada, para o robô não perceber e tentar de outro jeito.
  if (String(b.website || "").trim()) return json({ ok: true, user: null });
  const name = String(b.name || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const senha = String(b.senha || "");
  if (!name || !emailOk(email) || senha.length < 6) {
    return json({ ok: false, error: "Preencha nome, e-mail válido e senha (mín. 6 caracteres)." }, 400);
  }
  if (email === ADMIN_EMAIL.toLowerCase()) return json({ ok: false, error: "E-mail indisponível." }, 409);
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return json({ ok: false, error: "Já existe uma conta com este e-mail." }, 409);
  const { salt, hash } = await hashPassword(senha);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id,name,email,password_hash,password_salt,role,created_at) VALUES (?,?,?,?,?,?,?)"
  ).bind(id, name, email, hash, salt, "client", Date.now()).run();
  const token = await signSession({ sub: id, role: "client" }, env.SESSION_SECRET);
  return json({ ok: true, user: { name, email, role: "client" } }, 200, { "Set-Cookie": sessionCookie(token, SESSION_TTL) });
}

// ---------- Esqueci a senha (só contas de cliente) ----------
// Fluxo: POST /api/esqueci {email} -> e-mail com link /login/?reset=<token> (vale 1h, uso único)
//        POST /api/redefinir {token, nova} -> troca a senha.
// No banco fica só o SHA-256 do token; a resposta de /api/esqueci é sempre a mesma,
// exista a conta ou não (não revela quem é cliente). O admin NÃO usa este fluxo
// (a senha dele é o secret ADMIN_PASSWORD).
const RESET_TTL = 60 * 60 * 1000;
async function sha256Hex(str) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", _enc.encode(str))));
}
async function handleEsqueci(request, env) {
  if (!sameOrigin(request)) return json({ ok: false, error: "Origem não permitida." }, 403);
  const rl = await rateLimit(env, "esqueci:" + clientIp(request), 5, 60 * 60 * 1000);
  if (!rl.ok) return tooMany(rl.retryAfter);
  const b = await readBody(request);
  const email = String(b.email || "").trim().toLowerCase();
  const generic = () => json({ ok: true, message: "Se existir uma conta com este e-mail, enviamos um link para redefinir a senha. Ele vale por 1 hora." });
  if (!emailOk(email) || email === ADMIN_EMAIL.toLowerCase()) return generic();
  // No máximo 3 e-mails por hora para o mesmo endereço (evita usar o site para encher a caixa de alguém).
  const rlE = await rateLimit(env, "esqueci-email:" + (await sha256Hex(email)).slice(0, 32), 3, 60 * 60 * 1000);
  if (!rlE.ok) return generic();
  const row = await env.DB.prepare("SELECT id, name, email, ativo FROM users WHERE email=? AND role='client'").bind(email).first();
  if (!row || row.ativo === 0) return generic();
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const agora = Date.now();
  await env.DB.prepare("DELETE FROM password_resets WHERE user_id=? OR expires_at < ?").bind(row.id, agora).run();
  await env.DB.prepare("INSERT INTO password_resets (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)")
    .bind(await sha256Hex(token), row.id, agora + RESET_TTL, agora).run();
  const link = `${SITE}/login/?reset=${token}`;
  await sendMail(env, row.email, "Redefinir sua senha — Estúdio Gecê",
    `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#211013">
      <h2 style="color:#561624;margin:0 0 12px">Olá, ${esc(firstName(row.name))}!</h2>
      <p>Recebemos um pedido para redefinir a senha da sua conta no portal do Estúdio Gecê.</p>
      <p style="margin:22px 0"><a href="${link}" style="background:#561624;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block">Criar nova senha</a></p>
      <p style="font-size:13px;color:#8a7a7d">O link vale por 1 hora e só pode ser usado uma vez. Se não foi você quem pediu, ignore este e-mail — sua senha continua a mesma.</p>
      <p style="color:#8a7a7d;font-size:12px;margin-top:24px">Estúdio Gecê · Arquitetura</p></div>`);
  return generic();
}
async function handleRedefinir(request, env) {
  if (!sameOrigin(request)) return json({ ok: false, error: "Origem não permitida." }, 403);
  const rl = await rateLimit(env, "redefinir:" + clientIp(request), 10, 60 * 60 * 1000);
  if (!rl.ok) return tooMany(rl.retryAfter);
  const b = await readBody(request);
  const token = String(b.token || "");
  const nova = String(b.nova || "");
  const invalido = () => json({ ok: false, error: "Este link é inválido ou expirou. Peça um novo em “Esqueci minha senha”." }, 400);
  if (!/^[0-9a-f]{64}$/.test(token)) return invalido();
  if (nova.length < 6) return json({ ok: false, error: "A nova senha deve ter ao menos 6 caracteres." }, 400);
  const r = await env.DB.prepare("SELECT user_id FROM password_resets WHERE token_hash=? AND expires_at > ?")
    .bind(await sha256Hex(token), Date.now()).first();
  if (!r) return invalido();
  const { salt, hash } = await hashPassword(nova);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash=?, password_salt=? WHERE id=? AND role='client'").bind(hash, salt, r.user_id),
    env.DB.prepare("DELETE FROM password_resets WHERE user_id=?").bind(r.user_id), // uso único
  ]);
  return json({ ok: true });
}

async function handleLogin(request, env) {
  if (!env.SESSION_SECRET) return json({ ok: false, error: "Servidor não configurado." }, 500);
  const rl = await rateLimit(env, "login:" + clientIp(request), 10, 10 * 60 * 1000);
  if (!rl.ok) return tooMany(rl.retryAfter);
  const b = await readBody(request);
  const email = String(b.email || "").trim().toLowerCase();
  const senha = String(b.senha || "");
  let claims = null, user = null;

  if (email === ADMIN_EMAIL.toLowerCase()) {
    if (env.ADMIN_PASSWORD && safeEqual(senha, env.ADMIN_PASSWORD)) {
      claims = { sub: "admin", role: "admin" };
      user = { name: "Gabriel Câmara", email: ADMIN_EMAIL, role: "admin" };
    }
  } else {
    const row = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
    if (row && (await verifyPassword(senha, row.password_salt, row.password_hash))) {
      if (row.ativo === 0) {
        return json({ ok: false, error: "Conta desativada. Fale com o Estúdio Gecê." }, 403);
      }
      claims = { sub: row.id, role: row.role };
      user = { name: row.name, email: row.email, role: row.role };
    }
  }
  if (!claims) {
    await new Promise((r) => setTimeout(r, 500));
    return json({ ok: false, error: "E-mail ou senha inválidos." }, 401);
  }
  const token = await signSession(claims, env.SESSION_SECRET);
  return json({ ok: true, user }, 200, { "Set-Cookie": sessionCookie(token, SESSION_TTL) });
}

function handleLogout() {
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
}

async function handleMe(request, env) {
  const s = await sessionFrom(request, env);
  if (!s) return json({ ok: false }, 401);
  if (s.role === "admin") return json({ ok: true, user: { name: "Gabriel Câmara", email: ADMIN_EMAIL, role: "admin" } });
  const row = await env.DB.prepare("SELECT name,email,role FROM users WHERE id=?").bind(s.sub).first();
  if (!row) return json({ ok: false }, 401);
  return json({ ok: true, user: row });
}

// ============================================================
// API de dados (D1). Campos expostos em camelCase -> colunas no banco.
// ============================================================
const TABLES = {
  projetos: { nome: "nome", cliente: "cliente", clientId: "client_id", tipologia: "tipologia", status: "status", fase: "fase", etapas: "etapas", etapasPrazos: "etapas_prazos", etapasHoras: "etapas_horas", valor: "valor", prazo: "prazo", local: "local", notas: "notas", quitado: "quitado", visitasTotal: "visitas_total" },
  financeiro: { descricao: "descricao", tipo: "tipo", valor: "valor", vencimento: "vencimento", status: "status", projetoId: "projeto_id", caixaId: "caixa_id" },
  caixa: { data: "data", tipo: "tipo", valor: "valor", descricao: "descricao", categoria: "categoria", fonte: "fonte", projetoId: "projeto_id" },
  eventos: { titulo: "titulo", data: "data", hora: "hora", horaFim: "hora_fim", tipo: "tipo", projetoId: "projeto_id", notas: "notas", meet: "meet", gcalId: "gcal_id" },
  leads: { nome: "nome", contato: "contato", telefone: "telefone", email: "email", instagram: "instagram", origem: "origem", interesse: "interesse", status: "status", valor: "valor", notas: "notas", convertido: "convertido", projetoId: "projeto_id" },
  arquivos: { nome: "nome", url: "url", projetoId: "projeto_id" },
  visitas: { projetoId: "projeto_id", data: "data", nota: "nota" },
  posts: { data: "data", canal: "canal", formato: "formato", titulo: "titulo", legenda: "legenda", status: "status", alcance: "alcance", curtidas: "curtidas", notas: "notas", ordem: "ordem" },
  campanhas: { nome: "nome", canal: "canal", objetivo: "objetivo", inicio: "inicio", fim: "fim", investimento: "investimento", leads: "leads", alcance: "alcance", status: "status", notas: "notas" },
  lembretes: { texto: "texto", notas: "notas", feito: "feito", feitoAt: "feito_at", projetoId: "projeto_id" },
  metas: { titulo: "titulo", unidade: "unidade", alvo: "alvo", atual: "atual", prazo: "prazo", notas: "notas" },
  apontamentos: { projetoId: "projeto_id", etapa: "etapa", inicio: "inicio", fim: "fim", duracao: "duracao", nota: "nota", acumulado: "acumulado", pausado: "pausado" },
};
const selectList = (table) => ["id", "created_at", ...Object.entries(TABLES[table]).map(([a, d]) => `${d} AS ${a}`)].join(", ");

async function projetosWithClient(env, whereClientId) {
  let sql = `SELECT p.id, p.created_at, p.nome, p.cliente, p.client_id AS clientId, p.tipologia, p.status,
    p.fase, p.etapas, p.etapas_prazos AS etapasPrazos, p.etapas_horas AS etapasHoras, p.valor, p.prazo, p.local, p.notas, p.quitado, p.visitas_total AS visitasTotal
    FROM projetos p`;
  const binds = [];
  // Filtro do portal: projeto aparece se o cliente estiver vinculado (tabela de junção).
  if (whereClientId) { sql += " WHERE p.id IN (SELECT projeto_id FROM projeto_clientes WHERE client_id = ?)"; binds.push(whereClientId); }
  sql += " ORDER BY p.created_at DESC";
  const projetos = (await env.DB.prepare(sql).bind(...binds).all()).results || [];
  return attachClientes(env, projetos);
}

// Anexa a lista de contas de cliente vinculadas a cada projeto (many-to-many).
// Também popula clientId/clientNome/clientEmail apontando para o 1º vínculo (cliente primário),
// mantendo compatibilidade com quem espera um único cliente.
async function attachClientes(env, projetos) {
  if (!projetos.length) return projetos;
  const ids = projetos.map((p) => p.id);
  const ph = ids.map(() => "?").join(",");
  const rows = (await env.DB.prepare(
    `SELECT pc.projeto_id AS projetoId, pc.ve_financeiro AS veFinanceiro, u.id AS id, u.name AS name, u.email AS email
     FROM projeto_clientes pc JOIN users u ON u.id = pc.client_id
     WHERE pc.projeto_id IN (${ph}) ORDER BY pc.created_at ASC`
  ).bind(...ids).all()).results || [];
  const byProj = {};
  rows.forEach((r) => { (byProj[r.projetoId] = byProj[r.projetoId] || []).push({ id: r.id, name: r.name, email: r.email, veFinanceiro: r.veFinanceiro ? 1 : 0 }); });
  projetos.forEach((p) => {
    const cs = byProj[p.id] || [];
    p.clientes = cs;
    p.clientIds = cs.map((c) => c.id);
    const first = cs[0] || null;
    p.clientId = first ? first.id : null;
    p.clientNome = first ? first.name : null;
    p.clientEmail = first ? first.email : null;
  });
  return projetos;
}

function normalizeClientIds(v) {
  if (Array.isArray(v)) return [...new Set(v.filter(Boolean).map(String))];
  if (typeof v === "string" && v) return [v];
  return [];
}
// Substitui o conjunto de clientes vinculados de um projeto. financeiroIds = subconjunto
// (por id) que enxerga o financeiro; os demais veem o projeto mas não os valores.
async function syncProjetoClientes(env, projetoId, clientIds, financeiroIds) {
  const ids = normalizeClientIds(clientIds);
  const fin = new Set(normalizeClientIds(financeiroIds));
  await env.DB.prepare("DELETE FROM projeto_clientes WHERE projeto_id = ?").bind(projetoId).run();
  const now = Date.now();
  for (const cid of ids) {
    await env.DB.prepare("INSERT OR IGNORE INTO projeto_clientes (projeto_id, client_id, ve_financeiro, created_at) VALUES (?,?,?,?)")
      .bind(projetoId, cid, fin.has(cid) ? 1 : 0, now).run();
  }
}

async function attachArquivos(env, projetos) {
  if (!projetos.length) return projetos;
  const ids = projetos.map((p) => p.id);
  const ph = ids.map(() => "?").join(",");
  const files = (await env.DB.prepare(
    `SELECT id, projeto_id AS projetoId, nome, url, visto_em AS vistoEm, visto_count AS vistoCount, created_at FROM arquivos WHERE projeto_id IN (${ph}) ORDER BY created_at DESC`
  ).bind(...ids).all()).results || [];
  const byProj = {};
  files.forEach((f) => { (byProj[f.projetoId] = byProj[f.projetoId] || []).push(f); });
  projetos.forEach((p) => { p.arquivos = byProj[p.id] || []; });
  return projetos;
}

async function attachVisitas(env, projetos) {
  if (!projetos.length) return projetos;
  const ids = projetos.map((p) => p.id);
  const ph = ids.map(() => "?").join(",");
  const rows = (await env.DB.prepare(
    `SELECT id, projeto_id AS projetoId, data, nota, created_at FROM visitas WHERE projeto_id IN (${ph}) ORDER BY data ASC, created_at ASC`
  ).bind(...ids).all()).results || [];
  const byProj = {};
  rows.forEach((v) => { (byProj[v.projetoId] = byProj[v.projetoId] || []).push(v); });
  projetos.forEach((p) => { p.visitas = byProj[p.id] || []; });
  return projetos;
}

async function handleAdminData(env) {
  const [projetos, financeiro, caixa, eventos, leads, clientes, posts, campanhas, lembretes, metas, apontamentos, visitas] = await Promise.all([
    projetosWithClient(env, null).then((ps) => attachArquivos(env, ps)).then((ps) => attachVisitas(env, ps)),
    env.DB.prepare(`SELECT ${selectList("financeiro")} FROM financeiro ORDER BY vencimento DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("caixa")} FROM caixa ORDER BY data DESC, created_at DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("eventos")} FROM eventos ORDER BY data ASC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("leads")} FROM leads ORDER BY created_at DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT id, name, email, telefone, ativo, created_at,
      (SELECT COUNT(*) FROM projeto_clientes pc WHERE pc.client_id = users.id) AS numProjetos
      FROM users WHERE role='client' ORDER BY created_at DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("posts")} FROM posts ORDER BY data DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("campanhas")} FROM campanhas ORDER BY created_at DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("lembretes")} FROM lembretes ORDER BY created_at DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("metas")} FROM metas ORDER BY created_at ASC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("apontamentos")} FROM apontamentos ORDER BY inicio DESC`).all().then((r) => r.results || []),
    env.DB.prepare(`SELECT ${selectList("visitas")} FROM visitas ORDER BY data ASC`).all().then((r) => r.results || []),
  ]);
  return json({ projetos, financeiro, caixa, eventos, leads, clientes, posts, campanhas, lembretes, metas, apontamentos, visitas });
}

function pickFields(table, body) {
  const map = TABLES[table]; const cols = [], vals = [];
  for (const [apiField, dbCol] of Object.entries(map)) {
    if (apiField in body) { let v = body[apiField]; if (v === "" || v === undefined) v = null; cols.push(dbCol); vals.push(v); }
  }
  return { cols, vals };
}
async function handleAdminCreate(env, table, body) {
  // Múltiplos clientes por projeto: clientIds não é coluna — vai para a tabela de junção.
  let clientIds = null, financeiroIds = null;
  if (table === "projetos" && "clientIds" in body) {
    clientIds = normalizeClientIds(body.clientIds);
    financeiroIds = normalizeClientIds(body.financeiroIds);
    delete body.clientIds; delete body.financeiroIds;
    body.clientId = clientIds[0] || null; // coluna = cliente primário (1º vínculo)
  }
  const { cols, vals } = pickFields(table, body);
  const id = crypto.randomUUID(), createdAt = Date.now();
  const allCols = ["id", ...cols, "created_at"], allVals = [id, ...vals, createdAt];
  await env.DB.prepare(`INSERT INTO ${table} (${allCols.join(",")}) VALUES (${allCols.map(() => "?").join(",")})`).bind(...allVals).run();
  if (clientIds) { await syncProjetoClientes(env, id, clientIds, financeiroIds); }
  const record = table === "projetos"
    ? (await projetosWithClient(env, null)).find((p) => p.id === id)
    : await env.DB.prepare(`SELECT ${selectList(table)} FROM ${table} WHERE id=?`).bind(id).first();
  if (table === "projetos" && clientIds && clientIds.length) { try { await notifyProjectClients(env, id, clientIds); } catch {} }
  if (table === "arquivos" && body.projetoId) { try { await notifyNewFile(env, body.projetoId, body.nome); } catch {} }
  return json({ ok: true, record });
}
async function handleAdminUpdate(env, table, id, body) {
  let clientIds = null, financeiroIds = null, oldSet = new Set();
  if (table === "projetos" && "clientIds" in body) {
    clientIds = normalizeClientIds(body.clientIds);
    financeiroIds = normalizeClientIds(body.financeiroIds);
    delete body.clientIds; delete body.financeiroIds;
    body.clientId = clientIds[0] || null;
    const old = (await env.DB.prepare("SELECT client_id FROM projeto_clientes WHERE projeto_id=?").bind(id).all()).results || [];
    oldSet = new Set(old.map((r) => r.client_id));
  }
  const { cols, vals } = pickFields(table, body);
  if (cols.length) {
    await env.DB.prepare(`UPDATE ${table} SET ${cols.map((c) => c + "=?").join(",")} WHERE id=?`).bind(...vals, id).run();
  }
  if (clientIds) { await syncProjetoClientes(env, id, clientIds, financeiroIds); }
  const record = table === "projetos"
    ? (await projetosWithClient(env, null)).find((p) => p.id === id)
    : await env.DB.prepare(`SELECT ${selectList(table)} FROM ${table} WHERE id=?`).bind(id).first();
  // Notifica apenas as contas recém-vinculadas.
  if (table === "projetos" && clientIds) {
    const added = clientIds.filter((c) => !oldSet.has(c));
    if (added.length) { try { await notifyProjectClients(env, id, added); } catch {} }
  }
  return json({ ok: true, record });
}
async function handleAdminDelete(env, table, id) {
  await env.DB.prepare(`DELETE FROM ${table} WHERE id=?`).bind(id).run();
  return json({ ok: true });
}

async function handlePortalData(env, session) {
  if (session.role === "admin") return json({ user: { name: "Gabriel Câmara", role: "admin" }, projetos: [], eventos: [], financeiro: [] });
  const uid = session.sub;
  const user = await env.DB.prepare("SELECT name,email FROM users WHERE id=?").bind(uid).first();
  const projetos = await attachVisitas(env, await attachArquivos(env, await projetosWithClient(env, uid)));
  // Financeiro só aparece para contas com ve_financeiro=1 neste projeto. As demais
  // (ex.: construtora/engenheiro compartilhados) veem projeto/arquivos, mas não valores.
  const payIds = projetos.filter((p) => (p.clientes || []).some((c) => c.id === uid && c.veFinanceiro)).map((p) => p.id);
  // Contas de cliente vinculadas não vão para o payload do portal (só interessa ao admin).
  // Campos de controle interno também ficam de fora.
  projetos.forEach((p) => { delete p.prazo; delete p.etapasPrazos; delete p.etapasHoras; delete p.clientes; delete p.clientIds; });
  const ids = projetos.map((p) => p.id);
  let eventos = [], financeiro = [];
  if (ids.length) {
    const ph = ids.map(() => "?").join(",");
    eventos = (await env.DB.prepare(`SELECT ${selectList("eventos")} FROM eventos WHERE projeto_id IN (${ph}) ORDER BY data ASC`).bind(...ids).all()).results || [];
  }
  if (payIds.length) {
    const ph = payIds.map(() => "?").join(",");
    // Portal do cliente mostra apenas receitas (pagamentos), não despesas do estúdio.
    financeiro = (await env.DB.prepare(`SELECT ${selectList("financeiro")} FROM financeiro WHERE projeto_id IN (${ph}) AND tipo='receita' ORDER BY vencimento ASC`).bind(...payIds).all()).results || [];
  }
  return json({ user, projetos, eventos, financeiro });
}

// Registra que o cliente abriu um arquivo/pasta (só se o arquivo for de um projeto dele).
async function handleArquivoVisto(env, session, arquivoId) {
  if (!arquivoId || session.role === "admin") return json({ ok: true });
  const row = await env.DB.prepare(
    "SELECT a.id FROM arquivos a JOIN projeto_clientes pc ON pc.projeto_id = a.projeto_id WHERE a.id = ? AND pc.client_id = ?"
  ).bind(arquivoId, session.sub).first();
  if (!row) return json({ ok: false }, 404);
  await env.DB.prepare(
    "UPDATE arquivos SET visto_em = ?, visto_count = COALESCE(visto_count,0) + 1 WHERE id = ?"
  ).bind(Date.now(), arquivoId).run();
  return json({ ok: true });
}

// ---------- Notificações por e-mail (Resend) ----------
const NOTIF_FROM = "Estúdio Gecê <briefing@estudiogece.com.br>";
const SITE = "https://estudiogece.com.br";
async function sendMail(env, to, subject, html) {
  if (!env.RESEND_API_KEY || !to) return;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: NOTIF_FROM, to: [to], subject, html }),
    });
  } catch {}
}
function mailShell(titulo, corpo) {
  return `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#211013">
    <h2 style="color:#561624;margin:0 0 12px">${titulo}</h2>${corpo}
    <p style="margin-top:24px"><a href="${SITE}/portal/" style="background:#561624;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block">Acessar meu portal</a></p>
    <p style="color:#8a7a7d;font-size:12px;margin-top:24px">Estúdio Gecê · Arquitetura</p></div>`;
}
const firstName = n => String(n || "").trim().split(" ")[0] || "";
// Todas as contas de cliente ativas vinculadas a um projeto (many-to-many).
async function clientsOfProject(env, projetoId) {
  return (await env.DB.prepare(
    "SELECT u.name, u.email FROM projeto_clientes pc JOIN users u ON u.id=pc.client_id WHERE pc.projeto_id=? AND u.ativo=1"
  ).bind(projetoId).all()).results || [];
}
// Avisa contas específicas (por id) de que passaram a ter acesso ao projeto.
async function notifyProjectClients(env, projetoId, clientIds) {
  const ids = normalizeClientIds(clientIds); if (!ids.length) return;
  const p = await env.DB.prepare("SELECT nome FROM projetos WHERE id=?").bind(projetoId).first();
  const ph = ids.map(() => "?").join(",");
  const rows = (await env.DB.prepare(`SELECT name, email FROM users WHERE id IN (${ph}) AND ativo=1`).bind(...ids).all()).results || [];
  for (const c of rows) {
    await sendMail(env, c.email, "Seu projeto no Estúdio Gecê",
      mailShell(`Olá, ${firstName(c.name)}!`, `<p>O projeto <strong>${esc(p ? p.nome : "")}</strong> foi vinculado à sua conta. Você já pode acompanhar o andamento, arquivos e pagamentos no seu portal.</p>`));
  }
}
async function notifyNewFile(env, projetoId, nome) {
  const cs = await clientsOfProject(env, projetoId);
  for (const c of cs) {
    await sendMail(env, c.email, "Novo arquivo disponível",
      mailShell(`Olá, ${firstName(c.name)}!`, `<p>Um novo arquivo foi adicionado ao seu projeto: <strong>${esc(nome)}</strong>. Acesse o portal para visualizar.</p>`));
  }
}

// ---------- Gestão de clientes (admin) ----------
function gerarSenha() {
  const c = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const b = crypto.getRandomValues(new Uint8Array(12));
  let s = ""; for (const x of b) s += c[x % c.length];
  return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12);
}
async function handleClienteUpdate(env, id, b) {
  const name = String(b.name || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  if (!name || !emailOk(email)) return json({ ok: false, error: "Nome e e-mail válidos são obrigatórios." }, 400);
  const dup = await env.DB.prepare("SELECT id FROM users WHERE email=? AND id<>?").bind(email, id).first();
  if (dup) return json({ ok: false, error: "E-mail já usado por outra conta." }, 409);
  const ativo = (b.ativo === 0 || b.ativo === "0" || b.ativo === false || b.ativo === "false") ? 0 : 1;
  await env.DB.prepare("UPDATE users SET name=?, email=?, telefone=?, ativo=? WHERE id=? AND role='client'")
    .bind(name, email, b.telefone || null, ativo, id).run();
  return json({ ok: true });
}
async function handleClienteDelete(env, id) {
  await env.DB.prepare("DELETE FROM users WHERE id=? AND role='client'").bind(id).run();
  return json({ ok: true });
}
async function handleClienteCreate(env, b) {
  const name = String(b.name || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  if (!name || !emailOk(email)) return json({ ok: false, error: "Nome e e-mail válidos são obrigatórios." }, 400);
  if (email === ADMIN_EMAIL.toLowerCase()) return json({ ok: false, error: "E-mail indisponível." }, 409);
  const dup = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (dup) return json({ ok: false, error: "Já existe uma conta com este e-mail." }, 409);
  const senha = gerarSenha();
  const { salt, hash } = await hashPassword(senha);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id,name,email,password_hash,password_salt,role,telefone,ativo,created_at) VALUES (?,?,?,?,?,?,?,1,?)")
    .bind(id, name, email, hash, salt, "client", b.telefone || null, Date.now()).run();
  try {
    await sendMail(env, email, "Seu acesso ao portal — Estúdio Gecê",
      mailShell(`Olá, ${firstName(name)}!`, `<p>Criamos seu acesso ao portal do Estúdio Gecê, onde você acompanha seu projeto, arquivos e pagamentos.</p><p><strong>E-mail:</strong> ${esc(email)}<br><strong>Senha provisória:</strong> <span style="font-size:18px;font-weight:700;color:#561624">${senha}</span></p><p>Ao entrar, recomendamos trocar a senha no seu portal.</p>`));
  } catch {}
  return json({ ok: true, senha });
}
async function handleClienteResetSenha(env, id) {
  const row = await env.DB.prepare("SELECT email, name FROM users WHERE id=? AND role='client'").bind(id).first();
  if (!row) return json({ ok: false, error: "Cliente não encontrado." }, 404);
  const senha = gerarSenha();
  const { salt, hash } = await hashPassword(senha);
  await env.DB.prepare("UPDATE users SET password_hash=?, password_salt=? WHERE id=?").bind(hash, salt, id).run();
  try {
    await sendMail(env, row.email, "Sua senha foi redefinida — Estúdio Gecê",
      mailShell(`Olá, ${firstName(row.name)}!`, `<p>O Estúdio Gecê redefiniu a senha da sua conta. Sua nova senha é:</p><p style="font-size:20px;font-weight:700;letter-spacing:1px;color:#561624">${senha}</p>`));
  } catch {}
  return json({ ok: true, senha });
}

// ---------- Lembrete de parcelas (cron) ----------
async function lembrarParcelas(env) {
  const alvo = new Date(); alvo.setDate(alvo.getDate() + 3);
  const iso = `${alvo.getFullYear()}-${String(alvo.getMonth()+1).padStart(2,"0")}-${String(alvo.getDate()).padStart(2,"0")}`;
  // Lembra todas as contas que veem o financeiro do projeto (ve_financeiro=1).
  const rows = (await env.DB.prepare(
    `SELECT f.descricao, f.valor, f.vencimento, u.name, u.email
     FROM financeiro f
     JOIN projeto_clientes pc ON pc.projeto_id = f.projeto_id AND pc.ve_financeiro = 1
     JOIN users u ON u.id = pc.client_id
     WHERE f.tipo='receita' AND f.status='pendente' AND f.vencimento=? AND u.ativo=1`).bind(iso).all()).results || [];
  for (const r of rows) {
    const valor = (Number(r.valor) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    await sendMail(env, r.email, "Lembrete de pagamento — Estúdio Gecê",
      mailShell(`Olá, ${firstName(r.name)}!`, `<p>Sua parcela <strong>${esc(r.descricao)}</strong> no valor de <strong>${valor}</strong> vence em <strong>${r.vencimento}</strong>.</p>`));
  }
}

async function handlePortalTrocarSenha(env, session, b) {
  if (session.role === "admin") return json({ ok: false, error: "O admin troca a senha pelo painel." }, 400);
  const nova = String(b.nova || "");
  if (nova.length < 6) return json({ ok: false, error: "A nova senha deve ter ao menos 6 caracteres." }, 400);
  const row = await env.DB.prepare("SELECT password_hash, password_salt FROM users WHERE id=?").bind(session.sub).first();
  if (!row) return json({ ok: false }, 401);
  if (!(await verifyPassword(String(b.atual || ""), row.password_salt, row.password_hash))) {
    return json({ ok: false, error: "Senha atual incorreta." }, 403);
  }
  const { salt, hash } = await hashPassword(nova);
  await env.DB.prepare("UPDATE users SET password_hash=?, password_salt=? WHERE id=?").bind(hash, salt, session.sub).run();
  return json({ ok: true });
}

// ============================================================
// Instagram (API com Login do Instagram — sem Facebook).
// Token de longa duração fica em config['ig_token']; renova sozinho.
// ============================================================
const IG_BASE = "https://graph.instagram.com";

async function cfgGet(env, chave) {
  const row = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(chave).first();
  return row ? row.valor : null;
}
async function cfgSet(env, chave, valor) {
  await env.DB.prepare(
    "INSERT INTO config (chave,valor,updated_at) VALUES (?,?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, updated_at=excluded.updated_at"
  ).bind(chave, String(valor ?? ""), Date.now()).run();
}

// ============================================================
// Banco Inter (API Extrato) — importa o fluxo de caixa automaticamente.
// Auth: OAuth2 client_credentials + mTLS (certificado). O certificado é o
// binding env.INTER_CERT (Cloudflare mTLS); seu .fetch() já anexa o certificado.
// Credenciais: secrets INTER_CLIENT_ID / INTER_CLIENT_SECRET.
// Conta (opcional, se o app tiver +de 1 conta): secret INTER_CONTA (x-conta-corrente).
// ============================================================
const INTER_BASE = "https://cdpj.partners.bancointer.com.br";

function interConfigured(env) {
  return !!(env.INTER_CERT && env.INTER_CLIENT_ID && env.INTER_CLIENT_SECRET);
}

// Token OAuth cacheado em config['inter_token'] até ~1min antes de expirar.
async function interToken(env) {
  const cached = await cfgGet(env, "inter_token");
  if (cached) {
    try { const t = JSON.parse(cached); if (t.access_token && t.exp > Date.now() + 60000) return t.access_token; } catch {}
  }
  const body = new URLSearchParams({
    client_id: env.INTER_CLIENT_ID,
    client_secret: env.INTER_CLIENT_SECRET,
    grant_type: "client_credentials",
    scope: "extrato.read",
  });
  const res = await env.INTER_CERT.fetch(`${INTER_BASE}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Inter token HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  }
  await cfgSet(env, "inter_token", JSON.stringify({
    access_token: data.access_token,
    exp: Date.now() + ((data.expires_in || 3600) * 1000),
  }));
  return data.access_token;
}

async function interGet(env, path) {
  const token = await interToken(env);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  if (env.INTER_CONTA) headers["x-conta-corrente"] = env.INTER_CONTA;
  const res = await env.INTER_CERT.fetch(`${INTER_BASE}${path}`, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Inter ${path} HTTP ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}

const toISODate = (d) => d.toISOString().slice(0, 10);

// Saldo disponível real da conta (não é entradas−saídas do período).
async function interSaldo(env) {
  const s = await interGet(env, "/banking/v2/saldo");
  return typeof s.disponivel === "number" ? s.disponivel : parseFloat(String(s.disponivel || "0").replace(",", ".")) || 0;
}

// Puxa o extrato completo dos últimos `dias` e insere no caixa (dedup por idTransacao).
// Só cria linhas novas (INSERT OR IGNORE) — nunca sobrescreve edições manuais.
async function syncCaixa(env, dias = 30) {
  if (!interConfigured(env)) return { ok: false, error: "Integração com o Inter ainda não configurada." };
  const fim = new Date();
  const inicio = new Date(fim.getTime() - Math.max(1, dias) * 86400000);
  let novos = 0, pagina = 0, totalPaginas = 1;
  while (pagina < totalPaginas && pagina < 60) {
    const q = `/banking/v2/extrato/completo?dataInicio=${toISODate(inicio)}&dataFim=${toISODate(fim)}&pagina=${pagina}`;
    const data = await interGet(env, q);
    const txs = data.transacoes || [];
    totalPaginas = data.totalPaginas || 1;
    for (const t of txs) {
      const valor = Math.abs(parseFloat(String(t.valor ?? "0").replace(",", ".")) || 0);
      if (!valor) continue;
      const tipo = (t.tipoOperacao === "C" || t.tipoOperacao === "CREDITO") ? "entrada" : "saida";
      const dataTx = t.dataTransacao || t.dataInclusao || toISODate(fim);
      const id = t.idTransacao || `${dataTx}|${t.tipoOperacao || ""}|${valor}|${(t.titulo || "").slice(0, 24)}`;
      const descricao = [t.titulo, t.descricao].filter(Boolean).join(" — ") || t.tipoTransacao || "Transação";
      const r = await env.DB.prepare(
        "INSERT OR IGNORE INTO caixa (id,data,tipo,valor,descricao,categoria,fonte,raw,created_at) VALUES (?,?,?,?,?,?,?,?,?)"
      ).bind(id, dataTx, tipo, valor, descricao, t.tipoTransacao || null, "inter", JSON.stringify(t), Date.now()).run();
      if (r.meta && r.meta.changes) novos += r.meta.changes;
    }
    pagina++;
  }
  await cfgSet(env, "inter_last_sync", String(Date.now()));
  // Saldo real da conta (não derruba o sync se falhar).
  let saldo = null;
  try { saldo = await interSaldo(env); await cfgSet(env, "inter_saldo", JSON.stringify({ disponivel: saldo, at: Date.now() })); } catch {}
  return { ok: true, novos, saldo };
}

async function igFetch(pathAndQuery, token) {
  const sep = pathAndQuery.includes("?") ? "&" : "?";
  const res = await fetch(`${IG_BASE}${pathAndQuery}${sep}access_token=${encodeURIComponent(token)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data.error && data.error.message) || `Instagram HTTP ${res.status}`);
  return data;
}
const igAccount = (token) =>
  igFetch("/me?fields=id,username,account_type,media_count,followers_count,follows_count", token);

// Tenta um insight de nível de conta; retorna número ou null (resiliente a mudanças da API).
async function igInsightTotal(token, metric) {
  try {
    const d = await igFetch(`/me/insights?metric=${metric}&period=day&metric_type=total_value`, token);
    const item = d.data && d.data[0];
    if (item && item.total_value && typeof item.total_value.value === "number") return item.total_value.value;
    if (item && item.values && item.values.length) return item.values[item.values.length - 1].value;
  } catch { /* métrica indisponível para a conta */ }
  return null;
}

// Insights agregados de um intervalo [since, until] (epoch em segundos).
const IG_RANGE_MAP = { reach: "alcance", accounts_engaged: "contasEngajadas", total_interactions: "interacoes", profile_views: "visualizacoesPerfil" };
async function igRange(token, since, until) {
  const out = { alcance: null, contasEngajadas: null, interacoes: null, visualizacoesPerfil: null };
  try {
    const metric = Object.keys(IG_RANGE_MAP).join(",");
    const d = await igFetch(`/me/insights?metric=${metric}&metric_type=total_value&period=day&since=${since}&until=${until}`, token);
    for (const item of (d.data || [])) {
      const key = IG_RANGE_MAP[item.name];
      if (key && item.total_value && typeof item.total_value.value === "number") out[key] = item.total_value.value;
    }
  } catch { /* intervalo indisponível */ }
  return out;
}

// Alcance/engajamento/etc por janela: hoje, ontem, últimos 7 e 30 dias (fuso America/Sao_Paulo, UTC-3).
async function igPeriodos(token) {
  const DAY = 86400, TZ = -3 * 3600;
  const now = Math.floor(Date.now() / 1000);
  const local = now + TZ;
  const inicioHoje = (local - (local % DAY)) - TZ;
  const wins = {
    hoje: [inicioHoje, now],
    ontem: [inicioHoje - DAY, inicioHoje],
    d7: [now - 7 * DAY, now],
    d30: [now - 30 * DAY, now],
  };
  const keys = Object.keys(wins);
  const res = await Promise.all(keys.map((k) => igRange(token, wins[k][0], wins[k][1])));
  const out = {};
  keys.forEach((k, i) => { out[k] = res[i]; });
  return out;
}

async function fetchInstagram(env, { withMedia = true } = {}) {
  const token = await cfgGet(env, "ig_token");
  if (!token) return null;
  const acc = await igAccount(token);
  const [reach, profileViews, accountsEngaged, interactions] = await Promise.all([
    igInsightTotal(token, "reach"),
    igInsightTotal(token, "profile_views"),
    igInsightTotal(token, "accounts_engaged"),
    igInsightTotal(token, "total_interactions"),
  ]);
  const metrics = {
    username: acc.username, accountType: acc.account_type,
    seguidores: acc.followers_count ?? null, seguindo: acc.follows_count ?? null, posts: acc.media_count ?? null,
    alcance: reach, visualizacoesPerfil: profileViews, contasEngajadas: accountsEngaged, interacoes: interactions,
    atualizadoEm: Date.now(),
  };
  if (withMedia) {
    try {
      const m = await igFetch("/me/media?fields=id,caption,media_type,timestamp,like_count,comments_count,permalink,thumbnail_url,media_url&limit=8", token);
      metrics.midias = (m.data || []).map((x) => ({
        id: x.id, tipo: x.media_type, legenda: (x.caption || "").slice(0, 140), data: x.timestamp,
        curtidas: x.like_count || 0, comentarios: x.comments_count || 0, link: x.permalink,
        thumb: x.thumbnail_url || x.media_url,
      }));
    } catch { metrics.midias = []; }
  }
  // snapshot diário para os gráficos de evolução
  const hoje = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(
    "INSERT INTO ig_snapshots (data,seguidores,alcance,visualizacoes_perfil,contas_engajadas,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(data) DO UPDATE SET seguidores=excluded.seguidores, alcance=excluded.alcance, visualizacoes_perfil=excluded.visualizacoes_perfil, contas_engajadas=excluded.contas_engajadas"
  ).bind(hoje, metrics.seguidores, metrics.alcance, metrics.visualizacoesPerfil, metrics.contasEngajadas, Date.now()).run();
  return metrics;
}

async function handleIgConnect(env, body) {
  const token = (body.token || "").trim();
  if (!token) return json({ ok: false, error: "Cole o token do Instagram." }, 400);
  let acc;
  try { acc = await igAccount(token); }
  catch (e) { return json({ ok: false, error: "Token inválido ou sem permissão: " + e.message }, 400); }
  await cfgSet(env, "ig_token", token);
  await cfgSet(env, "ig_account", JSON.stringify({ id: acc.id, username: acc.username, accountType: acc.account_type }));
  let metrics = null;
  try { metrics = await fetchInstagram(env); } catch { /* segue mesmo sem métricas */ }
  return json({ ok: true, connected: true, account: { username: acc.username, accountType: acc.account_type }, metrics });
}

async function handleIgGet(env) {
  const token = await cfgGet(env, "ig_token");
  if (!token) return json({ ok: true, connected: false });
  const snaps = (await env.DB.prepare(
    "SELECT data, seguidores, alcance, visualizacoes_perfil AS visualizacoesPerfil, contas_engajadas AS contasEngajadas FROM ig_snapshots ORDER BY data DESC LIMIT 30"
  ).all()).results || [];
  let metrics = null, erro = null;
  try { metrics = await fetchInstagram(env); } catch (e) { erro = e.message; }
  if (metrics) { try { metrics.periodos = await igPeriodos(token); } catch { /* segue sem períodos */ } }
  return json({ ok: true, connected: true, metrics, historico: snaps.reverse(), erro });
}

async function handleIgRefresh(env) {
  const token = await cfgGet(env, "ig_token");
  if (!token) return json({ ok: false, error: "Instagram não conectado." }, 400);
  try {
    const r = await igFetch("/refresh_access_token?grant_type=ig_refresh_token", token);
    if (r.access_token) await cfgSet(env, "ig_token", r.access_token);
  } catch { /* segue com o token atual */ }
  try { const metrics = await fetchInstagram(env); return json({ ok: true, metrics }); }
  catch (e) { return json({ ok: false, error: e.message }, 500); }
}

async function handleIgDisconnect(env) {
  await env.DB.prepare("DELETE FROM config WHERE chave IN ('ig_token','ig_account')").run();
  return json({ ok: true });
}

async function syncInstagram(env) {
  const token = await cfgGet(env, "ig_token");
  if (!token) return;
  try {
    const r = await igFetch("/refresh_access_token?grant_type=ig_refresh_token", token);
    if (r.access_token) await cfgSet(env, "ig_token", r.access_token);
  } catch { /* ignora falha de refresh */ }
  try { await fetchInstagram(env, { withMedia: false }); } catch { /* ignora falha de coleta */ }
}

async function handleApiData(request, env, url) {
  const session = await sessionFrom(request, env);
  const parts = url.pathname.split("/").filter(Boolean); // ["api","admin","projetos","<id>"]

  if (parts[1] === "portal") {
    if (!session) return json({ ok: false, error: "Não autenticado." }, 401);
    if (parts[2] === "data") return handlePortalData(env, session);
    if (parts[2] === "senha" && request.method === "POST") return handlePortalTrocarSenha(env, session, await readBody(request));
    if (parts[2] === "arquivo" && parts[4] === "visto" && request.method === "POST") return handleArquivoVisto(env, session, parts[3]);
    return json({ ok: false, error: "Rota inválida." }, 404);
  }

  if (parts[1] === "admin") {
    if (!session || session.role !== "admin") return json({ ok: false, error: "Acesso restrito." }, 403);
    if (parts[2] === "data") return handleAdminData(env);
    if (parts[2] === "config") {
      const chave = parts[3];
      if (request.method === "GET") {
        const row = await env.DB.prepare("SELECT valor FROM config WHERE chave=?").bind(chave).first();
        return json({ ok: true, valor: row ? row.valor : null });
      }
      if (request.method === "PUT") {
        const b = await readBody(request);
        await env.DB.prepare("INSERT INTO config (chave,valor,updated_at) VALUES (?,?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, updated_at=excluded.updated_at").bind(chave, String(b.valor || ""), Date.now()).run();
        return json({ ok: true });
      }
      return json({ ok: false, error: "Método não permitido." }, 405);
    }
    if (parts[2] === "clientes") {
      const cid = parts[3];
      if (request.method === "POST" && !cid) return handleClienteCreate(env, await readBody(request));
      if (request.method === "PUT") return handleClienteUpdate(env, cid, await readBody(request));
      if (request.method === "DELETE") return handleClienteDelete(env, cid);
      if (request.method === "POST" && parts[4] === "senha") return handleClienteResetSenha(env, cid);
      return json({ ok: false, error: "Método não permitido." }, 405);
    }
    if (parts[2] === "instagram") {
      if (request.method === "GET") return handleIgGet(env);
      if (request.method === "POST" && parts[3] === "connect") return handleIgConnect(env, await readBody(request));
      if (request.method === "POST" && parts[3] === "refresh") return handleIgRefresh(env);
      if (request.method === "DELETE") return handleIgDisconnect(env);
      return json({ ok: false, error: "Método não permitido." }, 405);
    }
    // Caixa: sincronizar com o banco (Inter) sob demanda. GET = status da integração.
    if (parts[2] === "caixa" && parts[3] === "sync") {
      if (request.method === "GET") {
        const last = await cfgGet(env, "inter_last_sync");
        let saldo = null;
        try { const s = await cfgGet(env, "inter_saldo"); if (s) saldo = JSON.parse(s); } catch {}
        return json({ ok: true, configurado: interConfigured(env), ultimaSync: last ? Number(last) : null, saldo });
      }
      if (request.method === "POST") {
        try {
          const b = await readBody(request).catch(() => ({}));
          const r = await syncCaixa(env, Number(b && b.dias) || 30);
          return json(r, r.ok ? 200 : 400);
        } catch (e) {
          return json({ ok: false, error: String((e && e.message) || e) }, 500);
        }
      }
      return json({ ok: false, error: "Método não permitido." }, 405);
    }
    const table = parts[2], id = parts[3];
    if (!TABLES[table]) return json({ ok: false, error: "Coleção inválida." }, 404);
    if (request.method === "POST") return handleAdminCreate(env, table, await readBody(request));
    if (request.method === "PUT") return handleAdminUpdate(env, table, id, await readBody(request));
    if (request.method === "DELETE") return handleAdminDelete(env, table, id);
    return json({ ok: false, error: "Método não permitido." }, 405);
  }
  return json({ ok: false, error: "Rota inválida." }, 404);
}

// ============================================================
// Rate limiting (D1) e cabeçalhos de segurança
// ============================================================
function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "0.0.0.0";
}
// Janela fixa por chave. Falha aberta (não derruba o serviço se o D1 oscilar).
async function rateLimit(env, chave, limite, janelaMs) {
  if (!env.DB) return { ok: true };
  const agora = Date.now();
  try {
    const row = await env.DB.prepare("SELECT contador, reset_at FROM rate_limits WHERE chave=?").bind(chave).first();
    if (!row || row.reset_at <= agora) {
      await env.DB.prepare(
        "INSERT INTO rate_limits (chave,contador,reset_at) VALUES (?,1,?) ON CONFLICT(chave) DO UPDATE SET contador=1, reset_at=excluded.reset_at"
      ).bind(chave, agora + janelaMs).run();
      return { ok: true };
    }
    if (row.contador >= limite) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((row.reset_at - agora) / 1000)) };
    }
    await env.DB.prepare("UPDATE rate_limits SET contador=contador+1 WHERE chave=?").bind(chave).run();
    return { ok: true };
  } catch {
    return { ok: true };
  }
}
function tooMany(retryAfter) {
  return json({ ok: false, error: "Muitas tentativas. Aguarde um momento e tente novamente." },
    429, { "Retry-After": String(retryAfter || 60) });
}

const CSP = "base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self' https://accounts.google.com";
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": CSP,
};
function withSecurityHeaders(resp) {
  const h = new Headers(resp.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}

export default {
  async fetch(request, env) {
    return withSecurityHeaders(await route(request, env));
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(lembrarParcelas(env));
    ctx.waitUntil(syncInstagram(env));
    ctx.waitUntil(syncCaixa(env, 15).catch(() => {}));  // extrato Inter (últimos 15 dias, dedup)
    if (env.DB) ctx.waitUntil(env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(Date.now()).run().catch(() => {}));
    if (env.DB) ctx.waitUntil(env.DB.prepare("DELETE FROM password_resets WHERE expires_at < ?").bind(Date.now()).run().catch(() => {}));
  },
};

async function route(request, env) {
    const url = new URL(request.url);

    // Canonicaliza o host: www -> apex. Mantém a sessão no MESMO host (o cookie é host-only),
    // evitando o "esqueceu a sessão" ao trocar entre www e sem-www. 308 preserva método/corpo.
    if (url.hostname === "www.estudiogece.com.br") {
      url.hostname = "estudiogece.com.br";
      return Response.redirect(url.toString(), 308);
    }

    const path = url.pathname;

    // --- API ---
    if (path === "/api/orcamento") {
      if (request.method !== "POST") return json({ ok: false, error: "Método não permitido." }, 405);
      return handleOrcamento(request, env);
    }
    if (path === "/api/register") {
      if (request.method !== "POST") return json({ ok: false, error: "Método não permitido." }, 405);
      return handleRegister(request, env);
    }
    if (path === "/api/login") {
      if (request.method !== "POST") return json({ ok: false, error: "Método não permitido." }, 405);
      return handleLogin(request, env);
    }
    if (path === "/api/esqueci") {
      if (request.method !== "POST") return json({ ok: false, error: "Método não permitido." }, 405);
      return handleEsqueci(request, env);
    }
    if (path === "/api/redefinir") {
      if (request.method !== "POST") return json({ ok: false, error: "Método não permitido." }, 405);
      return handleRedefinir(request, env);
    }
    if (path === "/api/logout") return handleLogout();
    if (path === "/api/me") return handleMe(request, env);
    if (path.startsWith("/api/admin/") || path.startsWith("/api/portal/")) {
      return handleApiData(request, env, url);
    }

    // --- Páginas privadas ---
    if (path === "/admin" || path.startsWith("/admin/")) {
      const s = await sessionFrom(request, env);
      if (!s) return redirectTo(url, "/login", path);
      if (s.role !== "admin") return Response.redirect(new URL("/portal/", url.origin).toString(), 302);
    }
    if (path === "/portal" || path.startsWith("/portal/")) {
      const s = await sessionFrom(request, env);
      if (!s) return redirectTo(url, "/login", path);
    }

    return env.ASSETS.fetch(request);
}

function redirectTo(url, to, next) {
  const dest = new URL(to, url.origin);
  if (next) dest.searchParams.set("next", next);
  return Response.redirect(dest.toString(), 302);
}
