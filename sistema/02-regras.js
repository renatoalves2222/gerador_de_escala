// =====================================================================
// Regras da escala
// =====================================================================
const PERIODOS = ["DIURNO", "NOTURNO", "ADMINISTRATIVO"];
const JORNADAS = { "12x36": ["IMPAR", "PAR"], "12x48": ["A", "B", "C"], ADM: ["SEGSEX", "SEGSEX4"] };
const ROTULO_TURNO = { IMPAR: "Ímpar", PAR: "Par", A: "A", B: "B", C: "C", SEGSEX: "Seg a Sex", SEGSEX4: "Seg a Sex (parcial 4h)" };
const ROTULO_JORNADA = { "12x36": "12x36", "12x48": "12x48", ADM: "Administrativo" };

function jornadaDoTurno(turno) { return Object.keys(JORNADAS).find((j) => JORNADAS[j].includes(turno)) || null; }
function rotuloPlantao(p) {
  if (!p || !p.turno) return "Sem plantão";
  const j = jornadaDoTurno(p.turno);
  if (j === "ADM") return p.turno === "SEGSEX4" ? "Administrativo parcial (4h)" : "Administrativo Seg a Sex";
  const per = p.periodo === "NOTURNO" ? "Noturno" : p.periodo === "ADMINISTRATIVO" ? "Administrativo" : "Diurno";
  return `${per} ${j} ${ROTULO_TURNO[p.turno]}`;
}
function rotuloCurto(p) { // "Diurno Par"
  if (!p || !p.turno) return "—";
  if (p.turno === "SEGSEX") return "Administrativo";
  if (p.turno === "SEGSEX4") return "Parcial 4h";
  return `${p.periodo === "NOTURNO" ? "Noturno" : "Diurno"} ${ROTULO_TURNO[p.turno]}`;
}

// Plantão vigente numa data: o do cadastro, trocado pelas mudanças de plantão (tipo MUDANCA)
function mudancasDe(colabId) {
  return S.dados.ocorrencias.filter((o) => o.tipo === "MUDANCA" && o.colaboradorId === colabId).sort((a, b) => (a.aPartir < b.aPartir ? -1 : a.aPartir > b.aPartir ? 1 : (a.criadoEm || "") < (b.criadoEm || "") ? -1 : 1));
}
// 12x36 contínuo (Terra Firme): "âncora" = um dia de trabalho; dali em diante alterna dia sim, dia não.
const regraContinua = () => cfg().regra12x36 === "continua";
function ancoraPara(turno, ref) { // primeiro dia a partir de ref cujo dia do mês tem a paridade do turno
  let d = ref;
  for (let k = 0; k < 3; k++, d = D.soma(d, 1)) if ((D.dia(d) % 2 === 1) === (turno === "IMPAR")) return d;
  return ref;
}
function trabalhaContinuo(ancora, iso) { return ((D.diff(ancora, iso) % 2) + 2) % 2 === 0; }
// paridade exibida numa data: a do primeiro dia trabalhado a partir dela
function turnoExibido(ancora, iso) { const d = trabalhaContinuo(ancora, iso) ? iso : D.soma(iso, 1); return D.dia(d) % 2 ? "IMPAR" : "PAR"; }
function plantaoEm(c, iso) {
  let p = { periodo: c.periodo, turno: c.turno, horario: c.horario, ancora: c.ancora || "" };
  mudancasDe(c.id).forEach((m) => { if (m.aPartir <= iso) p = { periodo: m.periodo, turno: m.turno, horario: m.horario || "", ancora: m.ancora || "" }; });
  if (regraContinua() && p.ancora && (p.turno === "IMPAR" || p.turno === "PAR")) p.turno = turnoExibido(p.ancora, iso);
  return p;
}
function horarioDe(p) { return (p && p.horario) || cfg().horarios[p && p.periodo] || ""; }

const feriadosSet = () => new Set(cfg().feriados.map((f) => f.data));
function feriadoDe(iso) { const f = cfg().feriados.find((x) => x.data === iso); return f ? f.descricao : null; }

