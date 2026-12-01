const path = require("path");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { pool, initSchema } = require("./db");
const { parsePlanilha } = require("./importer");
const { REGIMES, GRUPOS_48, precisaConfiguracao, grupoNaEscala } = require("./regimes");
const { UNIDADE_PADRAO, listaDias, carregarUnidade, carregarOcorrencias, carregarTrocas, calcularLinha, montarPainel } = require("./calculo");
const { registrarTrocas } = require("./trocas");
const { gerarPdfEscala } = require("./pdf");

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

function textoOuNull(v) {
  return v !== undefined && v !== null && String(v).trim() ? String(v).trim().toUpperCase() : null;
}
async function matriculaEmUso(unidade, matricula, ignorarId) {
  const { rows } = await pool.query(
    "SELECT 1 FROM colaboradores WHERE unidade = $1 AND matricula = $2 AND ($3::uuid IS NULL OR id <> $3) LIMIT 1",
    [unidade, matricula, ignorarId || null]
  );
  return !!rows[0];
}

const JWT_SECRET = process.env.JWT_SECRET || "troque-este-segredo-em-producao";
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------- auth
function assinar(gestor) {
  return jwt.sign(
    { id: gestor.id, nome: gestor.nome, is_admin: gestor.is_admin, setores: gestor.setores, unidade: gestor.unidade || UNIDADE_PADRAO },
    JWT_SECRET,
    { expiresIn: "12h" }
  );
}
function autenticar(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ erro: "Não autenticado." });
  try {
    req.gestor = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ erro: "Sessão inválida ou expirada." });
  }
}
// escala com vários setores: só edita quem é responsável por TODOS eles (ou admin)
function setoresDaEscala(escala) {
  return escala.setores && escala.setores.length ? escala.setores : [escala.setor];
}
// unidade do gestor (tokens antigos, emitidos antes da integração, não traziam unidade)
function unidadeDoGestor(gestor) {
  return gestor.unidade || UNIDADE_PADRAO;
}
// admin escolhe a unidade (?unidade=); gestor comum sempre trabalha na própria
function unidadeDaRequisicao(req) {
  if (!req.gestor.is_admin) return unidadeDoGestor(req.gestor);
  const u = (req.query && req.query.unidade) || (req.body && req.body.unidade);
  return u ? String(u).toUpperCase() : UNIDADE_PADRAO;
}
function podeEditarEscala(gestor, escala) {
  if (gestor.is_admin) return true;
  if ((escala.unidade || UNIDADE_PADRAO) !== unidadeDoGestor(gestor)) return false;
  return setoresDaEscala(escala).every((s) => gestor.setores.includes(s));
}
function podeEditarSetor(gestor, setor, unidade) {
  if (gestor.is_admin) return true;
  if ((unidade || UNIDADE_PADRAO) !== unidadeDoGestor(gestor)) return false;
  return gestor.setores.includes(setor);
}
function exigirAdmin(req, res, next) {
  if (!req.gestor.is_admin) return res.status(403).json({ erro: "Somente administradores." });
  next();
}

app.post("/api/auth/login", ah(async (req, res) => {
  const { email, senha } = req.body || {};
  if (!email || !senha) return res.status(400).json({ erro: "Informe email e senha." });
  const { rows } = await pool.query("SELECT * FROM gestores WHERE email = $1", [String(email).toLowerCase()]);
  const gestor = rows[0];
  if (!gestor || !(await bcrypt.compare(senha, gestor.senha_hash))) {
    return res.status(401).json({ erro: "Email ou senha incorretos." });
  }
  res.json({ token: assinar(gestor), gestor: { id: gestor.id, nome: gestor.nome, is_admin: gestor.is_admin, setores: gestor.setores, unidade: gestor.unidade || UNIDADE_PADRAO } });
}));

app.get("/api/me", autenticar, (req, res) => res.json(req.gestor));

