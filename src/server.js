const path = require("path");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { pool, initSchema } = require("./db");
const { parsePlanilha } = require("./importer");
const { CODIGOS_LIVRES, CODIGOS_DIA, LEGENDA, REGIMES, REGIMES_FORA_DE_USO, precisaConfiguracao, codigoDoDia, grupoNaEscala } = require("./regimes");
const { gerarPdfEscala } = require("./pdf");
const { montarBlocos, herdarOrdem } = require("./ordem");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// rede de segurança: um erro dentro de uma rota async não deve mais derrubar
// o processo inteiro (foi isso que causou os 502 em cascata).
process.on("unhandledRejection", (err) => {
  console.error("unhandledRejection:", err);
});
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const JWT_SECRET = process.env.JWT_SECRET || "troque-este-segredo-em-producao";
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------- auth
function assinar(gestor) {
  return jwt.sign(
    { id: gestor.id, nome: gestor.nome, is_admin: gestor.is_admin, setores: gestor.setores },
    JWT_SECRET,
    { expiresIn: "12h" }
  );
}
// A cada acesso confere no banco: bloqueio e mudança de setores valem na hora,
// sem esperar o login de 12h expirar.
async function autenticar(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ erro: "Não autenticado." });
  let dados;
  try {
    dados = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ erro: "Sessão inválida ou expirada." });
  }
  try {
    const { rows } = await pool.query("SELECT id, nome, is_admin, setores, pode_editar_dias FROM gestores WHERE id = $1 AND ativo", [dados.id]);
    if (!rows[0]) return res.status(401).json({ erro: "Seu acesso foi encerrado. Fale com o administrador." });
    req.gestor = rows[0];
    next();
  } catch (e) {
    next(e);
  }
}
// horário do administrativo: "08:00–17:00", vazio (sem horário) ou undefined quando é inválido
function limparHorario(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)\s*[-–]\s*([01]\d|2[0-3]):([0-5]\d)$/);
  return m ? `${m[1]}:${m[2]}–${m[3]}:${m[4]}` : undefined;
}
const ERRO_HORARIO = "Informe a entrada e a saída do horário (ex.: 08:00 e 17:00).";
const temHorarioProprio = (regime) => !!REGIMES[regime] && REGIMES[regime].tipo === "semanal";
// escala com vários setores: só edita quem é responsável por TODOS eles (ou admin)
function setoresDaEscala(escala) {
  return escala.setores && escala.setores.length ? escala.setores : [escala.setor];
}
const nomeDaEscala = (escala) => escala.nome || escala.responsavel;
const NOME_ESCALA_MAX = 80;
const limparNomeEscala = (v) => String(v || "").replace(/\s+/g, " ").trim().toUpperCase() || null;
function podeEditarEscala(gestor, escala) {
  return gestor.is_admin || setoresDaEscala(escala).every((s) => gestor.setores.includes(s));
}
// trocar o plantão de um dia à mão, depois da escala gerada: só com autorização
function podeEditarDias(gestor) {
  return gestor.is_admin || gestor.pode_editar_dias;
}
// dias do período trocados à mão por quem tem autorização: os demais gestores não mexem neles
async function diasProtegidos(gestor, alocacaoId, de, ate) {
  if (podeEditarDias(gestor)) return [];
  const { rows } = await pool.query(
    "SELECT dia FROM overrides WHERE alocacao_id = $1 AND dia BETWEEN $2 AND $3 AND codigo <> ALL($4) ORDER BY dia",
    [alocacaoId, de, ate, CODIGOS_LIVRES]
  );
  return rows.map((r) => r.dia);
}
const erroDiasProtegidos = (dias) => `Dia mudado manualmente (${dias.map((d) => d.split("-").reverse().slice(0, 2).join("/")).join(", ")}). Só quem tem autorização para mudar dias pode alterar.`;
function podeEditarSetor(gestor, setor) {
  return gestor.is_admin || gestor.setores.includes(setor);
}
function exigirAdmin(req, res, next) {
  if (!req.gestor.is_admin) return res.status(403).json({ erro: "Somente administradores." });
  next();
}

const SENHA_MINIMA = 6;
const limparEmail = (e) => String(e || "").trim().toLowerCase();
const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const limparSetores = (l) => [...new Set((Array.isArray(l) ? l : []).map((x) => String(x).trim().toUpperCase()).filter(Boolean))];

app.post("/api/auth/login", ah(async (req, res) => {
  const { email, senha } = req.body || {};
  if (!email || !senha) return res.status(400).json({ erro: "Informe email e senha." });
  const { rows } = await pool.query("SELECT * FROM gestores WHERE btrim(email) = $1", [limparEmail(email)]);
  const gestor = rows[0];
  if (!gestor || !(await bcrypt.compare(senha, gestor.senha_hash))) {
    return res.status(401).json({ erro: "Email ou senha incorretos." });
  }
  if (!gestor.ativo) return res.status(403).json({ erro: "Usuário bloqueado. Fale com o administrador." });
  res.json({ token: assinar(gestor), gestor: { id: gestor.id, nome: gestor.nome, is_admin: gestor.is_admin, setores: gestor.setores, pode_editar_dias: gestor.pode_editar_dias } });
}));

app.get("/api/me", autenticar, (req, res) => res.json(req.gestor));

// cada pessoa troca a própria senha (a do cadastro é só provisória)
app.post("/api/me/senha", autenticar, ah(async (req, res) => {
  const { atual, nova } = req.body || {};
  if (String(nova || "").length < SENHA_MINIMA) return res.status(400).json({ erro: `A nova senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.` });
  const { rows } = await pool.query("SELECT senha_hash FROM gestores WHERE id = $1", [req.gestor.id]);
  if (!(await bcrypt.compare(String(atual || ""), rows[0].senha_hash))) return res.status(400).json({ erro: "Senha atual incorreta." });
  await pool.query("UPDATE gestores SET senha_hash = $1 WHERE id = $2", [await bcrypt.hash(String(nova), 10), req.gestor.id]);
  res.status(204).end();
}));

