// =====================================================================
// Telas — estrutura, Painel Geral e Escala
// =====================================================================
const TELAS = [
  ["painel", "PAINEL GERAL"], ["escala", "Escala"], ["trocas", "Trocas de Plantão"], ["colaboradores", "Colaboradores"],
  ["ocorrencias", "Ocorrências"], ["resumo", "Resumo"], ["config", "Configurações"], ["usuarios", "Usuários"],
];
const TITULOS = { painel: "Painel Geral", escala: "Escala", trocas: "Trocas de Plantão", colaboradores: "Colaboradores", ocorrencias: "Ocorrências", resumo: "Resumo", config: "Configurações", usuarios: "Usuários" };
const SUBTITULOS = {
  painel: "Presença, cobertura diária, alertas e ocorrências do período",
  escala: "Escala mensal por setor, com PDF e Excel",
  trocas: "Pedidos, conferência das regras, autorização e devolução",
  colaboradores: "Cadastro, plantão de cada um e planilha de cadastro",
  ocorrencias: "Atestados, faltas, abonos, férias e mudanças de plantão",
  resumo: "Plantões, folgas, códigos e horas por colaborador",
  config: "Unidade, horários, setores, legenda, feriados e regras",
  usuarios: "Quem entra no sistema, por CPF, e em quais unidades",
};
const telasVisiveis = () => TELAS.filter(([k]) => k !== "usuarios" || (S.modo === "online" && S.admin));
const nomeUnidade = () => { const u = S.unidades.find((x) => x.id === S.unidade); return u ? u.nome : (cfg().unidade || "").replace(/^UPA[-\s]*/i, "UPA ").replace(/\b(\w)(\w*)/g, (m, a, b) => a + b.toLowerCase()).replace(/^Upa/, "UPA"); };
function bannerHtml(titulo, subtitulo) {
  return `<header class="banner">
    <div class="selos"><span class="selo-logo"><img src="${LOGO_BELEM}" alt="Saúde Belém · Prefeitura"></span><span class="selo-logo"><img src="${LOGO_UPA}" alt="UPA 24h"></span><span class="selo-logo"><img src="${LOGO_ASELC}" alt="ASELC"></span></div>
    <div class="txt"><div class="kicker">PREFEITURA DE BELÉM · SECRETARIA DE SAÚDE</div><h1>${titulo}</h1><div class="subt">${subtitulo}</div></div>
  </header>`;
}
const VIEWS = {};

function legendaDe(cod) { return cfg().legenda.find((l) => l.codigo === cod); }
function estiloCodigo(cod) { const l = legendaDe(cod); return l ? `background:${l.fundo};color:${l.texto}` : ""; }
function chipCodigo(cod) { return `<span class="cod" style="${estiloCodigo(cod)}" title="${esc((legendaDe(cod) || {}).descricao || "")}">${esc(cod)}</span>`; }

