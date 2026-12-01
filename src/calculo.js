// Cálculo da escala por unidade: regra do regime + feriados + ocorrências + ajustes,
// destaque do 16º plantão e indicadores do Painel Geral (presença e cobertura).
const { pool } = require("./db");
const { REGIMES, codigoBase, precisaConfiguracao } = require("./regimes");

const UNIDADE_PADRAO = "TERRA_FIRME";

function listaDias(inicioISO, fimISO) {
  const dias = [];
  const d = new Date(inicioISO + "T00:00:00Z");
  const fim = new Date(fimISO + "T00:00:00Z");
  while (d <= fim) {
    dias.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dias;
}

// fim do período: dia 20 do mês seguinte ao início
function fimDoPeriodo(inicioISO) {
  const [ano, mes] = inicioISO.split("-").map(Number);
  const f = new Date(Date.UTC(ano, mes, 20));
  return f.toISOString().slice(0, 10);
}

async function carregarUnidade(unidadeId) {
  const id = unidadeId || UNIDADE_PADRAO;
  const { rows: u } = await pool.query("SELECT * FROM unidades WHERE id = $1", [id]);
  if (!u[0]) return null;
  const { rows: legenda } = await pool.query("SELECT * FROM legenda WHERE unidade = $1 ORDER BY fixo DESC, codigo", [id]);
  const { rows: feriados } = await pool.query("SELECT dia, descricao FROM feriados WHERE unidade = $1 ORDER BY dia", [id]);
  const unidade = u[0];
  return {
    unidade,
    legenda,
    feriados,
    ctx: {
      regraParidade: unidade.regra_paridade,
      codigosSimples: !!(unidade.config && unidade.config.codigosSimples),
      feriados: new Set(feriados.map((f) => f.dia)),
    },
    contaDe: Object.fromEntries(legenda.map((l) => [l.codigo, l.conta])),
  };
}

// Ocorrências de uma lista de colaboradores que tocam o período, mais antigas primeiro
// (a última lançada vence quando duas caem no mesmo dia).
async function carregarOcorrencias(colabIds, inicioISO, fimISO) {
  if (!colabIds.length) return {};
  const { rows } = await pool.query(
    `SELECT * FROM ocorrencias WHERE colaborador_id = ANY($1) AND inicio <= $3 AND fim >= $2 ORDER BY criado_em`,
    [colabIds, inicioISO, fimISO]
  );
  const mapa = {};
  rows.forEach((o) => { (mapa[o.colaborador_id] = mapa[o.colaborador_id] || []).push(o); });
  return mapa;
}

// Trocas que valem na escala: autorizada e quitada aplicam os dois dias;
// descumprida aplica só o dia cedido (a devolução não aconteceu).
const STATUS_TROCA_ATIVA = ["AUTORIZADA", "QUITADA", "DESCUMPRIDA"];
function numeroTroca(n) { return "TR-" + String(n).padStart(4, "0"); }
async function carregarTrocas(colabIds, inicioISO, fimISO, excluirId) {
  if (!colabIds.length) return {};
  const { rows } = await pool.query(
    `SELECT * FROM trocas WHERE status = ANY($1) AND (solicitante_id = ANY($2) OR substituto_id = ANY($2))
       AND ((data_cedida BETWEEN $3 AND $4) OR (data_devolucao BETWEEN $3 AND $4))
       AND ($5::uuid IS NULL OR id <> $5)`,
    [STATUS_TROCA_ATIVA, colabIds, inicioISO, fimISO, excluirId || null]
  );
  const mapa = {};
  const marcar = (colabId, dia, codigo, numero) => { (mapa[colabId] = mapa[colabId] || {})[dia] = { codigo, numero }; };
  rows.forEach((t) => {
    const num = numeroTroca(t.numero);
    marcar(t.solicitante_id, t.data_cedida, "FT", num);
    marcar(t.substituto_id, t.data_cedida, "PT", num);
    if (t.status !== "DESCUMPRIDA") {
      marcar(t.substituto_id, t.data_devolucao, "FT", num);
      marcar(t.solicitante_id, t.data_devolucao, "PT", num);
    }
  });
  return mapa;
}

function periodoDoRegime(regime) {
  if (regime === "doze36Noturno" || regime === "doze48Noturno") return "noturno";
  if (regime === "doze36Diurno" || regime === "doze48Diurno") return "diurno";
  return "administrativo";
}

// Calcula uma linha (colaborador × dias).
// overrides: { 'YYYY-MM-DD': codigo } (cliques na grade de uma escala gerada)
// trocas: { 'YYYY-MM-DD': { codigo: 'FT'|'PT', numero } } (trocas de plantão autorizadas)
// Prioridade: regra do regime → troca → ocorrência → ajuste na grade.
function calcularLinha(colab, dias, base, ocorrencias, overrides, trocas) {
  const codigos = [];
  const marcas = []; // 'troca' | 'ocorrencia' | 'ajuste' | null
  const refs = []; // número da troca no dia (TR-0001), quando houver
  const previstos = [];
  dias.forEach((dia) => {
    const b = codigoBase(colab, dia, base.ctx);
    previstos.push(b);
    let codigo = b;
    let marca = null;
    const t = trocas && trocas[dia];
    if (t) { codigo = t.codigo; marca = "troca"; }
    refs.push(t ? t.numero : null);
    (ocorrencias || []).forEach((o) => {
      if (o.inicio <= dia && o.fim >= dia) { codigo = o.codigo; marca = "ocorrencia"; }
    });
    if (overrides && overrides[dia]) { codigo = overrides[dia]; marca = "ajuste"; }
    codigos.push(codigo);
    marcas.push(marca);
  });
  // 16º plantão: dia em que o plantonista 12x36 completa o 16º plantão trabalhado
  // no período (acontece no turno ímpar em período de 31 dias)
  let cont = 0;
  let dia16 = null;
  const ehPlantonista = REGIMES[colab.regime] && REGIMES[colab.regime].tipo === "paridade";
  if (ehPlantonista) codigos.forEach((c, i) => {
    if (base.contaDe[c] === "plantao") {
      cont++;
      if (cont === 16 && dia16 === null) dia16 = i;
    }
  });
  return { codigos, marcas, previstos, dia16, refs };
}

// Indicadores do Painel Geral para uma unidade e um período (21 → 20)
async function montarPainel(unidadeId, inicioISO, filtroSetor) {
  const base = await carregarUnidade(unidadeId);
  if (!base) return null;
  const fimISO = fimDoPeriodo(inicioISO);
  const dias = listaDias(inicioISO, fimISO);

  const params = [base.unidade.id];
  let sql = "SELECT * FROM colaboradores WHERE unidade = $1 AND situacao = 'A'";
  if (filtroSetor) { params.push(filtroSetor); sql += " AND setor = $2"; }
  sql += " ORDER BY setor, cargo, nome";
  const { rows: colabs } = await pool.query(sql, params);

  const ocorr = await carregarOcorrencias(colabs.map((c) => c.id), inicioISO, fimISO);
  const trocasMap = await carregarTrocas(colabs.map((c) => c.id), inicioISO, fimISO);
  // ajustes feitos nas escalas geradas que cobrem o período
  const { rows: ovs } = await pool.query(
    `SELECT a.colaborador_id, o.dia, o.codigo FROM overrides o
       JOIN alocacoes a ON a.id = o.alocacao_id
       JOIN escalas e ON e.id = a.escala_id
     WHERE e.unidade = $1 AND o.dia BETWEEN $2 AND $3`,
    [base.unidade.id, inicioISO, fimISO]
  );
  const ovMap = {};
  ovs.forEach((o) => { (ovMap[o.colaborador_id] = ovMap[o.colaborador_id] || {})[o.dia] = o.codigo; });

  const cobertura = dias.map((dia) => ({ dia, diurno: 0, noturno: 0, administrativo: 0 }));
  const totaisCodigo = {};
  const presenca = [];
  const alertas = { semMatricula: [], semConfiguracao: [], plantao16: [], diasSemCobertura: [] };
  const contagem = { ativos: colabs.length, diurno: 0, noturno: 0, administrativo: 0, plantoesProgramados: 0 };

  colabs.forEach((c) => {
    const periodo = periodoDoRegime(c.regime);
    contagem[periodo]++;
    if (!c.matricula && !c.chapa) alertas.semMatricula.push({ id: c.id, nome: c.nome, setor: c.setor });
    if (precisaConfiguracao(c)) { alertas.semConfiguracao.push({ id: c.id, nome: c.nome, setor: c.setor }); return; }

    const l = calcularLinha(c, dias, base, ocorr[c.id], ovMap[c.id], trocasMap[c.id]);
    let previstos = 0, cumpridos = 0;
    const ausencias = {};
    l.codigos.forEach((cod, i) => {
      const prevPlantao = base.contaDe[l.previstos[i]] === "plantao";
      const conta = base.contaDe[cod];
      if (prevPlantao) contagem.plantoesProgramados++;
      if (cod !== l.previstos[i]) totaisCodigo[cod] = (totaisCodigo[cod] || 0) + 1;
      if (conta === "plantao") {
        cobertura[i][periodo]++;
        cumpridos++;
      }
      if (prevPlantao && conta !== "ferias") {
        previstos++;
        if (conta !== "plantao") ausencias[cod] = (ausencias[cod] || 0) + 1;
      }
    });
    presenca.push({
      id: c.id, nome: c.nome, setor: c.setor, cargo: c.cargo, periodo,
      previstos, cumpridos, ausencias,
      percentual: previstos ? Math.round((cumpridos / previstos) * 1000) / 10 : null,
    });
    if (l.dia16 !== null) alertas.plantao16.push({ id: c.id, nome: c.nome, setor: c.setor, dia: dias[l.dia16] });
  });

  ["diurno", "noturno"].forEach((p) => {
    if (!contagem[p]) return;
    cobertura.forEach((cb) => { if (cb[p] === 0) alertas.diasSemCobertura.push({ dia: cb.dia, periodo: p }); });
  });

  // trocas: aguardando autorização e devoluções vencidas
  const hoje = new Date().toISOString().slice(0, 10);
  const { rows: trs } = await pool.query(
    `SELECT t.*, s.nome AS solicitante_nome, b.nome AS substituto_nome FROM trocas t
       JOIN colaboradores s ON s.id = t.solicitante_id JOIN colaboradores b ON b.id = t.substituto_id
     WHERE t.unidade = $1 AND (t.status = 'SOLICITADA' OR (t.status = 'AUTORIZADA' AND t.data_devolucao < $2))`,
    [base.unidade.id, hoje]
  );
  alertas.trocasAguardando = trs.filter((t) => t.status === "SOLICITADA").map((t) => ({ numero: numeroTroca(t.numero), solicitante: t.solicitante_nome, substituto: t.substituto_nome, data: t.data_cedida }));
  alertas.trocasVencidas = trs.filter((t) => t.status === "AUTORIZADA").map((t) => ({ numero: numeroTroca(t.numero), solicitante: t.solicitante_nome, substituto: t.substituto_nome, data: t.data_devolucao }));

  const totPrev = presenca.reduce((s, p) => s + p.previstos, 0);
  const totCump = presenca.reduce((s, p) => s + p.cumpridos, 0);
  return {
    unidade: { id: base.unidade.id, nome: base.unidade.nome },
    inicio: inicioISO, fim: fimISO, dias,
    contagem,
    presencaGeral: totPrev ? Math.round((totCump / totPrev) * 1000) / 10 : null,
    presenca,
    cobertura,
    totaisCodigo,
    alertas,
    legenda: base.legenda,
  };
}

module.exports = { UNIDADE_PADRAO, STATUS_TROCA_ATIVA, numeroTroca, listaDias, fimDoPeriodo, carregarUnidade, carregarOcorrencias, carregarTrocas, calcularLinha, periodoDoRegime, montarPainel };