// ------------------------------------------------------------ gestores
// lança (ou remove) um código — ex.: FE (férias) — em todos os dias de um período, de uma vez
app.put("/api/alocacoes/:id/periodo", autenticar, ah(async (req, res) => {
  const { inicio, fim, codigo } = req.body || {};
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(inicio || "") || !iso.test(fim || "")) return res.status(400).json({ erro: "Informe início e fim (YYYY-MM-DD)." });
  if (fim < inicio) return res.status(400).json({ erro: "A data final deve ser igual ou posterior à inicial." });
  if (codigo && !["FE", "FF"].includes(codigo)) return res.status(400).json({ erro: "Código inválido." });
  const { rows: aloc } = await pool.query(
    `SELECT a.id, e.setor, e.setores, e.inicio, e.fim FROM alocacoes a JOIN escalas e ON e.id = a.escala_id WHERE a.id = $1`,
    [req.params.id]
  );
  if (!aloc[0]) return res.status(404).json({ erro: "Alocação não encontrada." });
  if (!podeEditarEscala(req.gestor, aloc[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });

  // limita o período às datas desta escala (21 a 20)
  const de = inicio < aloc[0].inicio ? aloc[0].inicio : inicio;
  const ate = fim > aloc[0].fim ? aloc[0].fim : fim;
  if (ate < de) return res.status(400).json({ erro: "O período informado não cai dentro desta escala." });

  const protegidos = await diasProtegidos(req.gestor, req.params.id, de, ate);
  if (protegidos.length) return res.status(403).json({ erro: erroDiasProtegidos(protegidos) });

  if (!codigo) {
    await pool.query("DELETE FROM overrides WHERE alocacao_id = $1 AND dia BETWEEN $2 AND $3 AND codigo = 'FE'", [req.params.id, de, ate]);
  } else {
    await pool.query(
      `INSERT INTO overrides (alocacao_id, dia, codigo, alterado_por, alterado_em)
       SELECT $1, d::date, $4, $5, now() FROM generate_series($2::date, $3::date, interval '1 day') AS d
       ON CONFLICT (alocacao_id, dia) DO UPDATE SET codigo = EXCLUDED.codigo, alterado_por = EXCLUDED.alterado_por, alterado_em = EXCLUDED.alterado_em`,
      [req.params.id, de, ate, codigo, req.gestor.nome]
    );
  }
  res.json({ inicio: de, fim: ate });
}));
app.get("/api/gestores", autenticar, exigirAdmin, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT id, nome, email, is_admin, setores, pode_editar_dias, ativo, criado_em FROM gestores ORDER BY nome");
  res.json(rows);
}));

app.post("/api/gestores", autenticar, exigirAdmin, ah(async (req, res) => {
  const { senha, setores, is_admin, pode_editar_dias } = req.body || {};
  const nome = String((req.body || {}).nome || "").trim();
  const email = limparEmail((req.body || {}).email);
  if (!nome || !email || !senha) return res.status(400).json({ erro: "Nome, email e senha são obrigatórios." });
  if (!emailValido(email)) return res.status(400).json({ erro: "Email inválido." });
  if (String(senha).length < SENHA_MINIMA) return res.status(400).json({ erro: `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.` });
  const senha_hash = await bcrypt.hash(String(senha), 10);
  try {
    const { rows } = await pool.query(
      `INSERT INTO gestores (nome, email, senha_hash, is_admin, setores, pode_editar_dias)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, nome, email, is_admin, setores, pode_editar_dias, ativo`,
      [nome.toUpperCase(), email, senha_hash, !!is_admin, limparSetores(setores), !!pode_editar_dias]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ erro: "Já existe um usuário com esse email." });
    throw e;
  }
}));

// edita só o que vier no corpo: nome, email, perfil, setores, senha nova, bloqueio
app.patch("/api/gestores/:id", autenticar, exigirAdmin, ah(async (req, res) => {
  const b = req.body || {};
  const sets = [], valores = [];
  const mudar = (campo, v) => { valores.push(v); sets.push(`${campo} = $${valores.length}`); };
  if (b.nome !== undefined) {
    const nome = String(b.nome || "").trim();
    if (!nome) return res.status(400).json({ erro: "Informe o nome." });
    mudar("nome", nome.toUpperCase());
  }
  if (b.email !== undefined) {
    const email = limparEmail(b.email);
    if (!emailValido(email)) return res.status(400).json({ erro: "Email inválido." });
    mudar("email", email);
  }
  if (b.senha) {
    if (String(b.senha).length < SENHA_MINIMA) return res.status(400).json({ erro: `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.` });
    mudar("senha_hash", await bcrypt.hash(String(b.senha), 10));
  }
  // ninguém tira o próprio acesso: assim sempre sobra um administrador
  const proprio = req.params.id === req.gestor.id;
  if (b.is_admin !== undefined) {
    if (proprio && !b.is_admin) return res.status(400).json({ erro: "Você não pode tirar o seu próprio acesso de administrador." });
    mudar("is_admin", !!b.is_admin);
  }
  if (b.ativo !== undefined) {
    if (proprio && !b.ativo) return res.status(400).json({ erro: "Você não pode bloquear o seu próprio usuário." });
    mudar("ativo", !!b.ativo);
  }
  if (b.pode_editar_dias !== undefined) mudar("pode_editar_dias", !!b.pode_editar_dias);
  if (b.setores !== undefined) mudar("setores", limparSetores(b.setores));
  if (!sets.length) return res.status(400).json({ erro: "Nada para alterar." });
  valores.push(req.params.id);
  try {
    const { rows } = await pool.query(
      `UPDATE gestores SET ${sets.join(", ")} WHERE id = $${valores.length} RETURNING id, nome, email, is_admin, setores, pode_editar_dias, ativo`,
      valores
    );
    if (!rows[0]) return res.status(404).json({ erro: "Usuário não encontrado." });
    res.json(rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ erro: "Já existe um usuário com esse email." });
    throw e;
  }
}));