function render() {
  const per = periodoAtual(S.offsetPeriodo);
  if (!telasVisiveis().some(([k]) => k === S.tela)) S.tela = "painel";
  const tela = S.tela;
  const setores = cfg().setores;
  const todos = S.dados.colaboradores.filter((c) => c.ativo !== false && (!S.setor || c.setor === S.setor));
  const sups = [...new Set(S.dados.colaboradores.map((c) => c.supervisor).filter(Boolean))].sort();
  const funcs = [...new Set(S.dados.colaboradores.map((c) => c.funcao).filter(Boolean))].sort();
  const plantoes = [...new Set(S.dados.colaboradores.map((c) => rotuloPlantao(plantaoEm(c, per.ini))))].sort();
  const filtrados = colaboradoresFiltrados(per);

  $("#raiz").innerHTML = `
  <div class="app">
    <aside class="lateral" id="lateral">
      <div class="marca">
        <div class="nome">Controle de Escala</div>
        <div class="sub">${esc(nomeUnidade())}</div>
        ${S.modo === "online" && S.unidades.length > 1 ? `<select id="sel-unidade" title="Trocar de unidade">${S.unidades.map((u) => `<option value="${u.id}" ${u.id === S.unidade ? "selected" : ""}>${esc(u.nome)}</option>`).join("")}</select>` : ""}
      </div>
      <nav>${telasVisiveis().map(([k, t]) => `<button data-tela="${k}" class="${k === tela ? "ativo" : ""}">${t}</button>`).join("")}</nav>
      <div class="rodape">${S.modo === "online" ? `<div class="quem">${esc(S.usuario)}</div><div class="papel">${S.perfil === "super" ? "Super usuário" : S.admin ? "Administrador da unidade" : S.podeGravar ? "Gestor" : "Somente consulta"}</div>
        <div class="flex" style="margin-top:8px"><button class="link claro" data-acao="senha">Alterar senha</button><button class="link claro" data-acao="sair">Sair</button></div>` : "Modo arquivo local"}</div>
    </aside>
    <div class="principal">
      ${S.modo === "local" ? `<div class="aviso-local">⚠ <b>Modo arquivo local:</b> os dados ficam guardados só neste navegador. Use Configurações → Cópia dos dados para levar os dados para o sistema online.</div>` : ""}
      ${bannerHtml(`${TITULOS[tela]} — ${esc(nomeUnidade())}`, SUBTITULOS[tela])}
      ${tela !== "usuarios" ? `<div class="barra">
        <button class="btn menu-movel" data-acao="menu">☰</button>
        ${tela !== "config" ? `<select id="sel-setor" title="Setor"><option value="">Todos os setores</option>${setores.map((s) => `<option ${s === S.setor ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>` : ""}
        <div class="per">
          <button class="btn peq" data-acao="per-ant" title="Período anterior">◀</button>
          <span class="periodo-txt">${D.br(per.ini)} a ${D.br(per.fim)}<span class="muted"> · ${per.nome}</span></span>
          <button class="btn peq" data-acao="per-prox" title="Próximo período">▶</button>
          <button class="btn peq" data-acao="per-atual">Atual</button>
        </div>
      </div>` : `<div class="barra"><button class="btn menu-movel" data-acao="menu">☰</button></div>`}
      ${!["config", "usuarios"].includes(tela) ? `
      <div class="filtros">
        <b>Filtros</b>
        <select id="f-sup"><option value="">Supervisor: todos</option><option value="__sem" ${S.filtros.supervisor === "__sem" ? "selected" : ""}>Sem supervisor</option>${sups.map((s) => `<option ${s === S.filtros.supervisor ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
        <select id="f-plantao"><option value="">Plantão: todos</option>${plantoes.map((s) => `<option ${s === S.filtros.plantao ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
        <select id="f-funcao"><option value="">Função: todas</option>${funcs.map((s) => `<option ${s === S.filtros.funcao ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
        <span class="muted">${filtrados.length} de ${todos.length} colaboradores</span>
        ${S.filtros.supervisor || S.filtros.plantao || S.filtros.funcao ? `<button class="link" data-acao="limpar-filtros">Limpar filtros</button>` : ""}
      </div>` : ""}
      <main class="conteudo" id="conteudo">${VIEWS[tela].html(per)}</main>
    </div>
  </div>`;
  ligarEstrutura();
  if (VIEWS[tela].ligar) VIEWS[tela].ligar(per);
}
function ligarEstrutura() {
  $$(".lateral nav button").forEach((b) => b.onclick = () => { S.tela = b.dataset.tela; rascunhoCfg = null; $("#lateral").classList.remove("aberta"); ls("cde_tela", S.tela); render(); window.scrollTo(0, 0); });
  const sel = $("#sel-setor"); if (sel) sel.onchange = () => { S.setor = sel.value; render(); };
  const f = (id, k) => { const e = $(id); if (e) e.onchange = () => { S.filtros[k] = e.value; render(); }; };
  const su = $("#sel-unidade");
  if (su) su.onchange = () => tentar(async () => {
    const j = await Armazem.api("/api/cde/trocar-unidade", { method: "POST", body: JSON.stringify({ unidade: su.value }) });
    S.token = j.token; try { sessionStorage.setItem("cde_token", j.token); } catch (e) { /* ignora */ }
    S.setor = ""; S.filtros = { supervisor: "", plantao: "", funcao: "" }; S.offsetPeriodo = 0; rascunhoCfg = null;
    await Armazem.carregar(); render();
  });
  f("#f-sup", "supervisor"); f("#f-plantao", "plantao"); f("#f-funcao", "funcao");
  acoes({
    "per-ant": () => { S.offsetPeriodo--; render(); }, "per-prox": () => { S.offsetPeriodo++; render(); }, "per-atual": () => { S.offsetPeriodo = 0; render(); },
    "limpar-filtros": () => { S.filtros = { supervisor: "", plantao: "", funcao: "" }; render(); },
    menu: () => $("#lateral").classList.toggle("aberta"),
    sair: () => { try { sessionStorage.removeItem("cde_token"); } catch (e) { /* ignora */ } location.reload(); },
    senha: () => modalSenha(),
  }, document);
}
// liga botões [data-acao] a funções
function acoes(mapa, raiz) {
  $$("[data-acao]", raiz).forEach((el) => {
    const fn = mapa[el.dataset.acao];
    if (fn && !el._ligado) { el._ligado = true; el.addEventListener("click", (e) => { e.preventDefault(); fn(el, e); }); }
  });
}
async function tentar(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); return true; } catch (e) { console.error(e); toast(e.message || "Não foi possível concluir.", true); return false; }
}

// ---------- modal ----------
function abrirModal(html, largo) {
  fecharModal();
  const bg = document.createElement("div");
  bg.className = "modal-bg"; bg.id = "modal-bg";
  bg.innerHTML = `<div class="modal ${largo ? "largo" : ""}">${html}</div>`;
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) fecharModal(); });
  document.body.appendChild(bg);
  return bg.firstElementChild;
}
function fecharModal() { const m = $("#modal-bg"); if (m) m.remove(); }
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { const bg = $("#modal-bg"); if (!(bg && bg.dataset.fixo)) fecharModal(); fecharMenuDia(); } });

