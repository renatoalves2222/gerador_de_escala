"use strict";
// =====================================================================
// CONTROLE DE ESCALA — UPAs Terra Firme e Jurunas · ASELC
// Núcleo: utilitários de data (sempre em UTC), dados e armazenamento.
// =====================================================================

// ---------- datas (ISO 'AAAA-MM-DD', cálculos em UTC) ----------
const D = {
  parse(iso) { const [a, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(a, m - 1, d)); },
  iso(dt) { return dt.toISOString().slice(0, 10); },
  soma(iso, n) { const d = D.parse(iso); d.setUTCDate(d.getUTCDate() + n); return D.iso(d); },
  somaMes(iso, n) { const [a, m, d] = iso.split("-").map(Number); return D.iso(new Date(Date.UTC(a, m - 1 + n, d))); },
  diff(a, b) { return Math.round((D.parse(b) - D.parse(a)) / 86400000); }, // b - a em dias
  dow(iso) { return D.parse(iso).getUTCDay(); },
  dia(iso) { return Number(iso.slice(8, 10)); },
  br(iso) { if (!iso) return ""; const [a, m, d] = iso.split("-"); return `${d}/${m}/${a}`; },
  brc(iso) { if (!iso) return ""; const [, m, d] = iso.split("-"); return `${d}/${m}`; },
  deBR(txt) { // aceita dd/mm/aaaa, aaaa-mm-dd ou número serial do Excel
    if (txt === null || txt === undefined || txt === "") return null;
    if (typeof txt === "number") return D.soma("1899-12-30", Math.floor(txt));
    if (txt instanceof Date) return D.iso(new Date(Date.UTC(txt.getFullYear(), txt.getMonth(), txt.getDate())));
    const s = String(txt).trim();
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return null;
  },
  hoje() { const n = new Date(); return D.iso(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()))); },
  lista(ini, fim) { const out = []; for (let d = ini; d <= fim; d = D.soma(d, 1)) out.push(d); return out; },
  serialExcel(iso) { return D.diff("1899-12-30", iso); },
};
const SEMANA = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const MESES = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];

// ---------- utilitários ----------
const uid = (p) => p + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
const up = (s) => String(s || "").trim().toUpperCase();
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
function toast(msg, erro) {
  const t = document.createElement("div");
  t.className = "toast" + (erro ? " erro" : "");
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), erro ? 6000 : 3000);
}
function ls(k, v) { // localStorage protegido
  try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; }
}
function baixar(blob, nome) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- configuração padrão ----------
const LEGENDA_PADRAO = [
  { codigo: "F", descricao: "FOLGA", fundo: "#FFFFFF", texto: "#000000", fixo: true },
  { codigo: "FF", descricao: "FOLGA FERIADO", fundo: "#FFFFFF", texto: "#000000", fixo: true },
  { codigo: "FE", descricao: "FÉRIAS", fundo: "#9BC2E6", texto: "#000000" },
  { codigo: "PD", descricao: "PERÍODO DIURNO", fundo: "#FFFFFF", texto: "#000000", fixo: true },
  { codigo: "PN", descricao: "PERÍODO NOTURNO", fundo: "#FFFFFF", texto: "#000000", fixo: true },
  { codigo: "AT", descricao: "ATESTADO", fundo: "#FFFF00", texto: "#000000" },
  { codigo: "FI", descricao: "FALTA INJUSTIFICADA", fundo: "#7030A0", texto: "#FFFFFF" },
  { codigo: "AB", descricao: "ABONO", fundo: "#92D050", texto: "#000000" },
  { codigo: "FT", descricao: "FOLGA TROCA DE PLANTÃO", fundo: "#F4B6C2", texto: "#000000" },
  { codigo: "PT", descricao: "PAGAMENTO DE TROCA", fundo: "#00B0F0", texto: "#000000" },
];
const CODIGOS_PLANTAO = ["PD", "PN", "PT", "PD48", "PN48", "EXP", "EXP4"];
const CODIGOS_FOLGA = ["F", "FF", "FT"];
const SETORES_PADRAO = ["SERVIÇO SOCIAL", "ODONTOLOGIA", "POSTO DE ENFERMAGEM 1", "POSTO DE ENFERMAGEM 2", "CLASSIFICAÇÃO DE RISCO",
  "SALA DE URGENCIA UR", "NIR NUCLEO INTERNO DE REGULACAO", "CME", "MAQUEIRO", "SUPERVISÃO DE ENFERMAGEM", "COORDENACAO ASSISTENCIAL"];