app.patch("/api/gestores/:id/setores", autenticar, exigirAdmin, ah(async (req, res) => {
  const { setores } = req.body || {};
  const { rows } = await pool.query(
    "UPDATE gestores SET setores = $1 WHERE id = $2 RETURNING id, nome, email, is_admin, setores",
    [setores || [], req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ erro: "Gestor não encontrado." });
  res.json(rows[0]);
}));

// --------------------------------------------------------- colaboradores
app.get("/api/colaboradores", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM colaboradores ORDER BY setor, cargo, nome");
  res.json(rows.map((c) => ({ ...c, precisaConfiguracao: precisaConfiguracao(c) })));
}));

app.post("/api/colaboradores", autenticar, ah(async (req, res) => {
  const { nome, setor, cargo, regime, grupo, grupo_ref, ciclo_inicio, coren } = req.body || {};
  if (!nome || !setor || !cargo || !regime) return res.status(400).json({ erro: "Nome, setor, cargo e regime são obrigatórios." });
  const setorU = setor.toUpperCase();
  if (!podeEditarSetor(req.gestor, setorU)) return res.status(403).json({ erro: `Você não é responsável por ${setorU}.` });
  if (!Object.hasOwn(REGIMES, regime) || REGIMES_FORA_DE_USO.includes(regime)) return res.status(400).json({ erro: "Regime inválido." });
  const horario = limparHorario(req.body.horario_adm);
  if (horario === undefined) return res.status(400).json({ erro: ERRO_HORARIO });
  const { rows } = await pool.query(
    `INSERT INTO colaboradores (nome, setor, cargo, regime, grupo, grupo_ref, ciclo_inicio, coren, horario_adm, situacao)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'A') RETURNING *`,
    [nome.toUpperCase(), setorU, cargo.toUpperCase(), regime, grupo || null, grupo ? (grupo_ref || null) : null, ciclo_inicio || null,
     coren && String(coren).trim() ? String(coren).trim().toUpperCase() : null,
     temHorarioProprio(regime) ? horario : null]
  );
  res.status(201).json(rows[0]);
}));

// usado tanto para editar dados quanto para o gestor definir grupo (par/impar) / ciclo_inicio
app.patch("/api/colaboradores/:id", autenticar, ah(async (req, res) => {
  const { rows: existentes } = await pool.query("SELECT * FROM colaboradores WHERE id = $1", [req.params.id]);
  const atual = existentes[0];
  if (!atual) return res.status(404).json({ erro: "Colaborador não encontrado." });
  if (!podeEditarSetor(req.gestor, atual.setor)) return res.status(403).json({ erro: "Você não é responsável por este setor." });

  // troca de setor: quem pode editar o setor ATUAL pode transferir para qualquer setor
  if (req.body.setor !== undefined) {
    const novo = String(req.body.setor || "").trim().toUpperCase();
    if (!novo) return res.status(400).json({ erro: "Informe o novo setor." });
    req.body.setor = novo;
  }
  for (const [campo, rotulo] of [["nome", "o nome"], ["cargo", "o cargo"]]) {
    if (req.body[campo] === undefined) continue;
    const v = String(req.body[campo] || "").trim().toUpperCase();
    if (!v) return res.status(400).json({ erro: `Informe ${rotulo}.` });
    req.body[campo] = v;
  }
  if (req.body.regime !== undefined && !Object.hasOwn(REGIMES, req.body.regime)) return res.status(400).json({ erro: "Regime inválido." });
  if (req.body.regime !== atual.regime && REGIMES_FORA_DE_USO.includes(req.body.regime)) return res.status(400).json({ erro: "Este regime não é mais usado." });
  if (req.body.situacao !== undefined && !["A", "inativo"].includes(req.body.situacao)) return res.status(400).json({ erro: "Situação inválida." });
  if (req.body.ciclo_inicio === "") req.body.ciclo_inicio = null;
  if (req.body.horario_adm !== undefined) {
    req.body.horario_adm = limparHorario(req.body.horario_adm);
    if (req.body.horario_adm === undefined) return res.status(400).json({ erro: ERRO_HORARIO });
  }
  // a chapa liga a pessoa à planilha do RH: não pode repetir nem ser apagada
  if (req.body.chapa !== undefined) {
    const chapa = String(req.body.chapa || "").trim();
    if (!chapa && atual.chapa) return res.status(400).json({ erro: "A chapa não pode ficar vazia." });
    if (chapa) {
      const { rows: outros } = await pool.query("SELECT nome FROM colaboradores WHERE chapa = $1 AND id <> $2", [chapa, atual.id]);
      if (outros[0]) return res.status(409).json({ erro: `A chapa ${chapa} já é de ${outros[0].nome}.` });
    }
    req.body.chapa = chapa || null;
  }
  const campos = ["chapa", "nome", "setor", "cargo", "regime", "grupo", "grupo_ref", "ciclo_inicio", "situacao", "coren", "horario_adm"];
  const sets = [];
  const valores = [];
  campos.forEach((campo) => {
    if (req.body[campo] !== undefined) {
      let v = req.body[campo];
      if (campo === "coren") v = v && String(v).trim() ? String(v).trim().toUpperCase() : null;
      valores.push(v);
      sets.push(`${campo} = $${valores.length}`);
    }
  });
  if (sets.length === 0) return res.json(atual);
  valores.push(req.params.id);
  const { rows } = await pool.query(
    `UPDATE colaboradores SET ${sets.join(", ")}, atualizado_em = now() WHERE id = $${valores.length} RETURNING *`,
    valores
  );
  res.json(rows[0]);
}));