// =====================================================================
// PAINEL GERAL
// =====================================================================
VIEWS.painel = {
  html(per) {
    const r = calcularPeriodo(per);
    const n = { DIURNO: 0, NOTURNO: 0, ADMINISTRATIVO: 0 };
    r.linhas.forEach((l) => { n[l.plantao.periodo || "DIURNO"]++; });
    const kpi = (t, v, extra = "", cor = "") => `<div class="card kpi"><div class="t">${t}${extra}</div><div class="v" style="${cor ? "color:" + cor : ""}">${v}</div></div>`;
    const ocKpis = ["AT", "FI", "AB", "FE", "FT", "PT"].map((c) => kpi(`${chipCodigo(c)} ${esc((legendaDe(c) || {}).descricao || c).toLowerCase()}`, `${r.totais[c] || 0} <span style="font-size:13px;font-weight:400">dia(s)</span>`));
    const al = alertasPainel(per, r);
    const ocs = S.dados.ocorrencias.filter((o) => o.tipo !== "MUDANCA" && o.inicio <= per.fim && (o.fim || o.inicio) >= per.ini && r.linhas.some((l) => l.c.id === o.colaboradorId))
      .sort((a, b) => (a.inicio < b.inicio ? -1 : 1));
    const mostraAdm = r.linhas.some((l) => l.plantao.periodo === "ADMINISTRATIVO");
    return `
    <div class="grade-kpi">
      ${kpi("Presença da equipe", r.presenca === null ? "—" : r.presenca + "%", `<button class="btn peq" data-acao="presenca" title="Presença por colaborador">%</button>`, corPct(r.presenca))}
      ${kpi("Colaboradores ativos", r.linhas.length)}
      ${kpi("Diurno / Noturno / Adm.", `${n.DIURNO} / ${n.NOTURNO} / ${n.ADMINISTRATIVO}`)}
      ${kpi("Plantões programados", r.programados)}
      ${ocKpis.join("")}
    </div>
    <div class="card mt">
      <h3 class="sec">Cobertura diária</h3>
      <div class="rolagem"><table class="lista" style="width:auto">
        <tr><th></th>${per.dias.map((d) => `<th style="text-align:center;padding:4px 5px;${feriadoDe(d) ? "background:#0070C0;color:#fff" : D.dow(d) === 0 ? "color:#FF0000" : D.dow(d) === 6 ? "color:#ED7D31" : ""}" title="${esc(feriadoDe(d) || "")}">${SEMANA[D.dow(d)].slice(0, 3)}<br>${D.dia(d)}</th>`).join("")}</tr>
        ${["DIURNO", "NOTURNO", ...(mostraAdm ? ["ADMINISTRATIVO"] : [])].map((p) => `<tr><td><b>${p === "ADMINISTRATIVO" ? "Adm." : p[0] + p.slice(1).toLowerCase()}</b></td>${r.cobertura.map((cb) => {
          const zero = cb[p] === 0 && p !== "ADMINISTRATIVO";
          return `<td style="text-align:center;padding:4px 5px;font-weight:600;${zero ? "background:#C62828;color:#fff" : ""}">${cb[p]}</td>`;
        }).join("")}</tr>`).join("")}
      </table></div>
    </div>
    <div class="duas mt">
      <div class="card"><h3 class="sec">Alertas (${al.length})</h3>
        ${al.length ? `<div style="max-height:300px;overflow:auto">${al.map((a) => `<div style="display:flex;gap:8px;padding:5px 0;border-bottom:1px solid var(--linha);font-size:13px"><span style="width:9px;height:9px;border-radius:5px;background:${a.cor};margin-top:5px;flex-shrink:0"></span><span>${a.t}</span></div>`).join("")}</div>` : `<p class="fraco">Nenhum alerta neste período.</p>`}
      </div>
      <div class="card"><div class="entre mb"><h3 class="sec" style="margin:0">Ocorrências do período (${ocs.length})</h3>
        <div class="flex"><button class="btn pri peq" data-acao="nova-oc">+ Lançar ocorrência</button><button class="btn peq" data-acao="mudanca">⇄ Mudança de plantão</button><button class="btn peq" data-acao="abrir-escala">Abrir escala</button></div></div>
        ${ocs.length ? `<div style="max-height:300px;overflow:auto"><table class="lista">${ocs.map((o) => { const c = colabPorId(o.colaboradorId) || {}; return `<tr><td>${chipCodigo(o.codigo)}</td><td>${esc(c.nome)}</td><td class="muted">${D.brc(o.inicio)}${o.fim && o.fim !== o.inicio ? " a " + D.brc(o.fim) : ""}</td><td class="muted">${esc(o.obs || "")}</td></tr>`; }).join("")}</table></div>` : `<p class="fraco">Nenhuma ocorrência lançada neste período.</p>`}
      </div>
    </div>`;
  },
  ligar(per) {
    acoes({
      presenca: () => modalPresenca(per),
      "nova-oc": () => modalOcorrencia({}),
      mudanca: () => modalMudanca({}),
      "abrir-escala": () => { S.tela = "escala"; render(); },
    }, $("#conteudo"));
  },
};
function alertasPainel(per, r) {
  const al = [];
  ["DIURNO", "NOTURNO"].forEach((p) => {
    if (!r.linhas.some((l) => l.plantao.periodo === p)) return;
    r.cobertura.forEach((cb, i) => { if (cb[p] === 0) al.push({ cor: "#C62828", t: `${D.br(per.dias[i])}: sem cobertura no ${p.toLowerCase()}` }); });
  });
  r.linhas.forEach((l) => {
    const i16 = l.dias.find((d) => d.p16);
    if (i16) al.push({ cor: "#1E2A78", t: `<b>${esc(l.c.nome)}</b> completa o 16º plantão em ${D.br(i16.iso)}` });
    if (!l.c.matricula) al.push({ cor: "#8A93AE", t: `${esc(l.c.nome)} está sem matrícula` });
    if (!l.plantao.turno || !l.plantao.periodo) al.push({ cor: "#E08A00", t: `${esc(l.c.nome)} está sem período/turno` });
  });
  const ids = new Set(r.linhas.map((l) => l.c.id));
  S.dados.trocas.forEach((t) => {
    if (!ids.has(t.solicitanteId) && !ids.has(t.substitutoId)) return;
    const s = situacaoTroca(t), nome = (id) => esc((colabPorId(id) || {}).nome || "?");
    if (s === "DEVOLUCAO_VENCIDA") al.push({ cor: "#C62828", t: `${numeroTroca(t.numero)}: devolução vencida em ${D.br(t.dataDevolucao)} (${nome(t.solicitanteId)} ⇄ ${nome(t.substitutoId)})` });
    if (s === "SOLICITADA") al.push({ cor: "#E08A00", t: `${numeroTroca(t.numero)}: aguardando autorização (${nome(t.solicitanteId)} ⇄ ${nome(t.substitutoId)})` });
  });
  return al;
}
function modalPresenca(per) {
  const r = calcularPeriodo(per);
  const linhas = r.linhas.slice().sort((a, b) => (a.presenca.pct ?? 101) - (b.presenca.pct ?? 101));
  const m = abrirModal(`<div class="entre"><h3>Presença por colaborador — ${per.nome}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <p class="muted" style="margin-top:0">Presença = plantões cumpridos (PD, PN, PT) ÷ plantões previstos pelo turno. Dias de férias não entram na conta.</p>
    <div class="rolagem"><table class="lista"><tr><th>Colaborador</th><th>Previstos</th><th>Cumpridos</th><th>Ausências</th><th style="min-width:180px">Presença</th></tr>
    ${linhas.map((l) => { const p = l.presenca; return `<tr><td>${esc(l.c.nome)}<div class="fraco" style="font-size:11px">${esc(l.c.setor)}</div></td><td>${p.previstos}</td><td>${p.cumpridos}</td>
      <td>${Object.entries(p.aus).map(([c, n]) => `${chipCodigo(c)} ${n}`).join(" ") || "—"}</td>
      <td>${p.pct === null ? "—" : `<div class="flex" style="flex-wrap:nowrap"><div style="flex:1;height:8px;background:var(--claro);border-radius:4px"><div style="width:${Math.min(100, p.pct)}%;height:8px;border-radius:4px;background:${corPct(p.pct)}"></div></div><b style="color:${corPct(p.pct)}">${p.pct}%</b></div>`}</td></tr>`; }).join("")}
    </table></div>`, true);
  acoes({ fechar: fecharModal }, m);
}

