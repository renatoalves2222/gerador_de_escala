// Trocas de plantão — Projeto Piloto (Memorando nº 08/2026, Diretoria de Operações da ASELC).
// Conferência automática das regras, situações (solicitada → autorizada → quitada/descumprida)
// e termo de troca em PDF. A troca autorizada entra na escala como FT/PT (ver calculo.js).
const PDFDocument = require("pdfkit");
const path = require("path");
const { pool } = require("./db");
const { REGIMES, codigoBase } = require("./regimes");
const { carregarUnidade, carregarOcorrencias, carregarTrocas, calcularLinha, listaDias, periodoDoRegime, numeroTroca } = require("./calculo");

const PADROES = {
  trocaAntecedenciaDiasUteis: 3,
  trocaPrazoDevolucaoDias: 90,
  trocaMaxPorMes: 3,
  pilotoInicio: "2026-11-21",
  pilotoFim: "2027-02-18",
};
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_OCUPA = ["SOLICITADA", "AUTORIZADA", "QUITADA", "DESCUMPRIDA"]; // contam para o limite mensal

function parametros(base) {
  const c = (base.unidade && base.unidade.config) || {};
  const p = {};
  Object.keys(PADROES).forEach((k) => { p[k] = c[k] !== undefined && c[k] !== "" ? c[k] : PADROES[k]; });
  p.trocaAntecedenciaDiasUteis = Number(p.trocaAntecedenciaDiasUteis);
  p.trocaPrazoDevolucaoDias = Number(p.trocaPrazoDevolucaoDias);
  p.trocaMaxPorMes = Number(p.trocaMaxPorMes);
  return p;
}

function somaDias(iso, n) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function hojeISO() {
  // data de Belém (UTC-3), para "hoje" não virar amanhã às 21h
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}
function fmtBR(iso) { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; }

// dias úteis entre as duas datas (exclusive), sem fins de semana e feriados
function diasUteisEntre(aISO, bISO, feriados) {
  let n = 0;
  for (let d = somaDias(aISO, 1); d < bISO; d = somaDias(d, 1)) {
    const wd = new Date(d + "T00:00:00Z").getUTCDay();
    if (wd !== 0 && wd !== 6 && !feriados.has(d)) n++;
  }
  return n;
}

// Códigos efetivos de um colaborador numa janela (regra + trocas já autorizadas + ocorrências)
async function codigosEfetivos(colab, inicioISO, fimISO, base, excluirTrocaId) {
  const dias = listaDias(inicioISO, fimISO);
  const oc = await carregarOcorrencias([colab.id], inicioISO, fimISO);
  const tr = await carregarTrocas([colab.id], inicioISO, fimISO, excluirTrocaId);
  const l = calcularLinha(colab, dias, base, oc[colab.id], null, tr[colab.id]);
  const mapa = {};
  dias.forEach((d, i) => { mapa[d] = l.codigos[i]; });
  return mapa;
}
const trabalha = (base, codigo) => base.contaDe[codigo] === "plantao";

// maior sequência de dias trabalhados que inclui o dia informado, se ele virar plantão
function sequenciaComDia(mapa, dia, base) {
  let n = 1;
  for (let d = somaDias(dia, -1); mapa[d] !== undefined && trabalha(base, mapa[d]); d = somaDias(d, -1)) n++;
  for (let d = somaDias(dia, 1); mapa[d] !== undefined && trabalha(base, mapa[d]); d = somaDias(d, 1)) n++;
  return n;
}

async function carregarColab(id) {
  if (!id) return null;
  const { rows } = await pool.query("SELECT * FROM colaboradores WHERE id = $1", [id]);
  return rows[0] || null;
}

// Bloqueios dos últimos 6 meses: FI, descumprimento de troca, medida disciplinar
async function bloqueiosDe(colab, refISO) {
  const desde = somaDias(refISO, -183);
  const motivos = [];
  const { rows: fi } = await pool.query(
    "SELECT inicio FROM ocorrencias WHERE colaborador_id = $1 AND codigo = 'FI' AND fim >= $2 AND inicio <= $3 ORDER BY inicio DESC LIMIT 1",
    [colab.id, desde, refISO]
  );
  if (fi[0]) motivos.push(`falta injustificada em ${fmtBR(fi[0].inicio)}`);
  const { rows: desc } = await pool.query(
    "SELECT numero, data_devolucao FROM trocas WHERE descumprido_por = $1 AND status = 'DESCUMPRIDA' AND data_devolucao >= $2 LIMIT 1",
    [colab.id, desde]
  );
  if (desc[0]) motivos.push(`descumpriu a troca ${numeroTroca(desc[0].numero)}`);
  if (colab.medida_disciplinar && colab.medida_disciplinar >= desde && colab.medida_disciplinar <= refISO) {
    motivos.push(`medida disciplinar em ${fmtBR(colab.medida_disciplinar)}`);
  }
  return motivos;
}

