// Cópia única dos dados da UPA Terra Firme das tabelas antigas (colaboradores,
// escalas/alocações/ajustes, ocorrências, legenda, feriados) para o Controle de
// Escala (cde_docs, unidade TERRA_FIRME). As tabelas antigas não são alteradas:
// a tela antiga continua em /antigo e serve de caminho de volta.
const { pool } = require("./db");
const { ancoraParidade, codigoBase, GRUPOS_48 } = require("./regimes");
const { carregarUnidade } = require("./calculo");

const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const soma = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const serial = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse("1899-12-30T00:00:00Z")) / 86400000);

function plantaoDe(c) {
  const noturno = /Noturno$/.test(c.regime);
  if (c.regime === "doze36Diurno" || c.regime === "doze36Noturno") {
    if (!c.grupo || !["par", "impar"].includes(c.grupo)) return { periodo: noturno ? "NOTURNO" : "DIURNO", turno: "", ancora: "" };
    const ancora = isoLocal(ancoraParidade(c));
    return { periodo: noturno ? "NOTURNO" : "DIURNO", turno: Number(ancora.slice(8)) % 2 ? "IMPAR" : "PAR", ancora };
  }
  if (c.regime === "doze48Diurno" || c.regime === "doze48Noturno") {
    let turno = GRUPOS_48.includes(c.grupo) ? c.grupo : "";
    if (!turno && c.ciclo_inicio) turno = GRUPOS_48[((serial(c.ciclo_inicio) % 3) + 3) % 3];
    return { periodo: noturno ? "NOTURNO" : "DIURNO", turno };
  }
  if (c.regime === "parcial4h") return { periodo: "ADMINISTRATIVO", turno: "SEGSEX4" };
  return { periodo: "ADMINISTRATIVO", turno: "SEGSEX" };
}