// ------------------------------------------------------------ gestores
// lança (ou remove) um código — ex.: FE (férias) — em todos os dias de um período, de uma vez
app.put("/api/alocacoes/:id/periodo", autenticar, ah(async (req, res) => {
  const { inicio, fim, codigo } = req.body || {};
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(inicio || "") || !iso.test(fim || "")) return res.status(400).json({ erro: "Informe início e fim (YYYY-MM-DD)." });
  if (fim < inicio) return res.status(400).json({ erro: "A data final deve ser igual ou posterior à inicial." });
  if (codigo && !["FE", "FF"].includes(codigo)) return res.status(400).json({ erro: "Código inválido." });
  const { rows: aloc } = await pool.query(
    `SELECT a.id, e.setor, e.setores, e.inicio, e.fim, e.unidade FROM alocacoes a JOIN escalas e ON e.id = a.escala_id WHERE a.id = $1`,
    [req.params.id]
  );
  if (!aloc[0]) return res.status(404).json({ erro: "Alocação não encontrada." });
  if (!podeEditarEscala(req.gestor, aloc[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });

  // limita o período às datas desta escala (21 a 20)
  const de = inicio < aloc[0].inicio ? aloc[0].inicio : inicio;
  const ate = fim > aloc[0].fim ? aloc[0].fim : fim;
  if (ate < de) return res.status(400).json({ erro: "O período informado não cai dentro desta escala." });

  if (!codigo) {
    await pool.query("DELETE FROM overrides WHERE alocacao_id = $1 AND dia BETWEEN $2 AND $3 AND codigo = 'FE'", [req.params.id, de, ate]);
  } else {
    await pool.query(
      `INSERT INTO overrides (alocacao_id, dia, codigo)
       SELECT $1, d::date, $4 FROM generate_series($2::date, $3::date, interval '1 day') AS d
       ON CONFLICT (alocacao_id, dia) DO UPDATE SET codigo = EXCLUDED.codigo`,
      [req.params.id, de, ate, codigo]
    );
  }
  res.json({ inicio: de, fim: ate });
}));
app.get("/api/gestores", autenticar, exigirAdmin, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT id, nome, email, is_admin, setores, unidade, criado_em FROM gestores ORDER BY unidade, nome");
  res.json(rows);
}));

app.post("/api/gestores", autenticar, exigirAdmin, ah(async (req, res) => {
  const { nome, email, senha, setores, is_admin, unidade } = req.body || {};
  if (!nome || !email || !senha) return res.status(400).json({ erro: "Nome, email e senha são obrigatórios." });
  const senha_hash = await bcrypt.hash(senha, 10);
  try {
    const { rows } = await pool.query(
      `INSERT INTO gestores (nome, email, senha_hash, is_admin, setores, unidade)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, nome, email, is_admin, setores, unidade`,
      [nome.toUpperCase(), String(email).toLowerCase(), senha_hash, !!is_admin, setores || [], unidade ? String(unidade).toUpperCase() : UNIDADE_PADRAO]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ erro: "Já existe um gestor com esse email." });
    throw e;
  }
}));

app.patch("/api/gestores/:id/setores", autenticar, exigirAdmin, ah(async (req, res) => {
  const { setores } = req.body || {};
  const { rows } = await pool.query(
    "UPDATE gestores SET setores = $1 WHERE id = $2 RETURNING id, nome, email, is_admin, setores, unidade",
    [setores || [], req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ erro: "Gestor não encontrado." });
  res.json(rows[0]);
}));

// muda a unidade de um gestor (os setores marcados são zerados: eram da outra unidade)
app.patch("/api/gestores/:id/unidade", autenticar, exigirAdmin, ah(async (req, res) => {
  const unidade = String((req.body || {}).unidade || "").toUpperCase();
  const { rows: u } = await pool.query("SELECT 1 FROM unidades WHERE id = $1", [unidade]);
  if (!u[0]) return res.status(400).json({ erro: "Unidade inválida." });
  const { rows } = await pool.query(
    "UPDATE gestores SET unidade = $1, setores = CASE WHEN unidade = $1 THEN setores ELSE '{}' END WHERE id = $2 RETURNING id, nome, email, is_admin, setores, unidade",
    [unidade, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ erro: "Gestor não encontrado." });
  res.json(rows[0]);
}));

