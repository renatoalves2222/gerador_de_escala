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

function periodoDoRegime(regime) {
  if (regime === "doze36Noturno" || regime === "doze48Noturno") return "noturno";
  if (regime === "doze36Diurno" || regime === "doze48Diurno") return "diurno";
  return "administrativo";
}

// Calcula uma linha (colaborador × dias).
// overrides: { 'YYYY-MM-DD': codigo } (cliques na grade de uma escala gerada)
function calcularLinha(colab, dias, base, ocorrencias, overrides) {
  const codigos = [];
  const marcas = []; // 'ocorrencia' | 'ajuste' | null
  const previstos = [];
  dias.forEach((dia) => {
    const b = codigoBase(colab, dia, base.ctx);
    previstos.push(b);
    let codigo = b;
    let marca = null;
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
  return { codigos, marcas, previstos, dia16 };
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

    const l = calcularLinha(c, dias, base, ocorr[c.id], ovMap[c.id]);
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

module.exports = { UNIDADE_PADRAO, listaDias, fimDoPeriodo, carregarUnidade, carregarOcorrencias, calcularLinha, periodoDoRegime, montarPainel };