// =====================================================================
// ESCALA
// =====================================================================
VIEWS.escala = {
  html(per) {
    const modelo = cfg().modeloArquivo || ls("cde_modelo") || "original";
    const linhas = colaboradoresFiltrados(per).map((c) => ({ c, p: plantaoEm(c, per.ini), dias: linhaEscala(c, per.dias) }));
    if (!S.dados.colaboradores.length) return passoAPasso();
    const grupos = ["DIURNO", "NOTURNO", "ADMINISTRATIVO"].map((g) => ({ g, ls: linhas.filter((l) => (l.p.periodo || "DIURNO") === g) })).filter((x) => x.g !== "ADMINISTRATIVO" || x.ls.length);
    const sup = S.filtros.supervisor && S.filtros.supervisor !== "__sem" ? ` · SUPERVISOR: ${S.filtros.supervisor}` : "";
    const aselc = modelo === "aselc";
    const ncol = 4 + per.dias.length + 1;
    const corDia = (d) => {
      if (feriadoDe(d)) return "background:#0070C0;color:#fff";
      if (D.dow(d) === 0) return aselc ? "background:#2F56B0;color:#fff" : "background:#FF0000;color:#fff";
      if (D.dow(d) === 6) return aselc ? "background:#6F8FD6;color:#fff" : "background:#ED7D31;color:#fff";
      return "";
    };
    return `
    <div class="entre mb">
      <div class="flex"><span class="muted">Modelo do arquivo:</span>
        <button class="btn ${!aselc ? "ativo" : ""}" data-acao="modelo" data-m="original">Modelo original (planilha)</button>
        <button class="btn ${aselc ? "ativo" : ""}" data-acao="modelo" data-m="aselc">Modelo ASELC (azul e branco)</button></div>
      <div class="flex"><button class="btn pri" data-acao="pdf">⬇ Baixar PDF</button><button class="btn pri" data-acao="excel">⬇ Baixar Excel</button></div>
    </div>
    <p class="muted" style="margin:-6px 0 10px;font-size:12px">Clique em qualquer dia para lançar um código, restaurar o padrão ou mudar o plantão a partir daquele dia.</p>
    <div class="folha"><table class="escala ${aselc ? "aselc" : ""}">
      <thead>
      <tr><td colspan="2" style="border:none;text-align:left"><img src="${LOGO_ASELC}" style="height:40px"></td>
          <td colspan="${ncol - 4}" class="cab-titulo" style="border:none;font-size:16px">${cfg().formulario ? `<span style="font-size:11px">${esc(cfg().formulario)}${cfg().codigoFormulario ? " · " + esc(cfg().codigoFormulario) : ""}</span><br>` : ""}${esc(cfg().unidade)}<br><span style="font-size:13px">${esc(cfg().tituloEscala)}</span>${cfg().endereco ? `<br><span style="font-size:10px;font-weight:400">${esc(cfg().endereco)}</span>` : ""}</td>
          <td colspan="2" style="border:none;text-align:right"><img src="${LOGO_UPA}" style="height:40px"></td></tr>
      <tr><td colspan="4" class="esq"><b>SETOR:</b> ${esc(S.setor || "TODOS OS SETORES")}${esc(sup)}</td>
          <td colspan="${per.dias.length}"><b>MÊS</b> ${D.br(per.ini)} A ${D.br(per.fim)} - ${per.rotulo}</td><td><b>${per.ano}</b></td></tr>
      <tr><th rowspan="2" class="nome">NOME DO FUNCIONÁRIO</th><th rowspan="2">MATRÍCULA</th><th rowspan="2">FUNÇÃO</th><th rowspan="2">HORÁRIO</th>
          ${per.dias.map((d) => `<th style="${corDia(d)}" title="${esc(feriadoDe(d) || "")}">${SEMANA[D.dow(d)]}</th>`).join("")}<th rowspan="2" style="min-width:160px">ASSINATURA</th></tr>
      <tr>${per.dias.map((d) => `<th style="${corDia(d)}">${D.dia(d)}</th>`).join("")}</tr>
      </thead>
      <tbody>
      ${grupos.map(({ g, ls: gl }) => `<tr class="faixa"><td colspan="${ncol}">${g}</td></tr>` + (gl.length ? gl.map((l) => `<tr>
        <td class="nome">${esc(l.c.nome)}${l.c.registro ? `<br><span style="font-size:9px">${esc(l.c.registro)}</span>` : ""}</td>
        <td class="mono">${esc(l.c.matricula || "")}</td><td class="esq">${esc(l.c.funcao || "")}</td><td>${esc(horarioDe(l.p))}</td>
        ${l.dias.map((cel) => celulaHtml(cel, l.c, aselc)).join("")}<td></td></tr>`).join("") : `<tr><td colspan="${ncol}" class="fraco">Nenhum colaborador</td></tr>`)).join("")}
      </tbody>
    </table>
    <div style="padding:10px;font-size:11px;color:#000">
      <p><b>OBS:</b> ${esc(cfg().obs)}</p>
      <p><b>LEGENDA:</b> ${cfg().legenda.map((l) => `<span style="display:inline-block;margin:2px 8px 2px 0"><span class="cod" style="background:${l.fundo};color:${l.texto}">${esc(l.codigo)}</span> ${esc(l.descricao)}</span>`).join("")}
        <span style="display:inline-block;margin:2px 8px"><span class="cod" style="background:#1E2A78;color:#fff">16º</span> 16º PLANTÃO</span>
        <span style="display:inline-block;margin:2px 8px"><span class="cod" style="box-shadow:inset 3px 0 0 #00A651">&nbsp;&nbsp;</span> MUDANÇA DE PLANTÃO</span></p>
      <div style="display:flex;gap:30px;margin-top:40px">${cfg().assinaturas.map((a) => `<div style="flex:1;text-align:center;border-top:1px solid #000;padding-top:4px">${esc(a)}</div>`).join("")}</div>
    </div></div>`;
  },
  ligar(per) {
    acoes({
      modelo: async (b) => { cfg().modeloArquivo = b.dataset.m; ls("cde_modelo", b.dataset.m); if (S.podeGravar) await tentar(salvarConfig); render(); },
      pdf: () => tentar(() => pdfEscala(per)),
      excel: () => tentar(() => excelEscala(per)),
      "ir-colab": () => { S.tela = "colaboradores"; render(); },
    }, $("#conteudo"));
    $$("td.dia").forEach((td) => td.addEventListener("click", (e) => abrirMenuDia(td, e)));
  },
};
function celulaHtml(cel, c, aselc) {
  let st = "";
  const l = legendaDe(cel.codigo);
  const w = D.dow(cel.iso);
  if (cel.feriado) st = "background:#0070C0;color:#fff";
  else if (w === 0) st = aselc ? "background:#DCE5F7" : "background:#FF0000;color:#fff";
  else if (w === 6) st = aselc ? "background:#EEF2FB" : "background:#ED7D31;color:#fff";
  if (l && l.fundo && l.fundo.toUpperCase() !== "#FFFFFF") st = `background:${l.fundo};color:${l.texto}`;
  if (cel.p16) st = "background:#1E2A78;color:#fff";
  const cls = ["dia", cel.mudanca ? "mudanca" : "", cel.ocorrencia ? "ajustado" : ""].join(" ");
  const tit = [cel.p16 ? "16º plantão" : "", cel.troca ? "Troca " + cel.troca : "", cel.ocorrencia ? "Ocorrência lançada" : "", cel.mudanca ? "Mudança de plantão" : "", feriadoDe(cel.iso) || ""].filter(Boolean).join(" · ");
  return `<td class="${cls}" style="${st}" data-c="${c.id}" data-d="${cel.iso}" title="${esc(tit)}">${esc(cel.codigo === "F" ? "F" : cel.codigo)}</td>`;
}
function passoAPasso() {
  return `<div class="card" style="max-width:720px">
    <h3 class="sec">Primeiros passos — cadastro inicial</h3>
    <ol style="line-height:1.9">
      <li>Em <b>Configurações</b>, confira a unidade, o dia de início do período (21), os horários, os setores, a legenda e os feriados.</li>
      <li>Em <b>Colaboradores</b>, clique em <b>Baixar planilha de cadastro</b>.</li>
      <li>Preencha a aba <b>CADASTRO</b> (uma linha por colaborador: nome, matrícula, função, setor, supervisor, período, jornada e turno).</li>
      <li>Volte em <b>Colaboradores → Importar planilha</b>, confira os válidos e as linhas com erro e confirme.</li>
      <li>Pronto: a <b>Escala</b> é montada sozinha para cada período (dia 21 ao dia 20).</li>
    </ol>
    <button class="btn pri" data-acao="ir-colab">Ir para Colaboradores</button></div>`;
}