// --------------------------------------------------------- colaboradores
app.get("/api/colaboradores", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM colaboradores WHERE unidade = $1 ORDER BY setor, ordem NULLS LAST, cargo, nome", [unidadeDaRequisicao(req)]);
  res.json(rows.map((c) => ({ ...c, precisaConfiguracao: precisaConfiguracao(c) })));
}));

app.post("/api/colaboradores", autenticar, ah(async (req, res) => {
  const { nome, setor, cargo, regime, grupo, grupo_ref, ciclo_inicio, coren, matricula, supervisor, horario_proprio, ordem, fim_experiencia, medida_disciplinar } = req.body || {};
  if (!nome || !setor || !cargo || !regime) return res.status(400).json({ erro: "Nome, setor, cargo e regime são obrigatórios." });
  const setorU = setor.toUpperCase();
  const unidade = unidadeDaRequisicao(req);
  if (!podeEditarSetor(req.gestor, setorU, unidade)) return res.status(403).json({ erro: `Você não é responsável por ${setorU}.` });
  if (!REGIMES[regime]) return res.status(400).json({ erro: "Regime inválido." });
  const mat = textoOuNull(matricula);
  if (mat && (await matriculaEmUso(unidade, mat))) return res.status(409).json({ erro: `A matrícula ${mat} já está cadastrada nesta unidade.` });
  const { rows } = await pool.query(
    `INSERT INTO colaboradores (nome, setor, cargo, regime, grupo, grupo_ref, ciclo_inicio, coren, situacao, unidade,
       matricula, supervisor, horario_proprio, ordem, fim_experiencia, medida_disciplinar)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'A',$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [nome.toUpperCase(), setorU, cargo.toUpperCase(), regime, grupo || null,
     grupo && !GRUPOS_48.includes(grupo) ? (grupo_ref || null) : null, ciclo_inicio || null,
     textoOuNull(coren), unidade, mat, textoOuNull(supervisor), textoOuNull(horario_proprio),
     ordem === undefined || ordem === "" || ordem === null ? null : Number(ordem), fim_experiencia || null, medida_disciplinar || null]
  );
  res.status(201).json(rows[0]);
}));

// usado tanto para editar dados quanto para o gestor definir grupo (par/impar) / ciclo_inicio
app.patch("/api/colaboradores/:id", autenticar, ah(async (req, res) => {
  const { rows: existentes } = await pool.query("SELECT * FROM colaboradores WHERE id = $1", [req.params.id]);
  const atual = existentes[0];
  if (!atual) return res.status(404).json({ erro: "Colaborador não encontrado." });
  if (!podeEditarSetor(req.gestor, atual.setor, atual.unidade)) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  if (req.body.matricula !== undefined) {
    req.body.matricula = textoOuNull(req.body.matricula);
    if (req.body.matricula && (await matriculaEmUso(atual.unidade, req.body.matricula, atual.id))) {
      return res.status(409).json({ erro: `A matrícula ${req.body.matricula} já está cadastrada nesta unidade.` });
    }
  }

  // troca de setor: quem pode editar o setor ATUAL pode transferir para qualquer setor
  if (req.body.setor !== undefined) {
    const novo = String(req.body.setor || "").trim().toUpperCase();
    if (!novo) return res.status(400).json({ erro: "Informe o novo setor." });
    req.body.setor = novo;
  }
  const campos = ["nome", "setor", "cargo", "regime", "grupo", "grupo_ref", "ciclo_inicio", "situacao", "coren",
    "matricula", "supervisor", "horario_proprio", "ordem", "fim_experiencia", "medida_disciplinar"];
  if (req.body.regime !== undefined && !REGIMES[req.body.regime]) return res.status(400).json({ erro: "Regime inválido." });
  const sets = [];
  const valores = [];
  campos.forEach((campo) => {
    if (req.body[campo] !== undefined) {
      let v = req.body[campo];
      if (["coren", "supervisor", "horario_proprio"].includes(campo)) v = textoOuNull(v);
      if (["fim_experiencia", "medida_disciplinar", "ciclo_inicio", "grupo_ref"].includes(campo)) v = v || null;
      if (campo === "ordem") v = v === "" || v === null ? null : Number(v);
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
  const { rows: existentes } = await pool.query("SELECT setor, unidade FROM colaboradores WHERE id = $1", [req.params.id]);
  if (!existentes[0]) return res.status(404).end();
  if (!podeEditarSetor(req.gestor, existentes[0].setor, existentes[0].unidade)) return res.status(403).json({ erro: "Você não é responsável por este setor." });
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
  const unidade = unidadeDaRequisicao(req);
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
        `INSERT INTO colaboradores (chapa, nome, setor, setor_rh, cargo, regime, horario_texto, coren, situacao, unidade)
         VALUES ($1,$2,$3,$3,$4,$5,$6,$7,'A',$8)`,
        [r.chapa, r.nome, r.setor, r.cargo, r.regime, r.horarioTexto, r.coren, unidade]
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
  const unidade = unidadeDaRequisicao(req);
  const { rows } = await pool.query(
    `SELECT setor FROM colaboradores WHERE unidade = $1 UNION SELECT setor FROM unidade_setores WHERE unidade = $1 ORDER BY setor`,
    [unidade]
  );
  res.json(rows.map((r) => r.setor));
}));

// -------------------------------------------------------------- escalas
function periodosSobrepoem(aIni, aFim, bIni, bFim) {
  return !(aFim < bIni || bFim < aIni);
}

app.post("/api/escalas", autenticar, ah(async (req, res) => {
  const { setor, setores, inicio, responsavel, excluidos } = req.body || {};
  // aceita vários setores (escala única juntando todos) ou o campo antigo "setor"
  const listaSetores = [...new Set((Array.isArray(setores) && setores.length ? setores : setor ? [setor] : [])
    .map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
  if (listaSetores.length === 0 || !inicio || !responsavel) return res.status(400).json({ erro: "Setor(es), início e responsável são obrigatórios." });
  const unidade = unidadeDaRequisicao(req);
  const semPermissao = listaSetores.filter((s) => !podeEditarSetor(req.gestor, s, unidade));
  if (semPermissao.length) return res.status(403).json({ erro: `Você não é responsável por: ${semPermissao.join(", ")}.` });
  const setorU = listaSetores.join(" / "); // rótulo usado na tela e no PDF

  // ciclo padrão da unidade: sempre do dia 21 ao dia 20 do mês seguinte (varia 28-31 dias conforme o mês)
  const [anoIni, mesIni] = inicio.split("-").map(Number);
  const fim = new Date(anoIni, mesIni, 20); // mesIni já é o mês seguinte (0-indexed = mês atual)
  const fimISO = `${fim.getFullYear()}-${String(fim.getMonth() + 1).padStart(2, "0")}-${String(fim.getDate()).padStart(2, "0")}`;

  const { rows: doSetor } = await pool.query("SELECT * FROM colaboradores WHERE setor = ANY($1) AND situacao = 'A' AND unidade = $2", [listaSetores, unidade]);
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

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: escRows } = await client.query(
      `INSERT INTO escalas (setor, setores, inicio, fim, responsavel, criado_por, unidade) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [setorU, listaSetores, inicio, fimISO, responsavel.toUpperCase(), req.gestor.id, unidade]
    );
    const escala = escRows[0];
    for (const c of incluidos) {
      await client.query("INSERT INTO alocacoes (escala_id, colaborador_id) VALUES ($1,$2)", [escala.id, c.id]);
    }
    await client.query("COMMIT");
    res.status(201).json({ escala, incluidos: incluidos.length, pendentesConfiguracao });
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}));

