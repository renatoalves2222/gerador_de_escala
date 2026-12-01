// "Controle de Escala" da UPA 24h Jurunas — sistema em arquivo único (public/jurunas.html).
// O servidor só guarda os dados (coleções config, colaboradores, ocorrencias, trocas) para
// que fiquem compartilhados entre os usuários. Toda a regra de escala roda no navegador,
// igual ao arquivo aberto localmente.
const path = require("path");
const { pool } = require("./db");

const COLECOES = ["config", "colaboradores", "ocorrencias", "trocas"];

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
  `);
}

function registrarCde(app, { autenticar, ah }) {
  const pagina = path.join(__dirname, "..", "public", "jurunas.html");
  app.get(["/jurunas", "/jurunas/"], (req, res) => res.sendFile(pagina));

  // só gestores da Jurunas (ou administradores) gravam
  function podeGravar(req, res, next) {
    const g = req.gestor;
    if (g.is_admin || g.unidade === "JURUNAS") return next();
    return res.status(403).json({ erro: "Somente gestores da UPA Jurunas podem alterar estes dados." });
  }
  function colecaoValida(req, res, next) {
    if (!COLECOES.includes(req.params.colecao)) return res.status(400).json({ erro: "Coleção inválida." });
    next();
  }

  app.get("/api/cde/dados", autenticar, ah(async (req, res) => {
    const { rows } = await pool.query("SELECT colecao, id, dados FROM cde_docs");
    const out = { config: null, colaboradores: [], ocorrencias: [], trocas: [] };
    rows.forEach((r) => {
      if (r.colecao === "config") out.config = r.dados;
      else out[r.colecao].push(r.dados);
    });
    res.json({ ...out, podeGravar: !!(req.gestor.is_admin || req.gestor.unidade === "JURUNAS"), usuario: req.gestor.nome });
  }));

  app.put("/api/cde/:colecao/:id", autenticar, podeGravar, colecaoValida, ah(async (req, res) => {
    const dados = req.body;
    if (!dados || typeof dados !== "object") return res.status(400).json({ erro: "Dados inválidos." });
    await pool.query(
      `INSERT INTO cde_docs (colecao, id, dados, atualizado_por) VALUES ($1,$2,$3,$4)
       ON CONFLICT (colecao, id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
      [req.params.colecao, req.params.id, JSON.stringify(dados), req.gestor.nome]
    );
    res.json({ ok: true });
  }));

  app.delete("/api/cde/:colecao/:id", autenticar, podeGravar, colecaoValida, ah(async (req, res) => {
    await pool.query("DELETE FROM cde_docs WHERE colecao = $1 AND id = $2", [req.params.colecao, req.params.id]);
    res.status(204).end();
  }));

  // vários documentos de uma vez (importação de planilha / restauração de backup)
  app.post("/api/cde/lote", autenticar, podeGravar, ah(async (req, res) => {
    const { substituir, docs } = req.body || {};
    if (!Array.isArray(docs)) return res.status(400).json({ erro: "Envie a lista de documentos." });
    for (const d of docs) if (!COLECOES.includes(d.colecao) || !d.id) return res.status(400).json({ erro: "Documento inválido no lote." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (substituir) await client.query("DELETE FROM cde_docs");
      for (const d of docs) {
        await client.query(
          `INSERT INTO cde_docs (colecao, id, dados, atualizado_por) VALUES ($1,$2,$3,$4)
           ON CONFLICT (colecao, id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
          [d.colecao, String(d.id), JSON.stringify(d.dados), req.gestor.nome]
        );
      }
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

module.exports = { initCde, registrarCde };