app.delete("/api/colaboradores/:id", autenticar, ah(async (req, res) => {
  const { rows: existentes } = await pool.query("SELECT setor FROM colaboradores WHERE id = $1", [req.params.id]);
  if (!existentes[0]) return res.status(404).end();
  if (!podeEditarSetor(req.gestor, existentes[0].setor)) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  const { rows: emUso } = await pool.query("SELECT 1 FROM alocacoes WHERE colaborador_id = $1 LIMIT 1", [req.params.id]);
  if (emUso[0]) return res.status(409).json({ erro: "Colaborador já alocado em uma escala — remova a alocação primeiro." });
  await pool.query("DELETE FROM colaboradores WHERE id = $1", [req.params.id]);
  res.status(204).end();
}));

// Importação em massa — mapeada às colunas reais do export de RH. Só admin importa
// (é a base mestra da unidade inteira, não de um setor só). Faz upsert por "chapa":
// reenviar o arquivo atualiza quem já existe (setor/cargo/regime/situação) sem
// apagar grupo/ciclo_inicio já configurados pelo gestor.
app.post("/api/colaboradores/importar", autenticar, exigirAdmin, upload.single("arquivo"), ah(async (req, res) => {
  if (!req.file) return res.status(400).json({ erro: "Envie o arquivo no campo 'arquivo'." });
  let parsed;
  try {
    parsed = parsePlanilha(req.file.buffer);
  } catch (e) {
    return res.status(400).json({ erro: "Não foi possível ler o arquivo. Confirme que é o export do RH em .xlsx." });
  }

  let novos = 0, atualizados = 0, inativados = 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const r of parsed.registros) {
      const situacaoNormalizada = r.situacao === "A" ? "A" : "inativo";
      if (r.chapa) {
        const { rows: existentes } = await client.query("SELECT id, situacao FROM colaboradores WHERE chapa = $1", [r.chapa]);
        if (existentes[0]) {
          await client.query(
            `UPDATE colaboradores SET nome=$1,
               setor = CASE WHEN setor_rh IS DISTINCT FROM $2 THEN $2 ELSE setor END, setor_rh=$2,
               cargo=$3, regime=$4, horario_texto=$5, situacao=$6,
               coren=COALESCE($8, coren), atualizado_em=now()
             WHERE id = $7`,
            [r.nome, r.setor, r.cargo, r.regime, r.horarioTexto, situacaoNormalizada, existentes[0].id, r.coren]
          );
          if (situacaoNormalizada !== "A" && existentes[0].situacao === "A") inativados++;
          else atualizados++;
          continue;
        }
      }
      if (situacaoNormalizada !== "A") continue; // não cria registro novo já inativo
      await client.query(
        `INSERT INTO colaboradores (chapa, nome, setor, setor_rh, cargo, regime, horario_texto, coren, situacao)
         VALUES ($1,$2,$3,$3,$4,$5,$6,$7,'A')`,
        [r.chapa, r.nome, r.setor, r.cargo, r.regime, r.horarioTexto, r.coren]
      );
      novos++;
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  res.json({ novos, atualizados, inativados, problemas: parsed.problemas, totalLinhas: parsed.registros.length });
}));

app.get("/api/setores", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT DISTINCT setor FROM colaboradores ORDER BY setor");
  res.json(rows.map((r) => r.setor));
}));

// -------------------------------------------------------------- escalas
function periodosSobrepoem(aIni, aFim, bIni, bFim) {
  return !(aFim < bIni || bFim < aIni);
}

// ciclo padrão da unidade: sempre do dia 21 ao dia 20 do mês seguinte (varia 28-31 dias conforme o mês)
function fimDoCiclo(inicio) {
  const [anoIni, mesIni] = inicio.split("-").map(Number);
  const fim = new Date(anoIni, mesIni, 20); // mesIni já é o mês seguinte (0-indexed = mês atual)
  return `${fim.getFullYear()}-${String(fim.getMonth() + 1).padStart(2, "0")}-${String(fim.getDate()).padStart(2, "0")}`;
}

// quem já está em alguma escala do período (não entra em outra): a tela Nova Escala avisa antes de gerar
app.get("/api/escalas/ocupados", autenticar, ah(async (req, res) => {
  const { inicio } = req.query;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio || "")) return res.status(400).json({ erro: "Informe o início (YYYY-MM-DD)." });
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (a.colaborador_id) a.colaborador_id, e.responsavel, e.nome, e.setor
       FROM alocacoes a JOIN escalas e ON e.id = a.escala_id
      WHERE e.inicio <= $2 AND e.fim >= $1 ORDER BY a.colaborador_id, e.criado_em`,
    [inicio, fimDoCiclo(inicio)]
  );
  res.json(rows);
}));

app.post("/api/escalas", autenticar, ah(async (req, res) => {
  const { setor, setores, inicio, responsavel, excluidos } = req.body || {};
  const nome = limparNomeEscala((req.body || {}).nome);
  const titulo = limparNomeEscala((req.body || {}).titulo);
  if (nome && nome.length > NOME_ESCALA_MAX) return res.status(400).json({ erro: `O nome da escala pode ter até ${NOME_ESCALA_MAX} letras.` });
  if (titulo && titulo.length > NOME_ESCALA_MAX) return res.status(400).json({ erro: `O título da escala pode ter até ${NOME_ESCALA_MAX} letras.` });
  // aceita vários setores (escala única juntando todos) ou o campo antigo "setor"
  const listaSetores = [...new Set((Array.isArray(setores) && setores.length ? setores : setor ? [setor] : [])
    .map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
  if (listaSetores.length === 0 || !inicio || !responsavel) return res.status(400).json({ erro: "Setor(es), início e responsável são obrigatórios." });
  const semPermissao = listaSetores.filter((s) => !podeEditarSetor(req.gestor, s));
  if (semPermissao.length) return res.status(403).json({ erro: `Você não é responsável por: ${semPermissao.join(", ")}.` });
  const fimISO = fimDoCiclo(inicio);

  const { rows: doSetor } = await pool.query("SELECT * FROM colaboradores WHERE setor = ANY($1) AND situacao = 'A'", [listaSetores]);
  const excluidosSet = new Set(excluidos || []);

  const { rows: alocadosAntes } = await pool.query(
    `SELECT a.colaborador_id, e.inicio, e.fim FROM alocacoes a JOIN escalas e ON e.id = a.escala_id`
  );
  const indisponiveis = new Set(
    alocadosAntes
      .filter((a) => periodosSobrepoem(a.inicio, a.fim, inicio, fimISO))
      .map((a) => a.colaborador_id)
  );

  const incluidos = doSetor.filter((c) => !excluidosSet.has(c.id) && !indisponiveis.has(c.id) && !precisaConfiguracao(c));
  const pendentesConfiguracao = doSetor.filter((c) => !excluidosSet.has(c.id) && !indisponiveis.has(c.id) && precisaConfiguracao(c));

  if (incluidos.length === 0) {
    return res.status(400).json({ erro: "Nenhum colaborador disponível e configurado para entrar nesta escala.", pendentesConfiguracao });
  }

  // só entram na escala os setores que têm alguém nela: o botão do setor sempre abre uma escala em que ele aparece
  const setoresIncluidos = listaSetores.filter((s) => incluidos.some((c) => c.setor === s));
  const setorU = setoresIncluidos.join(" / "); // rótulo usado na tela e no PDF

  let nova;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: escRows } = await client.query(
      `INSERT INTO escalas (setor, setores, inicio, fim, responsavel, criado_por, nome, titulo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [setorU, setoresIncluidos, inicio, fimISO, responsavel.trim().toUpperCase(), req.gestor.id, nome, titulo]
    );
    const escala = escRows[0];
    for (const c of incluidos) {
      await client.query("INSERT INTO alocacoes (escala_id, colaborador_id) VALUES ($1,$2)", [escala.id, c.id]);
    }
    await client.query("COMMIT");
    nova = escala;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  // a escala já está gravada: se a ordem não puder ser repetida, ela só sai na ordem padrão
  await repetirOrdemAnterior(nova).catch((e) => console.error("Ordem da escala anterior:", e));
  res.status(201).json({ escala: nova, incluidos: incluidos.length, pendentesConfiguracao });
}));