app.get("/api/escalas", autenticar, ah(async (req, res) => {
  const { setor } = req.query;
  const unidade = unidadeDaRequisicao(req);
  const { rows } = await pool.query(
    setor ? "SELECT * FROM escalas WHERE unidade = $2 AND $1 = ANY(setores) ORDER BY inicio DESC" : "SELECT * FROM escalas WHERE unidade = $1 ORDER BY inicio DESC",
    setor ? [setor.toUpperCase(), unidade] : [unidade]
  );
  res.json(rows);
}));

app.delete("/api/escalas/:id", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT setor, setores, unidade FROM escalas WHERE id = $1", [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: "Escala não encontrada." });
  if (!podeEditarEscala(req.gestor, rows[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  await pool.query("DELETE FROM escalas WHERE id = $1", [req.params.id]);
  res.status(204).end();
}));

// grade pronta: dias x colaboradores, já com os códigos calculados
// (regra do regime → feriado (FF) → ocorrências → ajustes feitos na própria grade)
async function montarGrade(escalaId) {
  const { rows: escRows } = await pool.query("SELECT * FROM escalas WHERE id = $1", [escalaId]);
  const escala = escRows[0];
  if (!escala) return null;
  const base = await carregarUnidade(escala.unidade);

  const { rows: alocacoes } = await pool.query(
    `SELECT a.id AS alocacao_id, c.* FROM alocacoes a JOIN colaboradores c ON c.id = a.colaborador_id WHERE a.escala_id = $1
     ORDER BY c.setor, c.cargo, c.regime, c.ordem NULLS LAST, c.nome`,
    [escala.id]
  );
  const { rows: overrides } = await pool.query(
    `SELECT o.* FROM overrides o JOIN alocacoes a ON a.id = o.alocacao_id WHERE a.escala_id = $1`,
    [escala.id]
  );
  const overrideMap = {};
  overrides.forEach((o) => { (overrideMap[o.alocacao_id] = overrideMap[o.alocacao_id] || {})[o.dia] = o.codigo; });

  const dias = listaDias(escala.inicio, escala.fim);
  const ocorr = await carregarOcorrencias(alocacoes.map((a) => a.id), escala.inicio, escala.fim);
  const trocasMap = await carregarTrocas(alocacoes.map((a) => a.id), escala.inicio, escala.fim);

  const linhas = alocacoes.map((a) => {
    const l = calcularLinha(a, dias, base, ocorr[a.id], overrideMap[a.alocacao_id], trocasMap[a.id]);
    const tipo = REGIMES[a.regime] && REGIMES[a.regime].tipo;
    return {
      alocacaoId: a.alocacao_id,
      colaborador: {
        id: a.id, nome: a.nome, setor: a.setor, cargo: a.cargo, regime: a.regime, coren: a.coren || null,
        matricula: a.matricula || a.chapa || null, supervisor: a.supervisor || null, horario_proprio: a.horario_proprio || null,
        // par/ímpar relativo ao mês de início DESTA escala (inverte após mês de 31 dias, na regra contínua)
        grupo: tipo === "paridade" && base.unidade.regra_paridade !== "dia_mes" ? grupoNaEscala(a, escala.inicio) : a.grupo,
      },
      dias: l.codigos,
      marcas: l.marcas,
      refs: l.refs,
      dia16: l.dia16,
    };
  });

  return {
    escala, dias, linhas,
    unidade: { id: base.unidade.id, nome: base.unidade.nome, regra_paridade: base.unidade.regra_paridade, config: base.unidade.config },
    legenda: base.legenda,
    feriados: base.feriados.filter((f) => f.dia >= escala.inicio && f.dia <= escala.fim),
  };
}

app.get("/api/escalas/:id/grade", autenticar, ah(async (req, res) => {
  const grade = await montarGrade(req.params.id);
  if (!grade) return res.status(404).json({ erro: "Escala não encontrada." });
  res.json(grade);
}));

app.get("/api/escalas/:id/pdf", autenticar, ah(async (req, res) => {
  const grade = await montarGrade(req.params.id);
  if (!grade) return res.status(404).json({ erro: "Escala não encontrada." });
  res.setHeader("Content-Type", "application/pdf");
  const nomeArq = grade.escala.setor.replace(/[^A-Za-z0-9]+/g, "-");
  res.setHeader("Content-Disposition", `inline; filename="escala-${nomeArq}-${grade.escala.inicio}.pdf"`);
  gerarPdfEscala(grade, res);
}));

app.put("/api/alocacoes/:id/override", autenticar, ah(async (req, res) => {
  const { dia, codigo } = req.body || {};
  if (!dia) return res.status(400).json({ erro: "Informe o dia (YYYY-MM-DD)." });
  const { rows: aloc } = await pool.query(
    `SELECT a.id, e.setor, e.setores, e.unidade FROM alocacoes a JOIN escalas e ON e.id = a.escala_id WHERE a.id = $1`,
    [req.params.id]
  );
  if (!aloc[0]) return res.status(404).json({ erro: "Alocação não encontrada." });
  if (!podeEditarEscala(req.gestor, aloc[0])) return res.status(403).json({ erro: "Você não é responsável por este setor." });

  if (!codigo) {
    await pool.query("DELETE FROM overrides WHERE alocacao_id = $1 AND dia = $2", [req.params.id, dia]);
    return res.status(204).end();
  }
  await pool.query(
    `INSERT INTO overrides (alocacao_id, dia, codigo) VALUES ($1,$2,$3)
     ON CONFLICT (alocacao_id, dia) DO UPDATE SET codigo = EXCLUDED.codigo`,
    [req.params.id, dia, codigo]
  );
  res.status(204).end();
}));

// ---------------------------------------------------- unidades / config
app.get("/api/unidades", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM unidades ORDER BY nome");
  res.json(req.gestor.is_admin ? rows : rows.filter((u) => u.id === unidadeDoGestor(req.gestor)));
}));