// Conferência das regras. Cada item: { regra, status: 'ok'|'erro'|'alerta', detalhe, obrigatoria }
async function conferirTroca(dados, trocaId) {
  const itens = [];
  const add = (regra, ok, detalhe, obrigatoria = true, alerta = false) =>
    itens.push({ regra, status: ok ? "ok" : alerta ? "alerta" : "erro", detalhe, obrigatoria });

  const sol = await carregarColab(dados.solicitante_id);
  const sub = await carregarColab(dados.substituto_id);
  const cedida = ISO.test(dados.data_cedida || "") ? dados.data_cedida : null;
  const devol = ISO.test(dados.data_devolucao || "") ? dados.data_devolucao : null;
  const solicitacao = ISO.test(dados.data_solicitacao || "") ? dados.data_solicitacao : hojeISO();

  if (!sol || !sub || !cedida || !devol) {
    add("Dados completos", false, "Informe quem cede, quem assume, a data cedida e a data da devolução.");
    return { itens, podeAutorizar: false };
  }
  if (sol.id === sub.id) add("Colaboradores diferentes", false, "Quem cede e quem assume devem ser pessoas diferentes.");
  if (sol.unidade !== sub.unidade) add("Mesma unidade", false, "Os dois colaboradores precisam ser da mesma unidade.");

  const base = await carregarUnidade(sol.unidade);
  const p = parametros(base);

  add("Dentro do período do piloto", cedida >= p.pilotoInicio && cedida <= p.pilotoFim,
    `Piloto de ${fmtBR(p.pilotoInicio)} a ${fmtBR(p.pilotoFim)}.`, false, true);

  const uteis = diasUteisEntre(solicitacao, cedida, base.ctx.feriados);
  add(`Antecedência mínima de ${p.trocaAntecedenciaDiasUteis} dias úteis`, uteis >= p.trocaAntecedenciaDiasUteis,
    `${uteis} dia(s) útil(eis) entre a solicitação (${fmtBR(solicitacao)}) e o plantão cedido.`);

  const limite = somaDias(cedida, p.trocaPrazoDevolucaoDias);
  add(`Devolução depois do plantão cedido e em até ${p.trocaPrazoDevolucaoDias} dias`, devol > cedida && devol <= limite,
    `Prazo máximo: ${fmtBR(limite)}.`);

  add("Mesma função", sol.cargo === sub.cargo, `${sol.cargo} × ${sub.cargo}`);
  add("Mesmo turno", periodoDoRegime(sol.regime) === periodoDoRegime(sub.regime),
    `${periodoDoRegime(sol.regime)} × ${periodoDoRegime(sub.regime)}`);
  const carga = (c) => (REGIMES[c.regime] ? REGIMES[c.regime].label : c.regime);
  add("Mesma carga horária", sol.regime === sub.regime, `${carga(sol)} × ${carga(sub)}`);

  // não gerar hora extra: confere os dois dias com a escala efetiva (sem esta troca)
  const jIni = somaDias(cedida < devol ? cedida : devol, -3);
  const jFim = somaDias(cedida > devol ? cedida : devol, 3);
  const mSol = await codigosEfetivos(sol, jIni, jFim, base, trocaId);
  const mSub = await codigosEfetivos(sub, jIni, jFim, base, trocaId);
  const okCedida = trabalha(base, mSol[cedida]) && !trabalha(base, mSub[cedida]);
  add("Sem hora extra no dia cedido", okCedida,
    `${sol.nome}: ${mSol[cedida]} · ${sub.nome}: ${mSub[cedida]} (quem cede precisa estar escalado e quem assume de folga).`);
  const okDevol = trabalha(base, mSub[devol]) && !trabalha(base, mSol[devol]);
  add("Sem hora extra na devolução", okDevol,
    `${sub.nome}: ${mSub[devol]} · ${sol.nome}: ${mSol[devol]} (o substituto precisa estar escalado e o solicitante de folga).`);

  const seqSub = sequenciaComDia(mSub, cedida, base);
  const seqSol = sequenciaComDia(mSol, devol, base);
  add("Descanso entre plantões", seqSub < 3 && seqSol < 3,
    seqSub >= 3 || seqSol >= 3
      ? `${seqSub >= 3 ? `${sub.nome} ficaria com ${seqSub} plantões seguidos. ` : ""}${seqSol >= 3 ? `${sol.nome} ficaria com ${seqSol} plantões seguidos.` : ""}`
      : "Ninguém fica com 3 ou mais plantões seguidos.", false, true);

  // limite mensal (pelo mês do plantão cedido)
  const mes = cedida.slice(0, 7);
  for (const c of [sol, sub]) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM trocas WHERE status = ANY($1) AND to_char(data_cedida, 'YYYY-MM') = $2
         AND (solicitante_id = $3 OR substituto_id = $3) AND ($4::uuid IS NULL OR id <> $4)`,
      [STATUS_OCUPA, mes, c.id, trocaId || null]
    );
    add(`No máximo ${p.trocaMaxPorMes} trocas no mês — ${c.nome}`, rows[0].n < p.trocaMaxPorMes,
      `${rows[0].n} troca(s) já registrada(s) em ${mes.slice(5)}/${mes.slice(0, 4)}.`);
  }

  // nenhuma troca nova enquanto houver devolução pendente
  for (const c of [sol, sub]) {
    const { rows } = await pool.query(
      `SELECT numero FROM trocas WHERE status = 'AUTORIZADA' AND (solicitante_id = $1 OR substituto_id = $1)
         AND ($2::uuid IS NULL OR id <> $2) ORDER BY numero`,
      [c.id, trocaId || null]
    );
    add(`Sem devolução pendente — ${c.nome}`, rows.length === 0,
      rows.length ? `Pendente: ${rows.map((r) => numeroTroca(r.numero)).join(", ")}.` : "Nenhuma troca pendente.");
  }

  for (const c of [sol, sub]) {
    const b = await bloqueiosDe(c, solicitacao);
    add(`Sem FI, descumprimento ou medida disciplinar (6 meses) — ${c.nome}`, b.length === 0, b.length ? b.join("; ") + "." : "Nada consta.");
    const exp = c.fim_experiencia && c.fim_experiencia >= solicitacao;
    add(`Fora do período de experiência — ${c.nome}`, !exp, exp ? `Experiência até ${fmtBR(c.fim_experiencia)}.` : "OK.");
  }

  add("Termo assinado pelos dois colaboradores", !!dados.termo_assinado, dados.termo_assinado ? "Assinado." : "Marque quando o termo estiver assinado.");

  const podeAutorizar = itens.every((i) => !i.obrigatoria || i.status === "ok");
  return { itens, podeAutorizar, prazoMaximo: limite };
}

// situação exibida (autorizada se divide em agendada / aguardando devolução / vencida)
function situacao(t, hoje) {
  if (t.status !== "AUTORIZADA") return t.status;
  if (t.data_cedida > hoje) return "AGENDADA";
  if (t.data_devolucao >= hoje) return "AGUARDANDO_DEVOLUCAO";
  return "DEVOLUCAO_VENCIDA";
}

function registrarTrocas(app, { autenticar, ah, unidadeDaRequisicao, podeEditarSetor }) {
  async function trocaComPermissao(req, res) {
    const { rows } = await pool.query(
      `SELECT t.*, s.setor AS solicitante_setor FROM trocas t JOIN colaboradores s ON s.id = t.solicitante_id WHERE t.id = $1`,
      [req.params.id]
    );
    const t = rows[0];
    if (!t) { res.status(404).json({ erro: "Troca não encontrada." }); return null; }
    if (!podeEditarSetor(req.gestor, t.solicitante_setor, t.unidade)) { res.status(403).json({ erro: "Você não é responsável pelo setor de quem cede o plantão." }); return null; }
    return t;
  }
  function dadosDoCorpo(body) {
    const b = body || {};
    return {
      data_solicitacao: b.data_solicitacao || hojeISO(),
      lideranca: b.lideranca ? String(b.lideranca).trim().toUpperCase() : null,
      solicitante_id: b.solicitante_id || null,
      substituto_id: b.substituto_id || null,
      data_cedida: b.data_cedida || null,
      data_devolucao: b.data_devolucao || null,
      termo_assinado: !!b.termo_assinado,
      obs: b.obs ? String(b.obs).trim() : null,
    };
  }

  app.get("/api/trocas", autenticar, ah(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT t.*, s.nome AS solicitante_nome, s.setor AS solicitante_setor, s.cargo AS solicitante_cargo, s.regime AS solicitante_regime,
              b.nome AS substituto_nome, b.setor AS substituto_setor, d.nome AS descumprido_nome
         FROM trocas t JOIN colaboradores s ON s.id = t.solicitante_id JOIN colaboradores b ON b.id = t.substituto_id
         LEFT JOIN colaboradores d ON d.id = t.descumprido_por
        WHERE t.unidade = $1 ORDER BY t.numero DESC`,
      [unidadeDaRequisicao(req)]
    );
    const hoje = hojeISO();
    res.json(rows.map((t) => ({ ...t, codigo: numeroTroca(t.numero), situacao: situacao(t, hoje) })));
  }));

  app.get("/api/trocas/parametros", autenticar, ah(async (req, res) => {
    const base = await carregarUnidade(unidadeDaRequisicao(req));
    res.json({ ...parametros(base), hoje: hojeISO() });
  }));

  // sugestões para o formulário: próximos plantões de quem cede, colegas de folga
  // naquele dia e datas possíveis de devolução
  app.get("/api/trocas/sugestoes", autenticar, ah(async (req, res) => {
    const sol = await carregarColab(req.query.solicitante_id);
    if (!sol) return res.json({ plantoes: [], substitutos: [], devolucoes: [] });
    const base = await carregarUnidade(sol.unidade);
    const p = parametros(base);
    const hoje = hojeISO();
    const ate = somaDias(hoje, 60);
    const mSol = await codigosEfetivos(sol, hoje, somaDias(ate, p.trocaPrazoDevolucaoDias), base, req.query.troca_id);
    const plantoes = Object.keys(mSol).filter((d) => d > hoje && d <= ate && trabalha(base, mSol[d]));
    const out = { plantoes, substitutos: [], devolucoes: [] };
    const cedida = ISO.test(req.query.data_cedida || "") ? req.query.data_cedida : null;
    if (cedida) {
      const { rows: colegas } = await pool.query(
        "SELECT * FROM colaboradores WHERE unidade = $1 AND situacao = 'A' AND id <> $2 AND cargo = $3 ORDER BY nome",
        [sol.unidade, sol.id, sol.cargo]
      );
      for (const c of colegas) {
        if (periodoDoRegime(c.regime) !== periodoDoRegime(sol.regime)) continue;
        const cod = codigoBase(c, cedida, base.ctx);
        if (trabalha(base, cod)) continue;
        out.substitutos.push({ id: c.id, nome: c.nome, setor: c.setor, mesmoRegime: c.regime === sol.regime });
      }
    }
    const sub = await carregarColab(req.query.substituto_id);
    if (cedida && sub) {
      const limite = somaDias(cedida, p.trocaPrazoDevolucaoDias);
      const mSub = await codigosEfetivos(sub, somaDias(cedida, 1), limite, base, req.query.troca_id);
      const mSol2 = await codigosEfetivos(sol, somaDias(cedida, 1), limite, base, req.query.troca_id);
      out.devolucoes = Object.keys(mSub).filter((d) => trabalha(base, mSub[d]) && !trabalha(base, mSol2[d]));
    }
    res.json(out);
  }));

  app.post("/api/trocas/conferir", autenticar, ah(async (req, res) => {
    res.json(await conferirTroca(dadosDoCorpo(req.body), req.body && req.body.id));
  }));

  // cria como SOLICITADA (ou já AUTORIZADA, se acao = 'autorizar' e todas as regras passam)
  app.post("/api/trocas", autenticar, ah(async (req, res) => {
    const d = dadosDoCorpo(req.body);
    const sol = await carregarColab(d.solicitante_id);
    if (!sol) return res.status(400).json({ erro: "Escolha quem cede o plantão." });
    if (!podeEditarSetor(req.gestor, sol.setor, sol.unidade)) return res.status(403).json({ erro: "Você não é responsável pelo setor de quem cede o plantão." });
    const conf = await conferirTroca(d);
    if (conf.itens.some((i) => i.regra === "Dados completos")) return res.status(400).json({ erro: conf.itens[0].detalhe });
    const autorizar = req.body.acao === "autorizar";
    if (autorizar && !conf.podeAutorizar) return res.status(400).json({ erro: "Há regras obrigatórias não atendidas.", conferencia: conf });
    const { rows } = await pool.query(
      `INSERT INTO trocas (unidade, data_solicitacao, lideranca, solicitante_id, substituto_id, data_cedida, data_devolucao,
         termo_assinado, obs, status, autorizado_por, autorizado_em, motivos, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [sol.unidade, d.data_solicitacao, d.lideranca, d.solicitante_id, d.substituto_id, d.data_cedida, d.data_devolucao,
       d.termo_assinado, d.obs, autorizar ? "AUTORIZADA" : "SOLICITADA", autorizar ? req.gestor.nome : null,
       autorizar ? new Date() : null, JSON.stringify([]), req.gestor.id]
    );
    res.status(201).json({ ...rows[0], codigo: numeroTroca(rows[0].numero) });
  }));

  // editar só enquanto solicitada
  app.put("/api/trocas/:id", autenticar, ah(async (req, res) => {
    const t = await trocaComPermissao(req, res);
    if (!t) return;
    if (t.status !== "SOLICITADA") return res.status(409).json({ erro: "Só é possível editar uma troca que ainda está solicitada." });
    const d = dadosDoCorpo({ ...t, ...req.body });
    const { rows } = await pool.query(
      `UPDATE trocas SET data_solicitacao=$2, lideranca=$3, solicitante_id=$4, substituto_id=$5, data_cedida=$6,
         data_devolucao=$7, termo_assinado=$8, obs=$9, atualizado_em=now() WHERE id=$1 RETURNING *`,
      [t.id, d.data_solicitacao, d.lideranca, d.solicitante_id, d.substituto_id, d.data_cedida, d.data_devolucao, d.termo_assinado, d.obs]
    );
    res.json(rows[0]);
  }));

  app.post("/api/trocas/:id/autorizar", autenticar, ah(async (req, res) => {
    const t = await trocaComPermissao(req, res);
    if (!t) return;
    if (t.status !== "SOLICITADA") return res.status(409).json({ erro: "Esta troca não está aguardando autorização." });
    const conf = await conferirTroca(t, t.id);
    if (!conf.podeAutorizar) return res.status(400).json({ erro: "Há regras obrigatórias não atendidas.", conferencia: conf });
    const { rows } = await pool.query(
      "UPDATE trocas SET status='AUTORIZADA', autorizado_por=$2, autorizado_em=now(), atualizado_em=now() WHERE id=$1 RETURNING *",
      [t.id, req.gestor.nome]
    );
    res.json(rows[0]);
  }));

  async function mudarStatus(req, res, de, para, extra = {}) {
    const t = await trocaComPermissao(req, res);
    if (!t) return;
    if (!de.includes(t.status)) return res.status(409).json({ erro: `Não é possível mudar de ${t.status} para ${para}.` });
    const motivo = req.body && req.body.motivo ? String(req.body.motivo).trim() : null;
    const motivos = [...(t.motivos || []), { em: new Date().toISOString(), por: req.gestor.nome, para, motivo }];
    const { rows } = await pool.query(
      "UPDATE trocas SET status=$2, motivos=$3, descumprido_por=COALESCE($4, descumprido_por), atualizado_em=now() WHERE id=$1 RETURNING *",
      [t.id, para, JSON.stringify(motivos), extra.descumprido_por || null]
    );
    res.json(rows[0]);
  }
  app.post("/api/trocas/:id/negar", autenticar, ah(async (req, res) => {
    if (!req.body || !req.body.motivo) return res.status(400).json({ erro: "Informe o motivo da negativa." });
    await mudarStatus(req, res, ["SOLICITADA"], "NEGADA");
  }));
  app.post("/api/trocas/:id/cancelar", autenticar, ah(async (req, res) => {
    await mudarStatus(req, res, ["SOLICITADA", "AUTORIZADA"], "CANCELADA");
  }));
  app.post("/api/trocas/:id/quitar", autenticar, ah(async (req, res) => {
    await mudarStatus(req, res, ["AUTORIZADA"], "QUITADA");
  }));
  app.post("/api/trocas/:id/descumprir", autenticar, ah(async (req, res) => {
    const quem = req.body && req.body.descumprido_por;
    const { rows } = await pool.query("SELECT solicitante_id, substituto_id FROM trocas WHERE id = $1", [req.params.id]);
    if (rows[0] && ![rows[0].solicitante_id, rows[0].substituto_id].includes(quem)) {
      return res.status(400).json({ erro: "Informe quem descumpriu (solicitante ou substituto)." });
    }
    await mudarStatus(req, res, ["AUTORIZADA"], "DESCUMPRIDA", { descumprido_por: quem });
  }));

  // Termo de troca (A4 retrato)
  app.get("/api/trocas/:id/termo", autenticar, ah(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT t.*, s.nome AS s_nome, s.matricula AS s_mat, s.chapa AS s_chapa, s.cargo AS s_cargo, s.setor AS s_setor, s.regime AS s_regime, s.horario_proprio AS s_hor,
              b.nome AS b_nome, b.matricula AS b_mat, b.chapa AS b_chapa, b.cargo AS b_cargo, b.setor AS b_setor, b.regime AS b_regime, b.horario_proprio AS b_hor
         FROM trocas t JOIN colaboradores s ON s.id = t.solicitante_id JOIN colaboradores b ON b.id = t.substituto_id WHERE t.id = $1`,
      [req.params.id]
    );
    const t = rows[0];
    if (!t) return res.status(404).json({ erro: "Troca não encontrada." });
    const base = await carregarUnidade(t.unidade);
    const p = parametros(base);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="termo-${numeroTroca(t.numero)}.pdf"`);
    gerarTermo(t, base, p, res);
  }));
}

const AZUL = "#1E2A78", AZUL_MEDIO = "#2F56B0", AZUL_CLARO = "#EEF2FB", LINHA = "#B9C5E3";
const ASSETS = path.join(__dirname, "..", "assets");

function gerarTermo(t, base, p, res) {
  const doc = new PDFDocument({ size: "A4", margins: { top: 40, left: 40, right: 40, bottom: 20 } });
  doc.pipe(res);
  const W = doc.page.width - 80;
  const x0 = 40;
  let y = 40;
  try { doc.image(path.join(ASSETS, "image1.jpeg"), x0, y, { fit: [90, 40] }); } catch (e) {}
  try { doc.image(path.join(ASSETS, "image2.png"), x0 + W - 70, y, { fit: [70, 40] }); } catch (e) {}
  doc.fillColor(AZUL).font("Helvetica-Bold").fontSize(13).text("TERMO DE TROCA DE PLANTÃO", x0, y + 6, { width: W, align: "center" });
  doc.font("Helvetica").fontSize(9).fillColor("#333").text(`${base.unidade.nome} · ASELC – Projeto Piloto (Memorando nº 08/2026)`, x0, y + 24, { width: W, align: "center" });
  y += 52;
  doc.rect(x0, y, W, 3).fill(AZUL);
  y += 12;
  doc.fillColor(AZUL).font("Helvetica-Bold").fontSize(11).text(numeroTroca(t.numero), x0, y);
  doc.fillColor("#333").font("Helvetica").fontSize(9).text(`Data da solicitação: ${fmtBR(t.data_solicitacao)}`, x0, y + 2, { width: W, align: "right" });
  y += 22;

  const horario = (regime, proprio) => proprio || (REGIMES[regime] && REGIMES[regime].horario) || (base.unidade.config && base.unidade.config.horarioAdministrativo) || "";
  const caixa = (titulo, linhas) => {
    const h = 18 + linhas.length * 15;
    doc.rect(x0, y, W, h).fillAndStroke(AZUL_CLARO, LINHA);
    doc.fillColor(AZUL).font("Helvetica-Bold").fontSize(9).text(titulo, x0 + 8, y + 6);
    linhas.forEach(([k, v], i) => {
      doc.fillColor("#555").font("Helvetica").fontSize(9).text(k, x0 + 8, y + 20 + i * 15, { width: 140 });
      doc.fillColor("#000").font("Helvetica-Bold").fontSize(9).text(v || "—", x0 + 150, y + 20 + i * 15, { width: W - 160 });
    });
    y += h + 10;
  };
  const turno = (regime) => `${periodoDoRegime(regime).toUpperCase()} · ${REGIMES[regime] ? REGIMES[regime].label : regime}`;
  caixa("COLABORADOR SOLICITANTE (CEDE O PLANTÃO)", [
    ["Nome", t.s_nome], ["Matrícula", t.s_mat || t.s_chapa], ["Função / Setor", `${t.s_cargo} · ${t.s_setor}`],
    ["Turno / Horário", `${turno(t.s_regime)} · ${horario(t.s_regime, t.s_hor)}`],
  ]);
  caixa("COLABORADOR SUBSTITUTO (ASSUME O PLANTÃO)", [
    ["Nome", t.b_nome], ["Matrícula", t.b_mat || t.b_chapa], ["Função / Setor", `${t.b_cargo} · ${t.b_setor}`],
    ["Turno / Horário", `${turno(t.b_regime)} · ${horario(t.b_regime, t.b_hor)}`],
  ]);
  caixa("DATAS", [
    ["Plantão cedido", fmtBR(t.data_cedida)],
    ["Devolução", `${fmtBR(t.data_devolucao)} (prazo máximo: ${fmtBR(somaDias(t.data_cedida, p.trocaPrazoDevolucaoDias))})`],
    ["Liderança responsável", t.lideranca],
  ]);

  doc.fillColor(AZUL).font("Helvetica-Bold").fontSize(9).text("DECLARAÇÃO", x0, y);
  y += 14;
  const regras = [
    `A troca é entre colaboradores da mesma função, turno e carga horária e não gera hora extra.`,
    `O plantão cedido será devolvido em até ${p.trocaPrazoDevolucaoDias} dias, na data acima.`,
    `A solicitação foi feita com antecedência mínima de ${p.trocaAntecedenciaDiasUteis} dias úteis.`,
    `Cada colaborador pode fazer no máximo ${p.trocaMaxPorMes} trocas por mês e não pode solicitar nova troca com devolução pendente.`,
    `O descumprimento da troca impede novas trocas e pode gerar as medidas cabíveis.`,
    `No dia cedido o solicitante terá FT (folga troca de plantão) e o substituto PT (pagamento de troca); na devolução, o inverso.`,
  ];
  doc.fillColor("#000").font("Helvetica").fontSize(9);
  regras.forEach((r) => { doc.text(`•  ${r}`, x0 + 4, y, { width: W - 8 }); y = doc.y + 3; });
  if (t.obs) { y += 4; doc.font("Helvetica-Bold").text("Observação: ", x0, y, { continued: true }).font("Helvetica").text(t.obs, { width: W }); y = doc.y; }

  y += 50;
  const meia = W / 2;
  [[t.s_nome, "Solicitante"], [t.b_nome, "Substituto"]].forEach(([nome, papel], i) => {
    const xr = x0 + i * meia;
    doc.moveTo(xr + 15, y).lineTo(xr + meia - 15, y).stroke("#000");
    doc.font("Helvetica-Bold").fontSize(8).text(nome, xr, y + 4, { width: meia, align: "center" });
    doc.font("Helvetica").fontSize(8).text(`${papel} – assinatura`, xr, y + 14, { width: meia, align: "center" });
  });
  y += 50;
  doc.rect(x0, y, W, 70).stroke(LINHA);
  doc.fillColor(AZUL).font("Helvetica-Bold").fontSize(9).text("AUTORIZAÇÃO DA LIDERANÇA", x0 + 8, y + 6);
  doc.fillColor("#000").font("Helvetica").fontSize(9)
    .text(t.status === "AUTORIZADA" || t.status === "QUITADA" ? `Autorizado por ${t.autorizado_por || "—"} em ${t.autorizado_em ? fmtBR(new Date(t.autorizado_em).toISOString().slice(0, 10)) : "—"}.` : "(  ) Autorizado    (  ) Não autorizado", x0 + 8, y + 22);
  doc.moveTo(x0 + W / 2, y + 55).lineTo(x0 + W - 15, y + 55).stroke("#000");
  doc.fontSize(8).text("Assinatura e carimbo", x0 + W / 2, y + 58, { width: W / 2 - 15, align: "center" });

  const agora = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  doc.rect(x0, doc.page.height - 50, W, 2).fill(AZUL);
  doc.fillColor("#555").font("Helvetica").fontSize(7)
    .text(`ASELC – Associação de Saúde, Esporte, Lazer e Cultura · Emitido em ${fmtBR(agora.slice(0, 10))} às ${agora.slice(11, 16)}`, x0, doc.page.height - 44, { width: W, align: "center" });
  doc.end();
}

module.exports = { registrarTrocas, conferirTroca, diasUteisEntre };