// trabalha pelo turno?
function trabalhaTurno(turno, iso, feriados, ancora) {
  if ((turno === "IMPAR" || turno === "PAR") && ancora && regraContinua()) return trabalhaContinuo(ancora, iso);
  if (turno === "IMPAR") return D.dia(iso) % 2 === 1;
  if (turno === "PAR") return D.dia(iso) % 2 === 0;
  if (["A", "B", "C"].includes(turno)) return D.serialExcel(iso) % 3 === ["A", "B", "C"].indexOf(turno);
  if (turno === "SEGSEX" || turno === "SEGSEX4") { const w = D.dow(iso); return w >= 1 && w <= 5 && !feriados.has(iso); }
  return false;
}
// código de trabalho pelo plantão: PD/PN (ou PD48/PN48, EXP, EXP4 quando a unidade não usa códigos simples)
function codigoTrabalho(p) {
  const noite = p.periodo === "NOTURNO";
  if (cfg().codigosSimples === false) {
    if (p.turno === "SEGSEX") return "EXP";
    if (p.turno === "SEGSEX4") return "EXP4";
    if (["A", "B", "C"].includes(p.turno)) return noite ? "PN48" : "PD48";
  }
  return noite ? "PN" : "PD";
}
// código gerado pela escala (sem ocorrências): PD, PN, F ou FF
function codigoBase(c, iso, feriados) {
  const p = plantaoEm(c, iso);
  if (!p.turno) return "F";
  if (trabalhaTurno(p.turno, iso, feriados, p.ancora)) return codigoTrabalho(p);
  return feriados.has(iso) ? "FF" : "F";
}

// ---------- período ----------
function periodoAtual(offset = 0) {
  const di = Number(cfg().diaInicio) || 21;
  const h = D.hoje();
  let [a, m] = h.split("-").map(Number);
  if (D.dia(h) < di) m -= 1;
  const ini = D.iso(new Date(Date.UTC(a, m - 1 + offset, di)));
  const fim = D.soma(D.somaMes(ini, 1), -1);
  const mesIni = MESES[Number(ini.slice(5, 7)) - 1], mesFim = MESES[Number(fim.slice(5, 7)) - 1];
  return { ini, fim, dias: D.lista(ini, fim), mesRef: mesFim, ano: fim.slice(0, 4), rotulo: `${mesIni}/${mesFim}`, nome: `${mesFim} ${fim.slice(0, 4)}` };
}

// ---------- trocas → FT/PT ----------
const STATUS_TROCA_NA_ESCALA = ["AUTORIZADA", "QUITADA", "DESCUMPRIDA"];
function numeroTroca(n) { return "TR-" + String(n).padStart(4, "0"); }
function marcasTroca(colabId) {
  const m = {};
  S.dados.trocas.forEach((t) => {
    if (!STATUS_TROCA_NA_ESCALA.includes(t.status)) return;
    const num = numeroTroca(t.numero);
    if (t.solicitanteId === colabId) m[t.dataCedida] = { codigo: "FT", troca: num };
    if (t.substitutoId === colabId) m[t.dataCedida] = { codigo: "PT", troca: num };
    if (t.status !== "DESCUMPRIDA") {
      if (t.substitutoId === colabId) m[t.dataDevolucao] = { codigo: "FT", troca: num };
      if (t.solicitanteId === colabId) m[t.dataDevolucao] = { codigo: "PT", troca: num };
    }
  });
  return m;
}

// ---------- linha da escala de um colaborador ----------
// cada dia: { codigo, base, ocorrencia (id), troca (TR-...), mudanca (bool), feriado }
function linhaEscala(c, dias) {
  const fer = feriadosSet();
  const ocs = S.dados.ocorrencias.filter((o) => o.tipo !== "MUDANCA" && o.colaboradorId === c.id).sort((a, b) => ((a.criadoEm || "") < (b.criadoEm || "") ? -1 : 1));
  const trocas = marcasTroca(c.id);
  const mud = new Set(mudancasDe(c.id).map((m) => m.aPartir));
  const out = dias.map((iso) => {
    const base = codigoBase(c, iso, fer);
    const cel = { iso, base, codigo: base, mudanca: mud.has(iso), feriado: fer.has(iso) };
    if (trocas[iso]) { cel.codigo = trocas[iso].codigo; cel.troca = trocas[iso].troca; }
    ocs.forEach((o) => { if (o.inicio <= iso && (o.fim || o.inicio) >= iso) { cel.codigo = o.codigo; cel.ocorrencia = o.id; } });
    return cel;
  });
  // 16º plantão
  let n = 0;
  out.forEach((cel) => { if (CODIGOS_PLANTAO.includes(cel.codigo)) { n++; if (n === 16) cel.p16 = true; } });
  return out;
}
const ehPlantao = (cod) => CODIGOS_PLANTAO.includes(cod);
const ehFolga = (cod) => CODIGOS_FOLGA.includes(cod);