app.put("/api/unidades/:id", autenticar, exigirAdmin, ah(async (req, res) => {
  const { nome, regra_paridade, config } = req.body || {};
  if (regra_paridade && !["continua", "dia_mes"].includes(regra_paridade)) return res.status(400).json({ erro: "Regra de par/ímpar inválida." });
  const { rows } = await pool.query(
    `UPDATE unidades SET nome = COALESCE($2, nome), regra_paridade = COALESCE($3, regra_paridade),
       config = CASE WHEN $4::jsonb IS NULL THEN config ELSE config || $4::jsonb END
     WHERE id = $1 RETURNING *`,
    [req.params.id.toUpperCase(), nome || null, regra_paridade || null, config ? JSON.stringify(config) : null]
  );
  if (!rows[0]) return res.status(404).json({ erro: "Unidade não encontrada." });
  res.json(rows[0]);
}));

// setores cadastrados da unidade (além dos que já têm colaboradores)
app.post("/api/setores", autenticar, exigirAdmin, ah(async (req, res) => {
  const setor = String((req.body || {}).setor || "").trim().toUpperCase();
  if (!setor) return res.status(400).json({ erro: "Informe o nome do setor." });
  await pool.query("INSERT INTO unidade_setores (unidade, setor) VALUES ($1,$2) ON CONFLICT DO NOTHING", [unidadeDaRequisicao(req), setor]);
  res.status(201).json({ setor });
}));
app.delete("/api/setores/:setor", autenticar, exigirAdmin, ah(async (req, res) => {
  const unidade = unidadeDaRequisicao(req);
  const setor = req.params.setor.toUpperCase();
  const { rows } = await pool.query("SELECT 1 FROM colaboradores WHERE unidade = $1 AND setor = $2 LIMIT 1", [unidade, setor]);
  if (rows[0]) return res.status(409).json({ erro: "Não é possível remover um setor que tem colaboradores." });
  await pool.query("DELETE FROM unidade_setores WHERE unidade = $1 AND setor = $2", [unidade, setor]);
  res.status(204).end();
}));