async function gravarOrdem(alocacaoIds) {
  await pool.query(
    "UPDATE alocacoes a SET ordem = u.pos FROM unnest($1::uuid[]) WITH ORDINALITY AS u(id, pos) WHERE a.id = u.id",
    [alocacaoIds]
  );
}

// a escala nova repete, em cada setor, a ordem de exibição da escala anterior dele
async function repetirOrdemAnterior(escala) {
  const { rows } = await pool.query(
    `SELECT e.id, e.setores, x.ordenada FROM escalas e,
            LATERAL (SELECT EXISTS (SELECT 1 FROM alocacoes a WHERE a.escala_id = e.id AND a.ordem IS NOT NULL) AS ordenada) x
      WHERE e.id <> $1 AND e.setores && $2 AND e.inicio <= $3
      ORDER BY e.inicio DESC, x.ordenada DESC, e.criado_em DESC`,
    [escala.id, escala.setores, escala.inicio]
  );
  const fontes = {}, grades = {};
  for (const setor of escala.setores) {
    const anterior = rows.find((e) => e.setores.includes(setor));
    if (!anterior || !anterior.ordenada) continue;
    grades[anterior.id] = grades[anterior.id] || await montarGrade(anterior.id);
    fontes[setor] = { id: anterior.id, blocos: grades[anterior.id].blocos };
  }
  if (!Object.keys(fontes).length) return;
  await gravarOrdem(herdarOrdem((await montarGrade(escala.id)).blocos, fontes));
}