const FERIADOS_PADRAO = [
  ["2026-01-01", "CONFRATERNIZAÇÃO UNIVERSAL"], ["2026-01-12", "ANIVERSÁRIO DE BELÉM"], ["2026-02-16", "CARNAVAL"], ["2026-02-17", "CARNAVAL"],
  ["2026-04-03", "PAIXÃO DE CRISTO"], ["2026-04-21", "TIRADENTES"], ["2026-05-01", "DIA DO TRABALHO"], ["2026-06-04", "CORPUS CHRISTI"],
  ["2026-08-15", "ADESÃO DO PARÁ"], ["2026-09-07", "INDEPENDÊNCIA DO BRASIL"], ["2026-10-12", "NOSSA SENHORA APARECIDA"], ["2026-11-02", "FINADOS"],
  ["2026-11-15", "PROCLAMAÇÃO DA REPÚBLICA"], ["2026-11-20", "DIA DA CONSCIÊNCIA NEGRA"], ["2026-12-08", "NOSSA SENHORA DA CONCEIÇÃO"], ["2026-12-25", "NATAL"],
  ["2027-01-01", "CONFRATERNIZAÇÃO UNIVERSAL"], ["2027-01-12", "ANIVERSÁRIO DE BELÉM"], ["2027-02-08", "CARNAVAL"], ["2027-02-09", "CARNAVAL"],
  ["2027-03-26", "PAIXÃO DE CRISTO"], ["2027-04-21", "TIRADENTES"], ["2027-05-01", "DIA DO TRABALHO"], ["2027-05-27", "CORPUS CHRISTI"],
  ["2027-08-15", "ADESÃO DO PARÁ"], ["2027-09-07", "INDEPENDÊNCIA DO BRASIL"], ["2027-10-12", "NOSSA SENHORA APARECIDA"], ["2027-11-02", "FINADOS"],
  ["2027-11-15", "PROCLAMAÇÃO DA REPÚBLICA"], ["2027-11-20", "DIA DA CONSCIÊNCIA NEGRA"], ["2027-12-08", "NOSSA SENHORA DA CONCEIÇÃO"], ["2027-12-25", "NATAL"],
].map(([data, descricao]) => ({ data, descricao }));

function configPadrao() {
  return {
    unidade: "UPA- JURUNAS",
    tituloEscala: "ESCALA DE TRABALHO DA EQUIPE ASSISTENCIAL",
    diaInicio: 21,
    horarios: { DIURNO: "07:00 ÀS 19:00", NOTURNO: "19:00 ÀS 07:00", ADMINISTRATIVO: "08:00 ÀS 17:00" },
    horasPorPlantao: 12,
    obs: "TODOS OS COLABORADORES FARÃO INTRAJORNADA DE 1 (UMA) HORA DURANTE A ATIVIDADE LABORAL",
    assinaturas: ["COORDENAÇÃO ASSISTENCIAL", "COORD. ADM. DE PESSOAL", "DIRETOR GERAL"],
    setores: SETORES_PADRAO.slice(),
    legenda: LEGENDA_PADRAO.map((l) => ({ ...l })),
    feriados: FERIADOS_PADRAO.map((f) => ({ ...f })),
    modeloArquivo: "original",
    // 12x36: "dia_mes" = ímpar/par pelo dia do mês (Jurunas; ímpar trabalha 31 e 1)
    //        "continua" = alterna dia sim, dia não sem quebra entre os meses (Terra Firme)
    regra12x36: "dia_mes",
    // true: PD/PN para tudo · false: PD48/PN48 no 12x48, EXP no administrativo, EXP4 no parcial
    codigosSimples: true,
    troca: {
      antecedenciaDiasUteis: 3, prazoDevolucaoMeses: 3, maxPorMes: 3,
      pilotoInicio: "2026-11-21", pilotoFim: "2027-02-18",
      regraUnidade: { antecedenciaDiasUteis: 5, prazoDevolucaoDias: 30 }, usarRegraUnidade: false,
    },
  };
}

// ---------- estado ----------
const S = {
  dados: { config: configPadrao(), colaboradores: [], ocorrencias: [], trocas: [] },
  modo: "online", // online | local
  token: null,
  usuario: "",
  podeGravar: true,
  admin: false,
  perfil: "",
  unidade: "", // TERRA_FIRME | JURUNAS (online)
  unidades: [],
  tela: ls("cde_tela") || "painel",
  setor: "", // "" = todos os setores
  offsetPeriodo: 0,
  filtros: { supervisor: "", plantao: "", funcao: "" },
};
const cfg = () => S.dados.config;

