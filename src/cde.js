// "Controle de Escala" — sistema único das UPAs Terra Firme e Jurunas (public/escala.html).
// O servidor guarda os dados de cada unidade (coleções config, colaboradores, ocorrencias,
// trocas) e os usuários (login por CPF). Toda a regra de escala roda no navegador.
const path = require("path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { pool } = require("./db");

const COLECOES = ["config", "colaboradores", "ocorrencias", "trocas"];
const UNIDADES = { TERRA_FIRME: "UPA Terra Firme", JURUNAS: "UPA Jurunas" };
// 30/12/2026: a Terra Firme voltou para a tela anterior (login por e-mail, endereço principal).
// O sistema novo atende só as unidades abaixo. Os dados da Terra Firme no sistema novo
// ficam guardados no banco, sem alteração; para religar, basta incluir "TERRA_FIRME" aqui.
const NO_SISTEMA_NOVO = ["JURUNAS"];
// super = todas as unidades e tudo (inclusive usuários de qualquer unidade)
// admin = administrador das SUAS unidades (lança, configura e cuida dos usuários delas)
// gestor = lança e altera nas suas unidades · consulta = só vê as suas unidades
const PERFIS = ["super", "admin", "gestor", "consulta"];
const GERENCIA_USUARIOS = ["super", "admin"];

async function initCde() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cde_docs (
      colecao text NOT NULL,
      id text NOT NULL,
      dados jsonb NOT NULL,
      atualizado_em timestamptz NOT NULL DEFAULT now(),
      atualizado_por text,
      PRIMARY KEY (colecao, id)
    );
    CREATE TABLE IF NOT EXISTS cde_usuarios (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      cpf text UNIQUE NOT NULL,
      nome text NOT NULL,
      senha_hash text NOT NULL,
      perfil text NOT NULL DEFAULT 'gestor',
      unidades text[] NOT NULL DEFAULT '{}',
      trocar_senha boolean NOT NULL DEFAULT true,
      ativo boolean NOT NULL DEFAULT true,
      criado_em timestamptz NOT NULL DEFAULT now(),
      ultimo_acesso timestamptz
    );
  `);
  // dados separados por unidade: o que já existia é da Jurunas
  await pool.query("ALTER TABLE cde_docs ADD COLUMN IF NOT EXISTS unidade text NOT NULL DEFAULT 'JURUNAS'");
  const { rows: pk } = await pool.query(`
    SELECT array_agg(a.attname::text ORDER BY a.attname) AS cols FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    WHERE i.indrelid = 'cde_docs'::regclass AND i.indisprimary`);
  if (!(pk[0] && pk[0].cols && pk[0].cols.includes("unidade"))) {
    await pool.query("ALTER TABLE cde_docs DROP CONSTRAINT IF EXISTS cde_docs_pkey");
    await pool.query("ALTER TABLE cde_docs ADD PRIMARY KEY (unidade, colecao, id)");
  }
  // até aqui "admin" tinha todas as unidades. Super usuários definidos pelo Renato:
  // Renato e Marcus Luz. Os demais "admin" continuam administradores, agora presos às
  // unidades marcadas no cadastro. Só roda uma vez.
  await pool.query("CREATE TABLE IF NOT EXISTS cde_meta (chave text PRIMARY KEY, valor text)");
  const { rows: mig } = await pool.query("SELECT 1 FROM cde_meta WHERE chave = 'perfil_super'");
  if (!mig[0]) {
    await pool.query("UPDATE cde_usuarios SET perfil = 'super' WHERE perfil = 'admin' AND (nome ILIKE '%RENATO%' OR nome ILIKE '%MARCUS%LUZ%')");
    await pool.query("INSERT INTO cde_meta (chave, valor) VALUES ('perfil_super', now()::text)");
  }
  // cópia única dos dados da Terra Firme (tabelas antigas continuam intactas)
  // relatório (só leitura) do que foi lançado na Terra Firme pelo sistema novo, que a tela anterior não mostra
  try {
    const { rows } = await pool.query(
      `SELECT colecao, count(*)::int AS n, max(atualizado_em) AS ultimo FROM cde_docs
       WHERE unidade = 'TERRA_FIRME' AND coalesce(atualizado_por, '') <> 'migração' GROUP BY colecao ORDER BY colecao`);
    console.log("Terra Firme no sistema novo (fora da cópia de 01/12):", rows.length ? rows.map((r) => `${r.colecao}=${r.n} (último ${new Date(r.ultimo).toISOString()})`).join(", ") : "nada lançado");
  } catch (e) { console.error("Relatório Terra Firme no sistema novo falhou:", e.message); }
  // relatório (só leitura): registros de outras unidades nas tabelas da tela da Terra Firme
  try {
    const q = async (t) => (await pool.query(`SELECT unidade, count(*)::int AS n FROM ${t} GROUP BY unidade ORDER BY unidade`)).rows.map((r) => `${r.unidade}=${r.n}`).join(" ");
    console.log(`Tabelas da tela da Terra Firme por unidade: colaboradores ${await q("colaboradores")}; escalas ${await q("escalas")}; gestores ${await q("gestores")}`);
  } catch (e) { console.log("Tabelas da tela da Terra Firme sem coluna unidade:", e.message); }
}

const soDigitos = (s) => String(s || "").replace(/\D/g, "");
function cpfValido(cpf) {
  const c = soDigitos(cpf);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

function registrarCde(app, { ah, JWT_SECRET }) {
  const pagina = path.join(__dirname, "..", "public", "escala.html");
  const anterior = path.join(__dirname, "..", "public", "index.html"); // tela da Terra Firme de antes de 01/12
  app.get(["/jurunas", "/jurunas/"], (req, res) => res.sendFile(pagina));
  app.get(["/", "/terra-firme", "/terra-firme/", "/antigo", "/antigo/"], (req, res) => res.sendFile(anterior));

  const assinar = (u, unidade) => jwt.sign({ tipo: "cde", id: u.id, nome: u.nome, unidade, legado: !!u.legado }, JWT_SECRET, { expiresIn: "12h" });
  // acesso antigo por e-mail: administrador do gerador = super usuário; os demais, gestores da própria unidade
  const legadoParaUsuario = (g) => ({ id: g.id, nome: g.nome, perfil: g.is_admin ? "super" : "gestor", unidades: g.is_admin ? Object.keys(UNIDADES) : [g.unidade || "TERRA_FIRME"], trocar_senha: false, legado: true });

  const unidadesDo = (u) => (u.perfil === "super" ? Object.keys(UNIDADES) : (u.unidades || [])).filter((x) => UNIDADES[x] && NO_SISTEMA_NOVO.includes(x));
  // A cada acesso confere no banco: usuário ativo, perfil e unidades atuais (o que
  // o administrador mudar vale na hora, sem esperar o login expirar).
  async function autenticar(req, res, next) {
    const h = req.headers.authorization || "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : null;
    if (!token) return res.status(401).json({ erro: "Não autenticado." });
    let t;
    try { t = jwt.verify(token, JWT_SECRET); } catch { return res.status(401).json({ erro: "Sessão inválida ou expirada." }); }
    if (t.tipo !== "cde" || !UNIDADES[t.unidade]) return res.status(401).json({ erro: "Sessão inválida. Entre novamente." });
    try {
      let atual;
      if (t.legado) {
        const { rows } = await pool.query("SELECT id, nome, is_admin, unidade FROM gestores WHERE id = $1 AND ativo", [t.id]);
        if (rows[0]) atual = legadoParaUsuario(rows[0]);
      } else {
        const { rows } = await pool.query("SELECT id, nome, perfil, unidades, ativo FROM cde_usuarios WHERE id = $1", [t.id]);
        if (rows[0] && rows[0].ativo) atual = rows[0];
      }
      if (!atual) return res.status(401).json({ erro: "Seu acesso mudou ou foi encerrado. Entre novamente." });
      const unidades = unidadesDo(atual);
      if (!unidades.includes(t.unidade)) return res.status(403).json({ erro: "Seu usuário não tem mais acesso a esta unidade. Entre novamente." });
      req.u = { id: atual.id, nome: atual.nome, perfil: atual.perfil, unidades, unidade: t.unidade, legado: !!t.legado };
      next();
    } catch (e) { next(e); }
  }
  const podeGravar = (req, res, next) => (req.u.perfil === "consulta" ? res.status(403).json({ erro: "Seu usuário pode só consultar." }) : next());
  const exigirAdmin = (req, res, next) => (GERENCIA_USUARIOS.includes(req.u.perfil) ? next() : res.status(403).json({ erro: "Somente administradores." }));
  function colecaoValida(req, res, next) {
    if (!COLECOES.includes(req.params.colecao)) return res.status(400).json({ erro: "Coleção inválida." });
    next();
  }

  // ------------------------------------------------------------ login
  // CPF + senha. O acesso antigo por e-mail (gestores do gerador) continua valendo
  // para quem ainda não tem CPF cadastrado: administradores entram e cadastram os CPFs.
  async function usuarioDoLogin({ cpf, email, senha }) {
    if (!senha) throw Object.assign(new Error("Informe a senha."), { status: 400 });
    if (cpf) {
      const { rows } = await pool.query("SELECT * FROM cde_usuarios WHERE cpf = $1", [soDigitos(cpf)]);
      const u = rows[0];
      if (!u || !u.ativo || !(await bcrypt.compare(senha, u.senha_hash))) throw Object.assign(new Error("CPF ou senha incorretos."), { status: 401 });
      return u;
    }
    if (email) {
      const { rows } = await pool.query("SELECT * FROM gestores WHERE email = $1", [String(email).toLowerCase().trim()]);
      const g = rows[0];
      if (!g || !g.ativo || !(await bcrypt.compare(senha, g.senha_hash))) throw Object.assign(new Error("E-mail ou senha incorretos."), { status: 401 });
      return legadoParaUsuario(g);
    }
    throw Object.assign(new Error("Informe o CPF."), { status: 400 });
  }
  app.post("/api/cde/login", ah(async (req, res) => {
    const b = req.body || {};
    let u;
    try { u = await usuarioDoLogin(b); } catch (e) { return res.status(e.status || 500).json({ erro: e.message }); }
    const unidades = unidadesDo(u);
    if (!unidades.length) return res.status(403).json({ erro: "Seu usuário não está ligado a nenhuma unidade. Fale com o administrador." });
    const unidade = b.unidade || (unidades.length === 1 ? unidades[0] : null);
    if (!unidade) return res.status(400).json({ erro: "Escolha a unidade." });
    if (UNIDADES[unidade] && !NO_SISTEMA_NOVO.includes(unidade)) return res.status(403).json({ erro: `A ${UNIDADES[unidade]} voltou para a tela anterior: entre pelo endereço principal do sistema, com o seu e-mail.` });
    if (!unidades.includes(unidade)) return res.status(403).json({ erro: `Seu usuário não tem acesso à ${UNIDADES[unidade] || "unidade escolhida"}.` });
    if (!u.legado) await pool.query("UPDATE cde_usuarios SET ultimo_acesso = now() WHERE id = $1", [u.id]);
    res.json({ token: assinar({ ...u, unidades }, unidade), trocarSenha: !!u.trocar_senha, legado: !!u.legado });
  }));
  app.post("/api/cde/trocar-unidade", autenticar, ah(async (req, res) => {
    const { unidade } = req.body || {};
    if (!req.u.unidades.includes(unidade)) return res.status(403).json({ erro: "Sem acesso a esta unidade." });
    res.json({ token: assinar(req.u, unidade) });
  }));
  app.post("/api/cde/senha", autenticar, ah(async (req, res) => {
    const { atual, nova } = req.body || {};
    if (!nova || String(nova).length < 6) return res.status(400).json({ erro: "A nova senha precisa ter pelo menos 6 caracteres." });
    const { rows } = await pool.query("SELECT * FROM cde_usuarios WHERE id = $1", [req.u.id]);
    const u = rows[0];
    if (!u) return res.status(400).json({ erro: "Acesso antigo por e-mail: cadastre um CPF para ter senha própria." });
    if (!(await bcrypt.compare(String(atual || ""), u.senha_hash))) return res.status(401).json({ erro: "Senha atual incorreta." });
    if (await bcrypt.compare(String(nova), u.senha_hash)) return res.status(400).json({ erro: "A nova senha precisa ser diferente da atual." });
    await pool.query("UPDATE cde_usuarios SET senha_hash = $1, trocar_senha = false WHERE id = $2", [await bcrypt.hash(String(nova), 10), u.id]);
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------ usuários
  // super usuário: todos. Administrador de unidade: só usuários (não super) cujas
  // unidades estão todas dentro das dele, e só pode dar as unidades que ele tem.
  const publico = (u) => ({ id: u.id, cpf: u.cpf, nome: u.nome, perfil: u.perfil, unidades: u.perfil === "super" ? Object.keys(UNIDADES) : u.unidades, ativo: u.ativo, trocarSenha: u.trocar_senha, ultimoAcesso: u.ultimo_acesso });
  const dentro = (lista, permitidas) => lista.every((x) => permitidas.includes(x));
  function alcanca(req, alvo) {
    if (req.u.perfil === "super") return true;
    return alvo.perfil !== "super" && alvo.unidades.length > 0 && dentro(alvo.unidades, req.u.unidades);
  }
  function validarUsuario(req, b, novo) {
    if (!cpfValido(b.cpf)) return "CPF inválido.";
    if (!String(b.nome || "").trim()) return "Informe o nome.";
    if (!PERFIS.includes(b.perfil)) return "Perfil inválido.";
    if (b.perfil === "super" && req.u.perfil !== "super") return "Só um super usuário pode criar outro super usuário.";
    if (b.perfil !== "super") {
      if (!(Array.isArray(b.unidades) && b.unidades.length && b.unidades.every((x) => UNIDADES[x]))) return "Escolha ao menos uma unidade.";
      if (req.u.perfil !== "super" && !dentro(b.unidades, req.u.unidades)) return "Você só pode dar acesso às suas unidades.";
    }
    if ((novo || b.senha) && (!b.senha || String(b.senha).length < 6)) return "A senha provisória precisa ter pelo menos 6 caracteres.";
    return null;
  }
  const unidadesDoCorpo = (b) => (b.perfil === "super" ? [] : [...new Set(b.unidades)]);
  app.get("/api/cde/usuarios", autenticar, exigirAdmin, ah(async (req, res) => {
    const { rows } = await pool.query("SELECT * FROM cde_usuarios ORDER BY nome");
    res.json(rows.filter((u) => alcanca(req, u)).map(publico));
  }));
  app.post("/api/cde/usuarios", autenticar, exigirAdmin, ah(async (req, res) => {
    const b = req.body || {};
    const erro = validarUsuario(req, b, true);
    if (erro) return res.status(400).json({ erro });
    try {
      const { rows } = await pool.query(
        "INSERT INTO cde_usuarios (cpf, nome, senha_hash, perfil, unidades, trocar_senha) VALUES ($1,$2,$3,$4,$5,true) RETURNING *",
        [soDigitos(b.cpf), String(b.nome).trim().toUpperCase(), await bcrypt.hash(String(b.senha), 10), b.perfil, unidadesDoCorpo(b)]
      );
      res.json(publico(rows[0]));
    } catch (e) {
      if (e.code === "23505") return res.status(400).json({ erro: "Este CPF já está cadastrado." });
      throw e;
    }
  }));
  async function alvoPermitido(req, res) {
    const { rows } = await pool.query("SELECT * FROM cde_usuarios WHERE id = $1", [req.params.id]);
    if (!rows[0]) { res.status(404).json({ erro: "Usuário não encontrado." }); return null; }
    if (!alcanca(req, rows[0])) { res.status(403).json({ erro: "Este usuário não é da sua unidade." }); return null; }
    return rows[0];
  }
  app.put("/api/cde/usuarios/:id", autenticar, exigirAdmin, ah(async (req, res) => {
    const b = req.body || {};
    const alvo = await alvoPermitido(req, res);
    if (!alvo) return;
    const erro = validarUsuario(req, b, false);
    if (erro) return res.status(400).json({ erro });
    if (req.params.id === req.u.id && (b.perfil !== req.u.perfil || b.ativo === false)) return res.status(400).json({ erro: "Você não pode mudar o seu próprio perfil nem bloquear o seu acesso." });
    if (alvo.perfil === "super" && b.perfil !== "super") {
      const { rows: n } = await pool.query("SELECT count(*)::int AS n FROM cde_usuarios WHERE perfil = 'super' AND ativo AND id <> $1", [alvo.id]);
      if (!n[0].n) return res.status(400).json({ erro: "Precisa existir pelo menos um super usuário ativo." });
    }
    const sets = ["cpf=$2", "nome=$3", "perfil=$4", "unidades=$5", "ativo=$6"];
    const vals = [req.params.id, soDigitos(b.cpf), String(b.nome).trim().toUpperCase(), b.perfil, unidadesDoCorpo(b), b.ativo !== false];
    if (b.senha) { vals.push(await bcrypt.hash(String(b.senha), 10)); sets.push(`senha_hash=$${vals.length}`, "trocar_senha=true"); }
    try {
      const { rows } = await pool.query(`UPDATE cde_usuarios SET ${sets.join(", ")} WHERE id=$1 RETURNING *`, vals);
      res.json(publico(rows[0]));
    } catch (e) {
      if (e.code === "23505") return res.status(400).json({ erro: "Este CPF já está cadastrado." });
      throw e;
    }
  }));
  app.delete("/api/cde/usuarios/:id", autenticar, exigirAdmin, ah(async (req, res) => {
    if (req.params.id === req.u.id) return res.status(400).json({ erro: "Você não pode excluir o seu próprio usuário." });
    const alvo = await alvoPermitido(req, res);
    if (!alvo) return;
    if (alvo.perfil === "super") {
      const { rows: n } = await pool.query("SELECT count(*)::int AS n FROM cde_usuarios WHERE perfil = 'super' AND ativo AND id <> $1", [alvo.id]);
      if (!n[0].n) return res.status(400).json({ erro: "Precisa existir pelo menos um super usuário ativo." });
    }
    await pool.query("DELETE FROM cde_usuarios WHERE id = $1", [req.params.id]);
    res.status(204).end();
  }));

  // ------------------------------------------------------------ dados da unidade
  app.get("/api/cde/dados", autenticar, ah(async (req, res) => {
    const { rows } = await pool.query("SELECT colecao, dados FROM cde_docs WHERE unidade = $1", [req.u.unidade]);
    const out = { config: null, colaboradores: [], ocorrencias: [], trocas: [] };
    rows.forEach((r) => { if (r.colecao === "config") out.config = r.dados; else out[r.colecao].push(r.dados); });
    res.json({ ...out, unidade: req.u.unidade, unidades: req.u.unidades.map((id) => ({ id, nome: UNIDADES[id] })), podeGravar: req.u.perfil !== "consulta", admin: GERENCIA_USUARIOS.includes(req.u.perfil), perfil: req.u.perfil, usuario: req.u.nome });
  }));
  const gravar = (db, unidade, d, quem) => db.query(
    `INSERT INTO cde_docs (unidade, colecao, id, dados, atualizado_por) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (unidade, colecao, id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
    [unidade, d.colecao, String(d.id), JSON.stringify(d.dados), quem]
  );
  app.put("/api/cde/:colecao/:id", autenticar, podeGravar, colecaoValida, ah(async (req, res) => {
    if (!req.body || typeof req.body !== "object") return res.status(400).json({ erro: "Dados inválidos." });
    await gravar(pool, req.u.unidade, { colecao: req.params.colecao, id: req.params.id, dados: req.body }, req.u.nome);
    res.json({ ok: true });
  }));
  app.delete("/api/cde/:colecao/:id", autenticar, podeGravar, colecaoValida, ah(async (req, res) => {
    await pool.query("DELETE FROM cde_docs WHERE unidade = $1 AND colecao = $2 AND id = $3", [req.u.unidade, req.params.colecao, req.params.id]);
    res.status(204).end();
  }));
  // vários documentos de uma vez (importação de planilha / restauração de cópia)
  app.post("/api/cde/lote", autenticar, podeGravar, ah(async (req, res) => {
    const { substituir, docs } = req.body || {};
    if (!Array.isArray(docs)) return res.status(400).json({ erro: "Envie a lista de documentos." });
    for (const d of docs) if (!COLECOES.includes(d.colecao) || !d.id) return res.status(400).json({ erro: "Documento inválido no lote." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (substituir) await client.query("DELETE FROM cde_docs WHERE unidade = $1", [req.u.unidade]);
      for (const d of docs) await gravar(client, req.u.unidade, d, req.u.nome);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true, gravados: docs.length });
  }));
}

module.exports = { initCde, registrarCde, cpfValido };