// ordem de exibição: { alocacoes: [ids na ordem desejada] } ou { alocacoes: null } para voltar à padrão.
// Qualquer usuário responsável pelos setores da escala pode definir; vale para todos que a abrirem e para o PDF.
app.put("/api/escalas/:id/ordem", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT setor, setores FROM escalas WHERE id = $1", [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: "Escala não encontrada." });
  if (!podeEditarEscala(req.gestor, rows[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  const ids = (req.body || {}).alocacoes;
  if (ids === null) {
    await pool.query("UPDATE alocacoes SET ordem = NULL WHERE escala_id = $1", [req.params.id]);
    return res.status(204).end();
  }
  if (!Array.isArray(ids)) return res.status(400).json({ erro: "Informe a ordem dos colaboradores." });
  const { rows: alocs } = await pool.query("SELECT id FROM alocacoes WHERE escala_id = $1", [req.params.id]);
  const enviados = new Set(ids);
  if (ids.length !== alocs.length || !alocs.every((a) => enviados.has(a.id))) {
    return res.status(409).json({ erro: "A lista de colaboradores desta escala mudou. Abra a escala de novo e refaça a ordem." });
  }
  await gravarOrdem(ids);
  res.status(204).end();
}));

app.get("/api/escalas", autenticar, ah(async (req, res) => {
  const { setor } = req.query;
  const { rows } = await pool.query(
    setor ? "SELECT * FROM escalas WHERE $1 = ANY(setores) ORDER BY inicio DESC, criado_em DESC" : "SELECT * FROM escalas ORDER BY inicio DESC, criado_em DESC",
    setor ? [setor.toUpperCase()] : []
  );
  res.json(rows);
}));

// edita uma escala já gerada, sem perder férias, dias mudados e ordem de quem continua nela.
// { nome, titulo, responsavel, incluir: [ids de colaboradores], remover: [ids de alocações],
//   horarios: { idDoColaborador: "08:00–17:00" ou null } } — só o que vier muda.
// O horário é do cadastro da pessoa (administrativo): vale em todas as escalas dela.
app.patch("/api/escalas/:id", autenticar, ah(async (req, res) => {
  const b = req.body || {};
  const lista = (v) => [...new Set((Array.isArray(v) ? v : []).map(String))];
  const incluir = lista(b.incluir), remover = lista(b.remover);
  const nome = limparNomeEscala(b.nome);
  const titulo = limparNomeEscala(b.titulo);
  const responsavel = String(b.responsavel || "").trim().toUpperCase();
  if (nome && nome.length > NOME_ESCALA_MAX) return res.status(400).json({ erro: `O nome da escala pode ter até ${NOME_ESCALA_MAX} letras.` });
  if (titulo && titulo.length > NOME_ESCALA_MAX) return res.status(400).json({ erro: `O título da escala pode ter até ${NOME_ESCALA_MAX} letras.` });
  if (b.responsavel !== undefined && !responsavel) return res.status(400).json({ erro: "Informe o responsável pelo setor." });
  const horarios = Object.entries(b.horarios || {}).map(([id, v]) => [id, limparHorario(v)]);
  if (horarios.some(([, v]) => v === undefined)) return res.status(400).json({ erro: ERRO_HORARIO });

  const recusar = (status, erro) => Object.assign(new Error(erro), { status });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM escalas WHERE id = $1 FOR UPDATE", [req.params.id]);
    const escala = rows[0];
    if (!escala) throw recusar(404, "Escala não encontrada.");
    if (!podeEditarEscala(req.gestor, escala)) throw recusar(403, "Você não é responsável por este setor.");
    let setores = setoresDaEscala(escala);

    if (incluir.length || remover.length) {
      const { rows: atuais } = await client.query(
        "SELECT a.id, a.colaborador_id, c.nome, c.setor FROM alocacoes a JOIN colaboradores c ON c.id = a.colaborador_id WHERE a.escala_id = $1",
        [escala.id]
      );
      const saem = atuais.filter((a) => remover.includes(a.id));
      const ficam = atuais.filter((a) => !remover.includes(a.id));
      if (saem.length !== remover.length || atuais.some((a) => incluir.includes(a.colaborador_id))) {
        throw recusar(409, "A lista de colaboradores desta escala mudou. Abra a escala de novo e refaça a edição.");
      }
      if (!ficam.length && !incluir.length) throw recusar(400, "A escala precisa ter pelo menos um colaborador.");
      for (const a of saem) {
        const protegidos = await diasProtegidos(req.gestor, a.id, escala.inicio, escala.fim);
        if (protegidos.length) throw recusar(403, `${a.nome}: ${erroDiasProtegidos(protegidos)}`);
      }

      const { rows: entram } = await client.query("SELECT * FROM colaboradores WHERE id::text = ANY($1)", [incluir]);
      if (entram.length !== incluir.length) throw recusar(404, "Colaborador não encontrado.");
      const { rows: ocupados } = await client.query(
        `SELECT a.colaborador_id, e.nome, e.responsavel FROM alocacoes a JOIN escalas e ON e.id = a.escala_id
          WHERE a.colaborador_id::text = ANY($1) AND e.inicio <= $3 AND e.fim >= $2`,
        [incluir, escala.inicio, escala.fim]
      );
      for (const c of entram) {
        if (!podeEditarSetor(req.gestor, c.setor)) throw recusar(403, `Você não é responsável por ${c.setor}.`);
        if (c.situacao !== "A") throw recusar(400, `${c.nome} está inativo.`);
        if (precisaConfiguracao(c)) throw recusar(400, `${c.nome}: defina Par/Ímpar ou o início do ciclo na aba Colaboradores.`);
        const outra = ocupados.find((o) => o.colaborador_id === c.id);
        if (outra) throw recusar(409, `${c.nome} já está na escala ${nomeDaEscala(outra)} neste período.`);
      }

      await client.query("DELETE FROM alocacoes WHERE id::text = ANY($1)", [remover]);
      for (const c of entram) await client.query("INSERT INTO alocacoes (escala_id, colaborador_id) VALUES ($1,$2)", [escala.id, c.id]);

      // sai o setor que perdeu a última pessoa; entra o setor de quem foi incluído
      const novos = entram.map((c) => c.setor);
      const vazio = (s) => saem.some((a) => a.setor === s) && !ficam.some((a) => a.setor === s) && !novos.includes(s);
      const restantes = [...new Set([...setores.filter((s) => !vazio(s)), ...novos])];
      if (restantes.length) setores = restantes;
    }

    for (const [id, horario] of horarios) {
      const { rows: [c] } = await client.query(
        "SELECT c.* FROM colaboradores c JOIN alocacoes a ON a.colaborador_id = c.id WHERE a.escala_id = $1 AND c.id::text = $2",
        [escala.id, id]
      );
      if (!c) throw recusar(409, "A lista de colaboradores desta escala mudou. Abra a escala de novo e refaça a edição.");
      if (!podeEditarSetor(req.gestor, c.setor)) throw recusar(403, `Você não é responsável por ${c.setor}, o setor atual de ${c.nome}.`);
      if (!temHorarioProprio(c.regime)) throw recusar(400, `${c.nome} é de plantão: o horário já vem do regime.`);
      await client.query("UPDATE colaboradores SET horario_adm = $2, atualizado_em = now() WHERE id = $1", [c.id, horario]);
    }

    const { rows: salvas } = await client.query(
      "UPDATE escalas SET nome = $2, responsavel = $3, setores = $4, setor = $5, titulo = $6 WHERE id = $1 RETURNING *",
      [escala.id, b.nome !== undefined ? nome : escala.nome, responsavel || escala.responsavel, setores, setores.join(" / "),
        b.titulo !== undefined ? titulo : escala.titulo]
    );
    await client.query("COMMIT");
    res.json(salvas[0]);
  } catch (e) {
    await client.query("ROLLBACK");
    if (!e.status) throw e;
    res.status(e.status).json({ erro: e.message });
  } finally {
    client.release();
  }
}));