async function migrarTerraFirme() {
  const { rows: ja } = await pool.query("SELECT 1 FROM cde_docs WHERE unidade = 'TERRA_FIRME' LIMIT 1");
  if (ja[0]) return;
  const U = await carregarUnidade("TERRA_FIRME");
  if (!U) return;
  const cfgAntiga = U.unidade.config || {};
  const { rows: colabs } = await pool.query("SELECT * FROM colaboradores WHERE unidade = 'TERRA_FIRME'");
  const { rows: setoresU } = await pool.query("SELECT setor FROM unidade_setores WHERE unidade = 'TERRA_FIRME' ORDER BY setor");
  const setores = [...new Set([...setoresU.map((s) => s.setor), ...colabs.map((c) => c.setor).filter(Boolean)])].sort();

  const config = {
    unidade: cfgAntiga.nomeCabecalho || "UPA TERRA FIRME",
    tituloEscala: cfgAntiga.tituloEscala || "ESCALA DE TRABALHO",
    formulario: cfgAntiga.tituloFormulario || "", codigoFormulario: cfgAntiga.codigoFormulario || "",
    endereco: [cfgAntiga.endereco, cfgAntiga.cep].filter(Boolean).join(" · "),
    diaInicio: 21,
    horarios: { DIURNO: "07:00 ÀS 19:00", NOTURNO: "19:00 ÀS 07:00", ADMINISTRATIVO: "08:00 ÀS 17:00" },
    horasPorPlantao: cfgAntiga.horasPorPlantao || 12,
    obs: cfgAntiga.obs || "",
    assinaturas: cfgAntiga.assinaturas && cfgAntiga.assinaturas.length ? cfgAntiga.assinaturas : ["RESPONSÁVEL PELO SETOR", "COORD. ADM. DE PESSOAL", "DIRETOR GERAL"],
    setores,
    legenda: U.legenda.map((l) => ({ codigo: l.codigo, descricao: l.descricao, fundo: l.cor_fundo, texto: l.cor_texto, fixo: l.fixo })),
    feriados: U.feriados.map((f) => ({ data: f.dia, descricao: f.descricao })),
    regra12x36: "continua",
    codigosSimples: false,
    migradoEm: new Date().toISOString(),
  };
  const docs = [{ colecao: "config", id: "config", dados: config }];
  const porId = {};
  colabs.forEach((c) => {
    const p = plantaoDe(c);
    const doc = {
      id: c.id, nome: c.nome, matricula: c.matricula || c.chapa || "", registro: c.coren || "", funcao: c.cargo || "", setor: c.setor,
      supervisor: c.supervisor || "", periodo: p.periodo, turno: p.turno, ancora: p.ancora || "", horario: c.horario_proprio || "",
      ordem: c.ordem === null || c.ordem === undefined ? "" : c.ordem, fimExperiencia: c.fim_experiencia || "", medidaDisciplinar: c.medida_disciplinar || "",
      ativo: c.situacao === "A", chapa: c.chapa || "",
    };
    porId[c.id] = c;
    docs.push({ colecao: "colaboradores", id: c.id, dados: doc });
  });

  // ajustes feitos à mão nas escalas antigas → ocorrências (só o que difere do padrão)
  const { rows: ov } = await pool.query(`
    SELECT a.colaborador_id, o.dia, o.codigo FROM overrides o
    JOIN alocacoes a ON a.id = o.alocacao_id JOIN escalas e ON e.id = a.escala_id
    WHERE e.unidade = 'TERRA_FIRME' ORDER BY e.criado_em, o.dia`);
  const ajustes = {};
  ov.forEach((r) => { if (porId[r.colaborador_id]) (ajustes[r.colaborador_id] = ajustes[r.colaborador_id] || {})[r.dia] = r.codigo; });
  const agora = new Date().toISOString();
  Object.entries(ajustes).forEach(([cid, dias]) => {
    const c = porId[cid];
    const lista = Object.keys(dias).sort().filter((d) => dias[d] !== codigoBase(c, d, U.ctx));
    let ini = null, fim = null, cod = null;
    const fecha = () => { if (ini) docs.push({ colecao: "ocorrencias", id: `aj_${cid}_${ini}`, dados: { id: `aj_${cid}_${ini}`, tipo: "OCORRENCIA", colaboradorId: cid, inicio: ini, fim, codigo: cod, obs: "Ajuste da escala antiga", criadoEm: agora } }); };
    lista.forEach((d) => {
      if (ini && dias[d] === cod && soma(fim, 1) === d) { fim = d; return; }
      fecha(); ini = d; fim = d; cod = dias[d];
    });
    fecha();
  });
  // ocorrências lançadas na tela antiga (lançadas depois dos ajustes, valem por cima)
  const { rows: ocs } = await pool.query("SELECT o.* FROM ocorrencias o JOIN colaboradores c ON c.id = o.colaborador_id WHERE c.unidade = 'TERRA_FIRME' ORDER BY o.criado_em");
  ocs.forEach((o, i) => docs.push({ colecao: "ocorrencias", id: o.id, dados: {
    id: o.id, tipo: "OCORRENCIA", colaboradorId: o.colaborador_id, inicio: o.inicio, fim: o.fim, codigo: o.codigo, obs: o.obs || "",
    criadoEm: new Date(new Date(agora).getTime() + 1000 + i).toISOString(),
  } }));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const d of docs) {
      await client.query("INSERT INTO cde_docs (unidade, colecao, id, dados, atualizado_por) VALUES ('TERRA_FIRME',$1,$2,$3,'migração') ON CONFLICT DO NOTHING",
        [d.colecao, String(d.id), JSON.stringify(d.dados)]);
    }
    await client.query("COMMIT");
    console.log(`Terra Firme copiada para o Controle de Escala: ${colabs.length} colaboradores, ${docs.filter((d) => d.colecao === "ocorrencias").length} ocorrências.`);
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}

module.exports = { migrarTerraFirme, plantaoDe };