// ---------- filtros ----------
function colaboradoresFiltrados(periodo, opts = {}) {
  const f = S.filtros;
  return S.dados.colaboradores.filter((c) => {
    if (!opts.incluirInativos && c.ativo === false) return false;
    if (S.setor && c.setor !== S.setor) return false;
    if (f.supervisor === "__sem" && c.supervisor) return false;
    if (f.supervisor && f.supervisor !== "__sem" && c.supervisor !== f.supervisor) return false;
    if (f.funcao && c.funcao !== f.funcao) return false;
    if (f.plantao && rotuloPlantao(plantaoEm(c, periodo.ini)) !== f.plantao) return false;
    return true;
  }).sort(ordenarColab);
}
function ordenarColab(a, b) {
  const oa = a.ordem === "" || a.ordem === undefined || a.ordem === null ? 9999 : Number(a.ordem);
  const ob = b.ordem === "" || b.ordem === undefined || b.ordem === null ? 9999 : Number(b.ordem);
  return oa - ob || String(a.nome).localeCompare(String(b.nome));
}
function colabPorId(id) { return S.dados.colaboradores.find((c) => c.id === id); }

// ---------- indicadores ----------
function presencaDe(c, linha) {
  let previstos = 0, cumpridos = 0; const aus = {};
  linha.forEach((cel) => {
    const prevPlantao = ehPlantao(cel.base);
    if (ehPlantao(cel.codigo)) cumpridos++;
    if (prevPlantao && cel.codigo !== "FE") {
      previstos++;
      if (!ehPlantao(cel.codigo)) aus[cel.codigo] = (aus[cel.codigo] || 0) + 1;
    }
  });
  return { previstos, cumpridos, aus, pct: previstos ? Math.round((cumpridos / previstos) * 1000) / 10 : null };
}
const corPct = (p) => (p === null ? "var(--fraco)" : p >= 95 ? "var(--verde)" : p >= 85 ? "var(--laranja)" : "var(--vermelho)");

function calcularPeriodo(periodo) {
  const colabs = colaboradoresFiltrados(periodo);
  const linhas = colabs.map((c) => ({ c, plantao: plantaoEm(c, periodo.ini), dias: linhaEscala(c, periodo.dias) }));
  const cobertura = periodo.dias.map(() => ({ DIURNO: 0, NOTURNO: 0, ADMINISTRATIVO: 0 }));
  const totais = {};
  let programados = 0;
  linhas.forEach((l) => {
    l.dias.forEach((cel, i) => {
      const p = plantaoEm(l.c, cel.iso);
      if (ehPlantao(cel.codigo)) cobertura[i][p.periodo || "DIURNO"]++;
      if (ehPlantao(cel.base)) programados++;
      if (cel.codigo !== cel.base && !["F", ...CODIGOS_PLANTAO.filter((k) => k !== "PT")].includes(cel.codigo)) totais[cel.codigo] = (totais[cel.codigo] || 0) + 1;
    });
    l.presenca = presencaDe(l.c, l.dias);
  });
  const prev = linhas.reduce((s, l) => s + l.presenca.previstos, 0);
  const cump = linhas.reduce((s, l) => s + l.presenca.cumpridos, 0);
  return { linhas, cobertura, totais, programados, presenca: prev ? Math.round((cump / prev) * 1000) / 10 : null };
}