app.delete("/api/escalas/:id", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT setor, setores FROM escalas WHERE id = $1", [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: "Escala não encontrada." });
  if (!podeEditarEscala(req.gestor, rows[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  await pool.query("DELETE FROM escalas WHERE id = $1", [req.params.id]);
  res.status(204).end();
}));

// grade pronta: dias x colaboradores, já com os códigos calculados
async function montarGrade(escalaId) {
  const { rows: escRows } = await pool.query("SELECT * FROM escalas WHERE id = $1", [escalaId]);
  const escala = escRows[0];
  if (!escala) return null;

  const { rows: alocacoes } = await pool.query(
    `SELECT a.id AS alocacao_id, a.ordem AS ordem_exibicao, c.* FROM alocacoes a JOIN colaboradores c ON c.id = a.colaborador_id WHERE a.escala_id = $1
     ORDER BY c.setor, c.cargo, c.regime, c.nome`,
    [escala.id]
  );
  const { rows: overrides } = await pool.query(
    `SELECT o.* FROM overrides o JOIN alocacoes a ON a.id = o.alocacao_id WHERE a.escala_id = $1`,
    [escala.id]
  );
  const overrideMap = {};
  overrides.forEach((o) => { overrideMap[`${o.alocacao_id}|${o.dia}`] = o; });

  const dias = [];
  const inicio = new Date(escala.inicio + "T00:00:00");
  const fimData = new Date(escala.fim + "T00:00:00");
  const nDias = Math.round((fimData - inicio) / 86400000) + 1;
  for (let i = 0; i < nDias; i++) {
    const d = new Date(inicio);
    d.setDate(d.getDate() + i);
    dias.push(d.toISOString().slice(0, 10));
  }

  const linhas = alocacoes.map((a) => ({
    alocacaoId: a.alocacao_id,
    ordem: a.ordem_exibicao, // não é a.ordem: no banco em uso, colaboradores tem uma coluna "ordem" antiga
    colaborador: {
      id: a.id, nome: a.nome, setor: a.setor, cargo: a.cargo, regime: a.regime, coren: a.coren || null,
      horario: temHorarioProprio(a.regime) ? a.horario_adm : null, // os plantões têm o horário do regime
      // par/ímpar relativo ao mês de início DESTA escala (inverte após mês de 31 dias)
      grupo: REGIMES[a.regime] && REGIMES[a.regime].tipo === "paridade" ? grupoNaEscala(a, escala.inicio) : a.grupo,
    },
    dias: dias.map((dia) => codigoDoDia(a, dia, (overrideMap[`${a.alocacao_id}|${dia}`] || {}).codigo)),
    // só os dias mudados à mão: o que a escala calculava, quem mudou e quando
    manuais: Object.fromEntries(dias.filter((dia) => overrideMap[`${a.alocacao_id}|${dia}`]).map((dia) => {
      const o = overrideMap[`${a.alocacao_id}|${dia}`];
      return [dia, { automatico: codigoDoDia(a, dia), por: o.alterado_por, em: o.alterado_em }];
    })),
  }));

  const blocos = montarBlocos(linhas);
  const ordemDefinida = linhas.some((l) => l.ordem !== null);
  return { escala, dias, linhas: ordemDefinida ? blocos.flatMap((b) => b.linhas) : linhas, blocos, ordemDefinida, legenda: LEGENDA };
}

app.get("/api/escalas/:id/grade", autenticar, ah(async (req, res) => {
  const grade = await montarGrade(req.params.id);
  if (!grade) return res.status(404).json({ erro: "Escala não encontrada." });
  // para a tela "Ordem de exibição" bastam os blocos com os ids: os dados das pessoas já vão em linhas
  res.json({ ...grade, blocos: grade.blocos.map((b) => ({ titulo: b.titulo, cargo: b.cargo, alocacoes: b.linhas.map((l) => l.alocacaoId) })) });
}));

app.get("/api/escalas/:id/pdf", autenticar, ah(async (req, res) => {
  const grade = await montarGrade(req.params.id);
  if (!grade) return res.status(404).json({ erro: "Escala não encontrada." });
  res.setHeader("Content-Type", "application/pdf");
  const nomeArq = (grade.escala.nome || (setoresDaEscala(grade.escala).length > 1 ? grade.escala.responsavel : grade.escala.setor)).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-");
  res.setHeader("Content-Disposition", `inline; filename="escala-${nomeArq}-${grade.escala.inicio}.pdf"`);
  gerarPdfEscala(grade, res);
}));

app.put("/api/alocacoes/:id/override", autenticar, ah(async (req, res) => {
  const { dia, codigo } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || "")) return res.status(400).json({ erro: "Informe o dia (YYYY-MM-DD)." });
  if (codigo && !CODIGOS_DIA.includes(codigo)) return res.status(400).json({ erro: "Código inválido." });
  const { rows: aloc } = await pool.query(
    `SELECT a.id, e.setor, e.setores, e.inicio, e.fim FROM alocacoes a JOIN escalas e ON e.id = a.escala_id WHERE a.id = $1`,
    [req.params.id]
  );
  if (!aloc[0]) return res.status(404).json({ erro: "Alocação não encontrada." });
  if (!podeEditarEscala(req.gestor, aloc[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  if (dia < aloc[0].inicio || dia > aloc[0].fim) return res.status(400).json({ erro: "Este dia não faz parte da escala." });
  if (codigo && !CODIGOS_LIVRES.includes(codigo) && !podeEditarDias(req.gestor)) {
    return res.status(403).json({ erro: "Você não tem autorização para mudar os dias da escala. Peça ao administrador." });
  }
  const protegidos = await diasProtegidos(req.gestor, req.params.id, dia, dia);
  if (protegidos.length) return res.status(403).json({ erro: erroDiasProtegidos(protegidos) });

  if (!codigo) {
    await pool.query("DELETE FROM overrides WHERE alocacao_id = $1 AND dia = $2", [req.params.id, dia]);
    return res.status(204).end();
  }
  await pool.query(
    `INSERT INTO overrides (alocacao_id, dia, codigo, alterado_por, alterado_em) VALUES ($1,$2,$3,$4,now())
     ON CONFLICT (alocacao_id, dia) DO UPDATE SET codigo = EXCLUDED.codigo, alterado_por = EXCLUDED.alterado_por, alterado_em = EXCLUDED.alterado_em`,
    [req.params.id, dia, codigo, req.gestor.nome]
  );
  res.status(204).end();
}));

// vários dias de uma vez: { dias: { "YYYY-MM-DD": sigla ou null (volta ao automático) } }. Grava tudo ou nada.
app.put("/api/alocacoes/:id/dias", autenticar, ah(async (req, res) => {
  const mudancas = Object.entries((req.body || {}).dias || {});
  if (!mudancas.length || mudancas.length > 31) return res.status(400).json({ erro: "Informe os dias a mudar." });
  if (mudancas.some(([dia]) => !/^\d{4}-\d{2}-\d{2}$/.test(dia))) return res.status(400).json({ erro: "Informe os dias em YYYY-MM-DD." });
  if (mudancas.some(([, codigo]) => codigo !== null && !CODIGOS_DIA.includes(codigo))) return res.status(400).json({ erro: "Código inválido." });
  const { rows: aloc } = await pool.query(
    `SELECT a.id, e.setor, e.setores, e.inicio, e.fim FROM alocacoes a JOIN escalas e ON e.id = a.escala_id WHERE a.id = $1`,
    [req.params.id]
  );
  if (!aloc[0]) return res.status(404).json({ erro: "Alocação não encontrada." });
  if (!podeEditarEscala(req.gestor, aloc[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  const datas = mudancas.map(([dia]) => dia).sort();
  if (datas[0] < aloc[0].inicio || datas[datas.length - 1] > aloc[0].fim) return res.status(400).json({ erro: "O período não cabe nesta escala." });
  if (!podeEditarDias(req.gestor) && mudancas.some(([, codigo]) => codigo && !CODIGOS_LIVRES.includes(codigo))) {
    return res.status(403).json({ erro: "Você não tem autorização para mudar os dias da escala. Peça ao administrador." });
  }
  const protegidos = (await diasProtegidos(req.gestor, req.params.id, datas[0], datas[datas.length - 1])).filter((d) => datas.includes(d));
  if (protegidos.length) return res.status(403).json({ erro: erroDiasProtegidos(protegidos) });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM overrides WHERE alocacao_id = $1 AND dia = ANY($2::date[])", [req.params.id, datas]);
    for (const [dia, codigo] of mudancas) {
      if (!codigo) continue;
      await client.query("INSERT INTO overrides (alocacao_id, dia, codigo, alterado_por, alterado_em) VALUES ($1,$2,$3,$4,now())", [req.params.id, dia, codigo, req.gestor.nome]);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  res.status(204).end();
}));

app.get("/api/health", (req, res) => res.json({ ok: true }));

// UPA Jurunas: Controle de Escala em /jurunas (dados próprios em cde_docs; não mexe na Terra Firme)
const { initCde, registrarCde } = require("./cde");
registrarCde(app, { ah, JWT_SECRET });

// qualquer rota que não seja /api/* devolve o frontend (single-page app)
app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));

// qualquer erro que escape das rotas cai aqui — nunca mais derruba o processo
app.use((err, req, res, next) => {
  console.error("Erro na rota", req.method, req.path, ":", err);
  if (res.headersSent) return next(err);
  res.status(500).json({ erro: "Erro interno do servidor." });
});

initSchema()
  .then(initCde)
  .then(async () => {
    // semeia o primeiro admin se ainda não existir nenhum gestor (login inicial)
    const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM gestores");
    if (rows[0].n === 0 && process.env.SEED_ADMIN_EMAIL && process.env.SEED_ADMIN_PASSWORD) {
      const senha_hash = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD, 10);
      await pool.query(
        "INSERT INTO gestores (nome, email, senha_hash, is_admin, setores) VALUES ($1,$2,$3,true,'{}')",
        [process.env.SEED_ADMIN_NOME || "ADMIN", process.env.SEED_ADMIN_EMAIL.toLowerCase(), senha_hash]
      );
      console.log("Admin inicial criado:", process.env.SEED_ADMIN_EMAIL);
    }
    // lista (mascarada) dos administradores, para conferir qual e-mail usar no login
    const { rows: adms } = await pool.query("SELECT email FROM gestores WHERE is_admin ORDER BY email");
    const mascara = (e) => e.replace(/^(.{3})[^@]*/, "$1***");
    console.log("Administradores (e-mail de login):", adms.map((a) => mascara(a.email)).join(", ") || "nenhum");
    const { rows: fora } = await pool.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE situacao = 'A')::int AS ativos FROM colaboradores WHERE regime = ANY($1)", [REGIMES_FORA_DE_USO]);
    console.log(`Colaboradores em regime fora de uso (parcial): ${fora[0].n}, ativos: ${fora[0].ativos}`);
    // redefinição de senha pelo próprio dono do sistema: ele cria no Railway as variáveis
    // REDEFINIR_SENHA_EMAIL e REDEFINIR_SENHA; o servidor aplica ao iniciar e depois ele apaga as duas.
    if (process.env.REDEFINIR_SENHA_EMAIL && process.env.REDEFINIR_SENHA) {
      const email = process.env.REDEFINIR_SENHA_EMAIL.trim().toLowerCase();
      const senha_hash = await bcrypt.hash(process.env.REDEFINIR_SENHA, 10);
      const r = await pool.query("UPDATE gestores SET senha_hash = $1 WHERE email = $2", [senha_hash, email]);
      console.log(r.rowCount ? `Senha redefinida para ${mascara(email)}. Apague as variáveis REDEFINIR_SENHA_EMAIL e REDEFINIR_SENHA no Railway.` : `Redefinição de senha: nenhum gestor com o e-mail ${mascara(email)}.`);
    }
    app.listen(PORT, () => console.log(`API no ar na porta ${PORT}`));
  })
  .catch((e) => {
    console.error("Falha ao iniciar (schema/DB):", e);
    process.exit(1);
  });