// legenda (códigos e cores) da unidade
app.get("/api/legenda", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM legenda WHERE unidade = $1 ORDER BY fixo DESC, codigo", [unidadeDaRequisicao(req)]);
  res.json(rows);
}));
app.put("/api/legenda/:codigo", autenticar, exigirAdmin, ah(async (req, res) => {
  const codigo = req.params.codigo.trim().toUpperCase();
  const { descricao, cor_fundo, cor_texto, conta } = req.body || {};
  if (!/^[A-Z0-9]{1,6}$/.test(codigo)) return res.status(400).json({ erro: "Código deve ter de 1 a 6 letras/números." });
  if (!descricao) return res.status(400).json({ erro: "Informe a descrição." });
  const cor = /^#[0-9A-Fa-f]{6}$/;
  if ((cor_fundo && !cor.test(cor_fundo)) || (cor_texto && !cor.test(cor_texto))) return res.status(400).json({ erro: "Cor inválida (use #RRGGBB)." });
  if (conta && !["plantao", "folga", "ausencia", "ferias", "outro"].includes(conta)) return res.status(400).json({ erro: "Tipo de contagem inválido." });
  const { rows } = await pool.query(
    `INSERT INTO legenda (unidade, codigo, descricao, cor_fundo, cor_texto, conta) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (unidade, codigo) DO UPDATE SET descricao = EXCLUDED.descricao, cor_fundo = EXCLUDED.cor_fundo,
       cor_texto = EXCLUDED.cor_texto, conta = CASE WHEN legenda.fixo THEN legenda.conta ELSE EXCLUDED.conta END
     RETURNING *`,
    [unidadeDaRequisicao(req), codigo, String(descricao).toUpperCase(), cor_fundo || "#FFFFFF", cor_texto || "#000000", conta || "outro"]
  );
  res.json(rows[0]);
}));
app.delete("/api/legenda/:codigo", autenticar, exigirAdmin, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT fixo FROM legenda WHERE unidade = $1 AND codigo = $2", [unidadeDaRequisicao(req), req.params.codigo.toUpperCase()]);
  if (!rows[0]) return res.status(404).json({ erro: "Código não encontrado." });
  if (rows[0].fixo) return res.status(409).json({ erro: "Este código é da própria escala e não pode ser removido." });
  await pool.query("DELETE FROM legenda WHERE unidade = $1 AND codigo = $2", [unidadeDaRequisicao(req), req.params.codigo.toUpperCase()]);
  res.status(204).end();
}));