// ---------- armazenamento ----------
const Armazem = {
  chaveLocal: "cde_dados_v1",
  async api(caminho, opts = {}) {
    const r = await fetch(caminho, { ...opts, headers: { "Content-Type": "application/json", Authorization: "Bearer " + S.token, ...(opts.headers || {}) } });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => null);
    if (r.status === 401) { sessionStorage.removeItem("cde_token"); S.token = null; throw new Error("Sessão expirada. Entre novamente."); }
    if (!r.ok) throw new Error((j && j.erro) || "Erro " + r.status);
    return j;
  },
  async carregar() {
    if (S.modo === "online") {
      const j = await Armazem.api("/api/cde/dados");
      S.podeGravar = j.podeGravar; S.usuario = j.usuario; S.admin = !!j.admin; S.perfil = j.perfil || ""; S.unidade = j.unidade; S.unidades = j.unidades || [];
      S.dados = { config: completarConfig(j.config), colaboradores: j.colaboradores, ocorrencias: j.ocorrencias, trocas: j.trocas };
      if (!j.config) {
        if (j.unidade === "TERRA_FIRME") Object.assign(S.dados.config, { unidade: "UPA TERRA FIRME", regra12x36: "continua", codigosSimples: false });
        if (S.podeGravar) await Armazem.salvar("config", "config", S.dados.config);
      }
      return;
    }
    let txt = ls(Armazem.chaveLocal);
    if (!txt) {
      const emb = document.getElementById("dados-embutidos");
      const conteudo = emb ? emb.textContent.trim() : "null";
      if (conteudo && conteudo !== "null") txt = conteudo;
    }
    if (txt) {
      try { const j = JSON.parse(txt); S.dados = { config: completarConfig(j.config), colaboradores: j.colaboradores || [], ocorrencias: j.ocorrencias || [], trocas: j.trocas || [] }; }
      catch (e) { toast("Não foi possível ler os dados salvos neste navegador.", true); }
    }
  },
  gravarLocal() { ls(Armazem.chaveLocal, JSON.stringify(S.dados)); },
  async salvar(colecao, id, doc) {
    if (S.modo === "local") { Armazem.gravarLocal(); return; }
    await Armazem.api(`/api/cde/${colecao}/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(doc) });
  },
  async excluir(colecao, id) {
    if (S.modo === "local") { Armazem.gravarLocal(); return; }
    await Armazem.api(`/api/cde/${colecao}/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  async lote(docs, substituir) {
    if (S.modo === "local") { Armazem.gravarLocal(); return; }
    await Armazem.api("/api/cde/lote", { method: "POST", body: JSON.stringify({ docs, substituir: !!substituir }) });
  },
};
function completarConfig(c) {
  const p = configPadrao();
  if (!c) return p;
  const out = { ...p, ...c, horarios: { ...p.horarios, ...(c.horarios || {}) }, troca: { ...p.troca, ...(c.troca || {}) } };
  out.troca.regraUnidade = { ...p.troca.regraUnidade, ...((c.troca || {}).regraUnidade || {}) };
  // códigos fixos sempre presentes
  LEGENDA_PADRAO.filter((l) => l.fixo).forEach((l) => { if (!out.legenda.find((x) => x.codigo === l.codigo)) out.legenda.unshift({ ...l }); });
  return out;
}

// helpers de gravação usados pelas telas (atualizam o estado e persistem)
async function salvarDoc(colecao, doc) {
  if (!S.podeGravar) throw new Error("Seu usuário pode só consultar estes dados.");
  const lista = S.dados[colecao];
  const i = lista.findIndex((x) => x.id === doc.id);
  if (i >= 0) lista[i] = doc; else lista.push(doc);
  await Armazem.salvar(colecao, doc.id, doc);
}
async function excluirDoc(colecao, id) {
  if (!S.podeGravar) throw new Error("Seu usuário pode só consultar estes dados.");
  S.dados[colecao] = S.dados[colecao].filter((x) => x.id !== id);
  await Armazem.excluir(colecao, id);
}
async function salvarConfig() {
  if (!S.podeGravar) throw new Error("Seu usuário pode só consultar estes dados.");
  await Armazem.salvar("config", "config", S.dados.config);
}