// menu rápido do dia
function fecharMenuDia() { const m = $("#menu-dia"); if (m) m.remove(); }
function abrirMenuDia(td, ev) {
  fecharMenuDia();
  const c = colabPorId(td.dataset.c), iso = td.dataset.d;
  const cel = linhaEscala(c, [iso])[0];
  const oc = cel.ocorrencia ? S.dados.ocorrencias.find((o) => o.id === cel.ocorrencia) : null;
  const m = document.createElement("div");
  m.className = "menu-dia"; m.id = "menu-dia";
  m.innerHTML = `<div><b>${esc(c.nome)}</b></div><div class="muted" style="font-size:12px">${SEMANA[D.dow(iso)]} ${D.br(iso)} · atual: ${chipCodigo(cel.codigo)} · padrão: ${cel.base}${cel.troca ? ` · troca ${cel.troca}` : ""}</div>
    ${S.podeGravar ? `<div class="cods">${cfg().legenda.map((l) => `<button data-cod="${esc(l.codigo)}" style="background:${l.fundo};color:${l.texto}" title="${esc(l.descricao)}">${esc(l.codigo)}</button>`).join("")}</div>
    <div class="flex"><button class="btn peq" data-m="restaurar" ${oc ? "" : "disabled"}>↺ Restaurar padrão</button><button class="btn peq" data-m="mudar">⇄ Mudar plantão daqui</button></div>
    ${oc && oc.inicio !== (oc.fim || oc.inicio) ? `<p class="fraco" style="font-size:11px;margin:6px 0 0">Este dia faz parte de uma ocorrência de ${D.brc(oc.inicio)} a ${D.brc(oc.fim)}; restaurar tira só este dia.</p>` : ""}` : `<p class="fraco">Somente leitura.</p>`}`;
  document.body.appendChild(m);
  const r = td.getBoundingClientRect();
  m.style.left = Math.min(window.innerWidth - 290, Math.max(8, r.left - 120)) + "px";
  m.style.top = (r.bottom + 4 + 260 > window.innerHeight ? Math.max(8, r.top - 230) : r.bottom + 4) + "px";
  $$("[data-cod]", m).forEach((b) => b.onclick = async () => {
    fecharMenuDia();
    const doc = { id: uid("oc"), tipo: "OCORRENCIA", colaboradorId: c.id, inicio: iso, fim: iso, codigo: b.dataset.cod, obs: "", criadoEm: new Date().toISOString() };
    if (await tentar(() => salvarDoc("ocorrencias", doc))) render();
  });
  const rest = $("[data-m=restaurar]", m);
  if (rest) rest.onclick = async () => {
    fecharMenuDia();
    await tentar(async () => {
      // remove o dia de todas as ocorrências que o cobrem (divide as de vários dias)
      const cobrem = S.dados.ocorrencias.filter((o) => o.tipo !== "MUDANCA" && o.colaboradorId === c.id && o.inicio <= iso && (o.fim || o.inicio) >= iso);
      for (const o of cobrem) {
        const fim = o.fim || o.inicio;
        if (o.inicio === iso && fim === iso) { await excluirDoc("ocorrencias", o.id); continue; }
        if (o.inicio === iso) { await salvarDoc("ocorrencias", { ...o, inicio: D.soma(iso, 1) }); continue; }
        if (fim === iso) { await salvarDoc("ocorrencias", { ...o, fim: D.soma(iso, -1) }); continue; }
        await salvarDoc("ocorrencias", { ...o, fim: D.soma(iso, -1) });
        await salvarDoc("ocorrencias", { ...o, id: uid("oc"), inicio: D.soma(iso, 1), fim });
      }
    });
    render();
  };
  const mud = $("[data-m=mudar]", m);
  if (mud) mud.onclick = () => { fecharMenuDia(); modalMudanca({ colaboradorId: c.id, aPartir: iso }); };
  setTimeout(() => document.addEventListener("mousedown", function f(e) { if (!m.contains(e.target)) { fecharMenuDia(); document.removeEventListener("mousedown", f); } }), 0);
}