// feriados da unidade
app.get("/api/feriados", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query("SELECT dia, descricao FROM feriados WHERE unidade = $1 ORDER BY dia", [unidadeDaRequisicao(req)]);
  res.json(rows);
}));
app.post("/api/feriados", autenticar, exigirAdmin, ah(async (req, res) => {
  const { dia, descricao } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || "") || !descricao) return res.status(400).json({ erro: "Informe a data e a descrição do feriado." });
  await pool.query(
    "INSERT INTO feriados (unidade, dia, descricao) VALUES ($1,$2,$3) ON CONFLICT (unidade, dia) DO UPDATE SET descricao = EXCLUDED.descricao",
    [unidadeDaRequisicao(req), dia, String(descricao).toUpperCase()]
  );
  res.status(201).json({ dia });
}));
app.delete("/api/feriados/:dia", autenticar, exigirAdmin, ah(async (req, res) => {
  await pool.query("DELETE FROM feriados WHERE unidade = $1 AND dia = $2", [unidadeDaRequisicao(req), req.params.dia]);
  res.status(204).end();
}));

// ------------------------------------------------------------ ocorrências
// Lançamento por colaborador e período (AT, FI, AB, FE…). Substitui o código da
// escala nesses dias; se duas caírem no mesmo dia, vale a última lançada.
app.get("/api/ocorrencias", autenticar, ah(async (req, res) => {
  const unidade = unidadeDaRequisicao(req);
  const { inicio, fim } = req.query;
  const params = [unidade];
  let sql = `SELECT o.*, c.nome, c.setor, c.cargo, c.matricula, c.chapa FROM ocorrencias o JOIN colaboradores c ON c.id = o.colaborador_id
             WHERE c.unidade = $1`;
  if (inicio && fim) { params.push(inicio, fim); sql += " AND o.inicio <= $3 AND o.fim >= $2"; }
  sql += " ORDER BY o.inicio DESC, o.criado_em DESC";
  const { rows } = await pool.query(sql, params);
  res.json(rows);
}));