// ---------- trocas: conferência das regras ----------
function regrasTroca() {
  const t = cfg().troca;
  if (t.usarRegraUnidade) return { antecedencia: Number(t.regraUnidade.antecedenciaDiasUteis), prazoDias: Number(t.regraUnidade.prazoDevolucaoDias), prazoTxt: `${t.regraUnidade.prazoDevolucaoDias} dias`, max: Number(t.maxPorMes) };
  return { antecedencia: Number(t.antecedenciaDiasUteis), prazoMeses: Number(t.prazoDevolucaoMeses), prazoTxt: `${t.prazoDevolucaoMeses} meses`, max: Number(t.maxPorMes) };
}
function prazoMaximo(cedida) {
  const r = regrasTroca();
  return r.prazoDias ? D.soma(cedida, r.prazoDias) : D.somaMes(cedida, r.prazoMeses);
}
function diasUteisEntre(a, b) { // exclusive nas duas pontas
  const fer = feriadosSet(); let n = 0;
  for (let d = D.soma(a, 1); d < b; d = D.soma(d, 1)) { const w = D.dow(d); if (w !== 0 && w !== 6 && !fer.has(d)) n++; }
  return n;
}
function codigoEm(c, iso, ignorarTrocaId) {
  // código efetivo sem a própria troca (para conferir se gera hora extra)
  const salvo = S.dados.trocas;
  if (ignorarTrocaId) S.dados.trocas = salvo.filter((t) => t.id !== ignorarTrocaId);
  try { return linhaEscala(c, [iso])[0].codigo; } finally { S.dados.trocas = salvo; }
}
function seguidos(c, iso, ignorarTrocaId) {
  let n = 1;
  for (let d = D.soma(iso, -1), k = 0; k < 6 && ehPlantao(codigoEm(c, d, ignorarTrocaId)); d = D.soma(d, -1), k++) n++;
  for (let d = D.soma(iso, 1), k = 0; k < 6 && ehPlantao(codigoEm(c, d, ignorarTrocaId)); d = D.soma(d, 1), k++) n++;
  return n;
}
const STATUS_TROCA_ATIVA = ["SOLICITADA", "AUTORIZADA", "QUITADA", "DESCUMPRIDA"];
function conferirTroca(t) {
  const itens = [];
  const add = (regra, ok, detalhe, obrigatoria = true, soAlerta = false) => itens.push({ regra, st: ok ? "ok" : soAlerta ? "alerta" : "erro", detalhe, obrigatoria });
  const sol = colabPorId(t.solicitanteId), sub = colabPorId(t.substitutoId);
  if (!sol || !sub || !t.dataCedida || !t.dataDevolucao) {
    add("Dados completos", false, "Informe quem cede, quem assume, a data cedida e a data da devolução.");
    return { itens, pode: false };
  }
  const r = regrasTroca(), tc = cfg().troca;
  const solicitacao = t.dataSolicitacao || D.hoje();
  if (sol.id === sub.id) add("Colaboradores diferentes", false, "Quem cede e quem assume precisam ser pessoas diferentes.");
  add("Plantão cedido dentro do período do piloto", t.dataCedida >= tc.pilotoInicio && t.dataCedida <= tc.pilotoFim, `Piloto de ${D.br(tc.pilotoInicio)} a ${D.br(tc.pilotoFim)}.`, false, true);
  const uteis = diasUteisEntre(solicitacao, t.dataCedida);
  add(`Antecedência mínima de ${r.antecedencia} dias úteis`, uteis >= r.antecedencia, `${uteis} dia(s) útil(eis) entre a solicitação (${D.br(solicitacao)}) e o plantão cedido.`);
  const lim = prazoMaximo(t.dataCedida);
  add(`Devolução depois do plantão cedido e em até ${r.prazoTxt}`, t.dataDevolucao > t.dataCedida && t.dataDevolucao <= lim, `Prazo máximo: ${D.br(lim)}.`);
  const pS = plantaoEm(sol, t.dataCedida), pB = plantaoEm(sub, t.dataCedida);
  add("Mesma função", up(sol.funcao) === up(sub.funcao), `${sol.funcao || "—"} × ${sub.funcao || "—"}`);
  add("Mesmo turno", pS.periodo === pB.periodo, `${pS.periodo || "—"} × ${pB.periodo || "—"}`);
  add("Mesma carga horária", jornadaDoTurno(pS.turno) === jornadaDoTurno(pB.turno), `${rotuloPlantao(pS)} × ${rotuloPlantao(pB)}`);
  const cS1 = codigoEm(sol, t.dataCedida, t.id), cB1 = codigoEm(sub, t.dataCedida, t.id);
  add("Sem hora extra no dia cedido", ehPlantao(cS1) && !ehPlantao(cB1), `${sol.nome}: ${cS1} · ${sub.nome}: ${cB1} (quem cede escalado, quem assume de folga).`);
  const cS2 = codigoEm(sol, t.dataDevolucao, t.id), cB2 = codigoEm(sub, t.dataDevolucao, t.id);
  add("Sem hora extra na devolução", ehPlantao(cB2) && !ehPlantao(cS2), `${sub.nome}: ${cB2} · ${sol.nome}: ${cS2} (substituto escalado, solicitante de folga).`);
  const sB = seguidos(sub, t.dataCedida, t.id), sS = seguidos(sol, t.dataDevolucao, t.id);
  add("Descanso (menos de 3 plantões seguidos)", sB < 3 && sS < 3, sB >= 3 || sS >= 3 ? `${sB >= 3 ? `${sub.nome}: ${sB} seguidos. ` : ""}${sS >= 3 ? `${sol.nome}: ${sS} seguidos.` : ""}` : "OK.", false, true);
  const mes = t.dataCedida.slice(0, 7);
  [sol, sub].forEach((c) => {
    const n = S.dados.trocas.filter((x) => x.id !== t.id && STATUS_TROCA_ATIVA.includes(x.status) && x.dataCedida.slice(0, 7) === mes && (x.solicitanteId === c.id || x.substitutoId === c.id)).length;
    add(`No máximo ${r.max} trocas no mês — ${c.nome}`, n < r.max, `${n} troca(s) em ${mes.slice(5)}/${mes.slice(0, 4)}.`);
  });
  [sol, sub].forEach((c) => {
    const pend = S.dados.trocas.filter((x) => x.id !== t.id && x.status === "AUTORIZADA" && (x.solicitanteId === c.id || x.substitutoId === c.id));
    add(`Sem plantão pendente de devolução — ${c.nome}`, pend.length === 0, pend.length ? `Pendente: ${pend.map((x) => numeroTroca(x.numero)).join(", ")}.` : "Nenhum.");
  });
  const desde = D.somaMes(solicitacao, -6);
  [sol, sub].forEach((c) => {
    const motivos = [];
    const fi = S.dados.ocorrencias.find((o) => o.tipo !== "MUDANCA" && o.colaboradorId === c.id && o.codigo === "FI" && (o.fim || o.inicio) >= desde && o.inicio <= solicitacao);
    if (fi) motivos.push(`falta injustificada em ${D.br(fi.inicio)}`);
    const desc = S.dados.trocas.find((x) => x.status === "DESCUMPRIDA" && x.descumpridoPor === c.id && x.dataDevolucao >= desde);
    if (desc) motivos.push(`descumpriu a troca ${numeroTroca(desc.numero)}`);
    if (c.medidaDisciplinar && c.medidaDisciplinar >= desde && c.medidaDisciplinar <= solicitacao) motivos.push(`medida disciplinar em ${D.br(c.medidaDisciplinar)}`);
    add(`Sem FI, descumprimento ou medida disciplinar (6 meses) — ${c.nome}`, motivos.length === 0, motivos.length ? motivos.join("; ") + "." : "Nada consta.");
    const exp = c.fimExperiencia && c.fimExperiencia >= solicitacao;
    add(`Fora do período de experiência — ${c.nome}`, !exp, exp ? `Experiência até ${D.br(c.fimExperiencia)}.` : "OK.");
  });
  add("Termo assinado pelos dois colaboradores", !!t.termoAssinado, t.termoAssinado ? "Assinado." : "Marque quando o termo estiver assinado.");
  return { itens, pode: itens.every((i) => !i.obrigatoria || i.st === "ok"), prazo: lim };
}
function situacaoTroca(t) {
  if (t.status !== "AUTORIZADA") return t.status;
  const h = D.hoje();
  if (t.dataCedida > h) return "AGENDADA";
  if (t.dataDevolucao >= h) return "AGUARDANDO_DEVOLUCAO";
  return "DEVOLUCAO_VENCIDA";
}
const SITUACOES = {
  SOLICITADA: ["Solicitada", "#E08A00"], AGENDADA: ["Autorizada · agendada", "#2F56B0"], AGUARDANDO_DEVOLUCAO: ["Aguardando devolução", "#2E3192"],
  DEVOLUCAO_VENCIDA: ["Devolução vencida", "#C62828"], QUITADA: ["Devolução cumprida (quitada)", "#1E8E4E"], DESCUMPRIDA: ["Descumprida", "#7030A0"],
  NEGADA: ["Negada", "#8A93AE"], CANCELADA: ["Cancelada", "#8A93AE"],
};