async function validarOcorrencia(req, body) {
  const { colaborador_id, inicio, codigo } = body || {};
  const fim = body.fim || inicio;
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!colaborador_id) return { erro: "Escolha o colaborador." };
  if (!iso.test(inicio || "") || !iso.test(fim || "")) return { erro: "Informe a data de início (e de fim, se for mais de um dia)." };
  if (fim < inicio) return { erro: "A data final deve ser igual ou posterior à inicial." };
  const { rows: c } = await pool.query("SELECT id, setor, unidade FROM colaboradores WHERE id = $1", [colaborador_id]);
  if (!c[0]) return { erro: "Colaborador não encontrado.", status: 404 };
  if (!podeEditarSetor(req.gestor, c[0].setor, c[0].unidade)) return { erro: "Você não é responsável pelo setor deste colaborador.", status: 403 };
  const cod = String(codigo || "").toUpperCase();
  const { rows: l } = await pool.query("SELECT 1 FROM legenda WHERE unidade = $1 AND codigo = $2", [c[0].unidade, cod]);
  if (!l[0]) return { erro: "Código não existe na legenda desta unidade." };
  return { ok: { colaborador_id, inicio, fim, codigo: cod, obs: textoOuNull(body.obs) } };
}

app.post("/api/ocorrencias", autenticar, ah(async (req, res) => {
  const v = await validarOcorrencia(req, req.body);
  if (v.erro) return res.status(v.status || 400).json({ erro: v.erro });
  const o = v.ok;
  const { rows } = await pool.query(
    `INSERT INTO ocorrencias (colaborador_id, inicio, fim, codigo, obs, criado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [o.colaborador_id, o.inicio, o.fim, o.codigo, o.obs, req.gestor.id]
  );
  res.status(201).json(rows[0]);
}));

app.put("/api/ocorrencias/:id", autenticar, ah(async (req, res) => {
  const { rows: atual } = await pool.query("SELECT * FROM ocorrencias WHERE id = $1", [req.params.id]);
  if (!atual[0]) return res.status(404).json({ erro: "Ocorrência não encontrada." });
  const v = await validarOcorrencia(req, { ...atual[0], ...req.body });
  if (v.erro) return res.status(v.status || 400).json({ erro: v.erro });
  const o = v.ok;
  const { rows } = await pool.query(
    `UPDATE ocorrencias SET colaborador_id=$2, inicio=$3, fim=$4, codigo=$5, obs=$6 WHERE id=$1 RETURNING *`,
    [req.params.id, o.colaborador_id, o.inicio, o.fim, o.codigo, o.obs]
  );
  res.json(rows[0]);
}));

app.delete("/api/ocorrencias/:id", autenticar, ah(async (req, res) => {
  const { rows } = await pool.query(
    "SELECT c.setor, c.unidade FROM ocorrencias o JOIN colaboradores c ON c.id = o.colaborador_id WHERE o.id = $1",
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ erro: "Ocorrência não encontrada." });
  if (!podeEditarSetor(req.gestor, rows[0].setor, rows[0].unidade)) return res.status(403).json({ erro: "Você não é responsável por este setor." });
  await pool.query("DELETE FROM ocorrencias WHERE id = $1", [req.params.id]);
  res.status(204).end();
}));

// ---------------------------------------------------------- painel geral
app.get("/api/painel", autenticar, ah(async (req, res) => {
  const inicio = req.query.inicio;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio || "")) return res.status(400).json({ erro: "Informe o início do período (YYYY-MM-DD)." });
  const setor = req.query.setor ? String(req.query.setor).toUpperCase() : null;
  const painel = await montarPainel(unidadeDaRequisicao(req), inicio, setor);
  if (!painel) return res.status(404).json({ erro: "Unidade não encontrada." });
  res.json(painel);
}));

registrarTrocas(app, { autenticar, ah, unidadeDaRequisicao, podeEditarSetor });

app.get("/api/health", (req, res) => res.json({ ok: true }));

// qualquer rota que não seja /api/* devolve o frontend (single-page app)
app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));

// qualquer erro que escape das rotas cai aqui — nunca mais derruba o processo
app.use((err, req, res, next) => {
  console.error("Erro na rota", req.method, req.path, ":", err);
  if (res.headersSent) return next(err);
  res.status(500).json({ erro: "Erro interno do servidor." });
});

initSchema()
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
    app.listen(PORT, () => console.log(`API no ar na porta ${PORT}`));
  })
  .catch((e) => {
    console.error("Falha ao iniciar (schema/DB):", e);
    process.exit(1);
  });
