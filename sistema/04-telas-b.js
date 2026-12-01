// =====================================================================
// Telas — Trocas, Colaboradores, Ocorrências, Resumo e Configurações
// =====================================================================

// ---------- pequenos ajudantes de formulário ----------
const campo = (rot, html, estilo = "") => `<div style="${estilo}"><label class="campo">${rot}</label>${html}</div>`;
function opcoes(lista, sel, vazio) {
  return (vazio !== undefined ? `<option value="">${esc(vazio)}</option>` : "") + lista.map((o) => {
    const [v, t] = Array.isArray(o) ? o : [o, o];
    return `<option value="${esc(v)}" ${String(v) === String(sel === undefined || sel === null ? "" : sel) ? "selected" : ""}>${esc(t)}</option>`;
  }).join("");
}
const val = (sel, raiz = document) => { const e = $(sel, raiz); return e ? (e.type === "checkbox" ? e.checked : String(e.value).trim()) : ""; };
function confirmar(msg, okTxt = "Confirmar") {
  return new Promise((res) => {
    const m = abrirModal(`<h3>Confirme</h3><p>${msg}</p><div class="flex" style="justify-content:flex-end"><button class="btn" data-acao="n">Voltar</button><button class="btn perigo" data-acao="s">${okTxt}</button></div>`);
    acoes({ n: () => { fecharModal(); res(false); }, s: () => { fecharModal(); res(true); } }, m);
  });
}
function colabsAtivos() { return S.dados.colaboradores.filter((c) => c.ativo !== false && (!S.setor || c.setor === S.setor)).sort((a, b) => a.nome.localeCompare(b.nome)); }
const opColab = (lista) => lista.map((c) => [c.id, `${c.nome}${c.funcao ? " — " + c.funcao : ""}`]);
const selo = (txt, cor) => `<span class="selo" style="background:${cor}22;color:${cor};border:1px solid ${cor}55">${esc(txt)}</span>`;
function seloTroca(t) { const [txt, cor] = SITUACOES[situacaoTroca(t)] || [t.status, "#8A93AE"]; return selo(txt, cor); }

// seletor jornada/turno usado nos cadastros
const JORNADA_OPS = [["12x36", "12x36 (dia sim, dia não)"], ["12x48", "12x48 (A, B, C)"], ["ADM", "Administrativo (seg a sex)"]];
function htmlPlantaoCampos(p, pref) {
  const jor = jornadaDoTurno(p.turno) || "12x36";
  return `
    ${campo("Período", `<select id="${pref}-periodo">${opcoes(PERIODOS, p.periodo || "DIURNO")}</select>`)}
    ${campo("Jornada", `<select id="${pref}-jornada">${opcoes(JORNADA_OPS, jor)}</select>`)}
    ${campo("Turno", `<select id="${pref}-turno">${opcoes(JORNADAS[jor].map((t) => [t, ROTULO_TURNO[t]]), p.turno)}</select>`)}
    ${campo("Horário (vazio = padrão do período)", `<input id="${pref}-horario" value="${esc(p.horario || "")}" placeholder="${esc(cfg().horarios[p.periodo || "DIURNO"] || "")}">`)}`;
}
function ligarPlantaoCampos(raiz, pref, aoMudar) {
  const jor = $(`#${pref}-jornada`, raiz), tur = $(`#${pref}-turno`, raiz), per = $(`#${pref}-periodo`, raiz), hor = $(`#${pref}-horario`, raiz);
  jor.onchange = () => {
    tur.innerHTML = opcoes(JORNADAS[jor.value].map((t) => [t, ROTULO_TURNO[t]]), JORNADAS[jor.value][0]);
    if (jor.value === "ADM") per.value = "ADMINISTRATIVO"; else if (per.value === "ADMINISTRATIVO") per.value = "DIURNO";
    hor.placeholder = cfg().horarios[per.value] || ""; if (aoMudar) aoMudar();
  };
  per.onchange = () => {
    if (per.value === "ADMINISTRATIVO" && jor.value !== "ADM") { jor.value = "ADM"; jor.onchange(); return; }
    if (per.value !== "ADMINISTRATIVO" && jor.value === "ADM") { jor.value = "12x36"; jor.onchange(); return; }
    hor.placeholder = cfg().horarios[per.value] || ""; if (aoMudar) aoMudar();
  };
  tur.onchange = () => aoMudar && aoMudar();
}
const lerPlantao = (raiz, pref) => ({ periodo: val(`#${pref}-periodo`, raiz), turno: val(`#${pref}-turno`, raiz), horario: up(val(`#${pref}-horario`, raiz)) });
// âncora do 12x36 contínuo: o Ímpar/Par escolhido vale para o período (ou a data) de referência
function comAncora(p, ref) { return { ...p, ancora: regraContinua() && (p.turno === "IMPAR" || p.turno === "PAR") ? ancoraPara(p.turno, ref) : "" }; }
function previaPlantoes(p, desde, n = 5, ref) {
  const fer = feriadosSet(), out = [], pa = comAncora(p, ref || desde);
  for (let d = desde, k = 0; out.length < n && k < 120; d = D.soma(d, 1), k++) if (trabalhaTurno(pa.turno, d, fer, pa.ancora)) out.push(d);
  return out.length ? out.map((d) => `<span class="selo" style="background:var(--claro)">${SEMANA[D.dow(d)]} ${D.brc(d)}</span>`).join(" ") : `<span class="fraco">—</span>`;
}

// =====================================================================
// TROCAS DE PLANTÃO
// =====================================================================
let filtroTroca = "";
function trocasVisiveis(per) {
  const ids = new Set(colaboradoresFiltrados(per, { incluirInativos: true }).map((c) => c.id));
  return S.dados.trocas.filter((t) => ids.has(t.solicitanteId) || ids.has(t.substitutoId)).sort((a, b) => (b.numero || 0) - (a.numero || 0));
}
VIEWS.trocas = {
  html(per) {
    const r = regrasTroca(), tc = cfg().troca;
    const todas = trocasVisiveis(per);
    const cont = {}; todas.forEach((t) => { const s = situacaoTroca(t); cont[s] = (cont[s] || 0) + 1; });
    const lista = filtroTroca ? todas.filter((t) => situacaoTroca(t) === filtroTroca) : todas;
    const kpi = (k) => `<div class="card kpi" style="cursor:pointer;${filtroTroca === k ? "outline:2px solid " + SITUACOES[k][1] : ""}" data-acao="filtro-sit" data-s="${k}"><div class="t">${SITUACOES[k][0]}</div><div class="v" style="color:${SITUACOES[k][1]}">${cont[k] || 0}</div></div>`;
    const nome = (id) => esc((colabPorId(id) || {}).nome || "?");
    const hoje = D.hoje(), noPiloto = hoje >= tc.pilotoInicio && hoje <= tc.pilotoFim;
    return `
    <div class="duas">
      <div class="card" style="border-left:4px solid var(--navy)">
        <h3 class="sec">Piloto de trocas de plantão — Memorando 08/2026</h3>
        <p style="margin:0 0 6px">Período do piloto: <b>${D.br(tc.pilotoInicio)} a ${D.br(tc.pilotoFim)}</b> ${noPiloto ? selo("em andamento", "#1E8E4E") : hoje < tc.pilotoInicio ? selo("ainda não começou", "#E08A00") : selo("encerrado", "#8A93AE")}</p>
        <p class="muted" style="margin:0">Regra em uso: <b>${tc.usarRegraUnidade ? "regra da unidade" : "regra do piloto"}</b> (altere em Configurações).</p>
      </div>
      <div class="card"><h3 class="sec">Regras do piloto</h3>
        <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.7">
          <li>Pedido com no mínimo <b>${r.antecedencia} dias úteis</b> de antecedência.</li>
          <li>Devolução em até <b>${r.prazoTxt}</b> depois do plantão cedido.</li>
          <li>No máximo <b>${r.max} trocas por mês</b> por colaborador.</li>
          <li>Mesma função, mesmo turno e mesma carga horária; sem hora extra e sem 3 plantões seguidos.</li>
          <li>Não pode quem tem plantão pendente de devolução, FI, troca descumprida ou medida disciplinar nos últimos 6 meses, nem quem está em experiência.</li>
          <li>Termo assinado pelos dois e autorização da liderança. Na escala: <b>FT</b> = folga por troca, <b>PT</b> = pagamento de troca.</li>
        </ul></div>
    </div>
    <div class="grade-kpi mt">${["SOLICITADA", "AGENDADA", "AGUARDANDO_DEVOLUCAO", "DEVOLUCAO_VENCIDA", "QUITADA", "DESCUMPRIDA"].map(kpi).join("")}</div>
    <div class="card mt">
      <div class="entre mb"><div class="flex"><h3 class="sec" style="margin:0">Trocas (${lista.length})</h3>
        <select id="f-sit">${opcoes(Object.entries(SITUACOES).map(([k, v]) => [k, v[0]]), filtroTroca, "Situação: todas")}</select></div>
        ${S.podeGravar ? `<button class="btn pri" data-acao="nova-troca">+ Nova troca</button>` : ""}</div>
      ${lista.length ? `<div class="rolagem"><table class="lista">
        <tr><th>Nº</th><th>Solicitada em</th><th>Quem cede</th><th>Quem assume</th><th>Plantão cedido</th><th>Devolução</th><th>Situação</th><th></th></tr>
        ${lista.map((t) => `<tr><td class="mono"><b>${numeroTroca(t.numero)}</b></td><td>${D.br(t.dataSolicitacao)}</td><td>${nome(t.solicitanteId)}</td><td>${nome(t.substitutoId)}</td>
          <td>${D.br(t.dataCedida)}</td><td>${D.br(t.dataDevolucao)}</td><td>${seloTroca(t)}</td>
          <td style="white-space:nowrap"><button class="btn peq" data-acao="abrir" data-id="${t.id}">Abrir</button> <button class="btn peq" data-acao="termo" data-id="${t.id}">Termo</button></td></tr>`).join("")}
      </table></div>` : `<div class="vazio">Nenhuma troca ${filtroTroca ? "nesta situação" : "registrada"}.</div>`}
    </div>`;
  },
  ligar() {
    const s = $("#f-sit"); if (s) s.onchange = () => { filtroTroca = s.value; render(); };
    acoes({
      "filtro-sit": (b) => { filtroTroca = filtroTroca === b.dataset.s ? "" : b.dataset.s; render(); },
      "nova-troca": () => modalTroca({}),
      abrir: (b) => modalTroca(S.dados.trocas.find((t) => t.id === b.dataset.id)),
      termo: (b) => tentar(() => termoTroca(S.dados.trocas.find((t) => t.id === b.dataset.id))),
    }, $("#conteudo"));
  },
};

function modalTroca(t0) {
  const t = { dataSolicitacao: D.hoje(), status: "", termoAssinado: false, ...t0 };
  const lista = colabsAtivos();
  const ro = !S.podeGravar;
  const m = abrirModal(`
    <div class="entre"><h3>${t.numero ? "Troca " + numeroTroca(t.numero) : "Nova troca de plantão"} ${t.status ? seloTroca(t) : ""}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <div class="duas" style="align-items:start">
      <div>
        <div class="linha-form" style="grid-template-columns:1fr 1fr">
          ${campo("Data da solicitação", `<input type="date" id="tr-sol-data" value="${esc(t.dataSolicitacao)}">`)}
          ${campo("Liderança que recebeu", `<input id="tr-lid" value="${esc(t.lideranca || "")}">`)}
          ${campo("Quem cede o plantão (solicitante)", `<select id="tr-sol">${opcoes(opColab(lista), t.solicitanteId, "Escolha…")}</select>`, "grid-column:1/-1")}
          ${campo("Plantão cedido (data)", `<input type="date" id="tr-ced" value="${esc(t.dataCedida || "")}">`)}
          <div id="tr-info-sol" class="muted" style="font-size:12px;align-self:end"></div>
          ${campo("Quem assume (substituto)", `<select id="tr-sub">${opcoes(opColab(lista), t.substitutoId, "Escolha…")}</select>`, "grid-column:1/-1")}
          <div id="tr-sug-sub" style="grid-column:1/-1;font-size:12px"></div>
          ${campo("Devolução (data em que o solicitante paga o plantão)", `<input type="date" id="tr-dev" value="${esc(t.dataDevolucao || "")}">`, "grid-column:1/-1")}
          <div id="tr-sug-dev" style="grid-column:1/-1;font-size:12px"></div>
          <label style="grid-column:1/-1;display:flex;gap:8px;align-items:center"><input type="checkbox" id="tr-termo" ${t.termoAssinado ? "checked" : ""}> Termo assinado pelos dois colaboradores</label>
          ${campo("Observação", `<textarea id="tr-obs" rows="2">${esc(t.obs || "")}</textarea>`, "grid-column:1/-1")}
        </div>
        ${t.autorizadoPor ? `<p class="muted" style="font-size:12px">Autorizada por ${esc(t.autorizadoPor)} em ${D.br((t.autorizadoEm || "").slice(0, 10))}.</p>` : ""}
        ${t.status === "DESCUMPRIDA" ? `<p class="erro" style="font-size:12px">Descumprida por ${esc((colabPorId(t.descumpridoPor) || {}).nome || "?")}.</p>` : ""}
      </div>
      <div><h3 class="sec">Conferência das regras</h3><div id="tr-conf"></div></div>
    </div>
    <div class="entre mt">
      <div class="flex">${t.id && !ro ? `<button class="btn perigo peq" data-acao="excluir">Excluir</button>` : ""}${t.id ? `<button class="btn peq" data-acao="termo">⬇ Termo de troca (PDF)</button>` : ""}</div>
      <div class="flex">${ro ? "" : t.status === "AUTORIZADA" ? `
        <button class="btn" data-acao="cancelar">Cancelar troca</button>
        <select id="tr-desc-por"><option value="">Descumprida por…</option></select><button class="btn" data-acao="descumprida">Marcar descumprida</button>
        <button class="btn pri" data-acao="quitar">✓ Devolução cumprida</button>
        <button class="btn" data-acao="salvar-aut">Salvar alterações</button>` : `
        <button class="btn" data-acao="negar">Negar</button>
        <button class="btn" data-acao="solicitada">Salvar como solicitada</button>
        <button class="btn pri" data-acao="autorizar" id="tr-btn-aut">✓ Autorizar</button>`}</div>
    </div>`, true);
  if (ro) $$("input,select,textarea", m).forEach((e) => (e.disabled = true));

  const ler = () => ({
    ...t, dataSolicitacao: val("#tr-sol-data", m) || D.hoje(), lideranca: up(val("#tr-lid", m)), solicitanteId: val("#tr-sol", m), substitutoId: val("#tr-sub", m),
    dataCedida: val("#tr-ced", m), dataDevolucao: val("#tr-dev", m), termoAssinado: val("#tr-termo", m), obs: val("#tr-obs", m),
  });
  const atualizar = () => {
    const x = ler();
    const sol = colabPorId(x.solicitanteId), sub = colabPorId(x.substitutoId);
    $("#tr-info-sol", m).innerHTML = sol && x.dataCedida ? `${esc(rotuloPlantao(plantaoEm(sol, x.dataCedida)))} · neste dia: ${chipCodigo(codigoEm(sol, x.dataCedida, t.id))}` : "";
    // sugestões de substituto: mesma função e turno, de folga no dia cedido
    let sug = "";
    if (sol && x.dataCedida && !ro) {
      const pS = plantaoEm(sol, x.dataCedida);
      const cands = S.dados.colaboradores.filter((c) => c.ativo !== false && c.id !== sol.id && up(c.funcao) === up(sol.funcao) && plantaoEm(c, x.dataCedida).periodo === pS.periodo
        && jornadaDoTurno(plantaoEm(c, x.dataCedida).turno) === jornadaDoTurno(pS.turno) && !ehPlantao(codigoEm(c, x.dataCedida, t.id))).slice(0, 12);
      sug = cands.length ? `<span class="muted">Sugestões (mesma função e turno, de folga no dia):</span> ${cands.map((c) => `<button class="link" data-sub="${c.id}">${esc(c.nome)}</button>`).join(" · ")}` : `<span class="fraco">Nenhum colaborador da mesma função e turno está de folga neste dia.</span>`;
    }
    $("#tr-sug-sub", m).innerHTML = sug;
    let sd = "";
    if (sol && sub && x.dataCedida && !ro) {
      const lim = prazoMaximo(x.dataCedida), datas = [];
      for (let d = D.soma(x.dataCedida, 1); d <= lim && datas.length < 10; d = D.soma(d, 1)) if (ehPlantao(codigoEm(sub, d, t.id)) && !ehPlantao(codigoEm(sol, d, t.id))) datas.push(d);
      sd = datas.length ? `<span class="muted">Datas possíveis para a devolução (até ${D.br(lim)}):</span> ${datas.map((d) => `<button class="link" data-dev="${d}">${SEMANA[D.dow(d)]} ${D.brc(d)}</button>`).join(" · ")}` : `<span class="fraco">Nenhuma data de devolução possível até ${D.br(lim)}.</span>`;
    }
    $("#tr-sug-dev", m).innerHTML = sd;
    $$("[data-sub]", m).forEach((b) => b.onclick = (e) => { e.preventDefault(); $("#tr-sub", m).value = b.dataset.sub; atualizar(); });
    $$("[data-dev]", m).forEach((b) => b.onclick = (e) => { e.preventDefault(); $("#tr-dev", m).value = b.dataset.dev; atualizar(); });
    const conf = conferirTroca(x);
    const ic = { ok: ["✓", "var(--verde)"], erro: ["✕", "var(--vermelho)"], alerta: ["!", "var(--laranja)"] };
    $("#tr-conf", m).innerHTML = conf.itens.map((i) => `<div style="display:flex;gap:8px;padding:4px 0;border-bottom:1px solid var(--linha);font-size:12.5px">
      <b style="color:${ic[i.st][1]};width:14px">${ic[i.st][0]}</b><div><div>${esc(i.regra)}${i.obrigatoria ? "" : ' <span class="fraco">(aviso)</span>'}</div><div class="fraco">${esc(i.detalhe)}</div></div></div>`).join("")
      + `<p style="font-weight:600;margin:10px 0 0;color:${conf.pode ? "var(--verde)" : "var(--vermelho)"}">${conf.pode ? "Todas as regras obrigatórias foram atendidas." : "Há regras obrigatórias não atendidas: a troca não pode ser autorizada."}</p>`;
    const ba = $("#tr-btn-aut", m); if (ba) ba.disabled = !conf.pode;
    const dp = $("#tr-desc-por", m);
    if (dp && sol && sub && dp.options.length === 1) dp.innerHTML = `<option value="">Descumprida por…</option>${opcoes([[sub.id, sub.nome + " (não cumpriu o plantão cedido)"], [sol.id, sol.nome + " (não devolveu)"]])}`;
    return { x, conf };
  };
  $$("input,select,textarea", m).forEach((e) => { e.addEventListener("change", atualizar); e.addEventListener("input", () => { if (e.type === "date") atualizar(); }); });
  atualizar();

  const gravar = async (mudar, msg) => {
    const { x, conf } = atualizar();
    if (!x.solicitanteId || !x.substitutoId || !x.dataCedida || !x.dataDevolucao) { toast("Preencha quem cede, quem assume, a data cedida e a devolução.", true); return; }
    const doc = { ...x, ...mudar(conf) };
    if (!doc.id) doc.id = uid("tr");
    if (!doc.numero) doc.numero = S.dados.trocas.reduce((mx, y) => Math.max(mx, y.numero || 0), 0) + 1;
    doc.motivos = conf.itens.filter((i) => i.st === "erro").map((i) => i.regra);
    if (await tentar(() => salvarDoc("trocas", doc), msg)) { fecharModal(); render(); }
  };
  acoes({
    fechar: fecharModal,
    termo: () => tentar(() => termoTroca(ler())),
    autorizar: () => { const { conf } = atualizar(); if (!conf.pode) return toast("A troca não atende todas as regras obrigatórias.", true); gravar(() => ({ status: "AUTORIZADA", autorizadoPor: S.usuario || "Gestor", autorizadoEm: new Date().toISOString() }), "Troca autorizada. FT e PT já aparecem na escala."); },
    solicitada: () => gravar(() => ({ status: "SOLICITADA" }), "Troca salva como solicitada."),
    negar: () => gravar(() => ({ status: "NEGADA" }), "Troca negada."),
    "salvar-aut": () => gravar(() => ({}), "Alterações salvas."),
    quitar: () => gravar(() => ({ status: "QUITADA" }), "Devolução registrada como cumprida."),
    descumprida: () => { const por = val("#tr-desc-por", m); if (!por) return toast("Escolha quem descumpriu.", true); gravar(() => ({ status: "DESCUMPRIDA", descumpridoPor: por }), "Troca marcada como descumprida."); },
    cancelar: async () => { if (await confirmar("Cancelar esta troca? FT e PT saem da escala.", "Cancelar troca")) { const doc = { ...t, status: "CANCELADA" }; if (await tentar(() => salvarDoc("trocas", doc), "Troca cancelada.")) render(); } },
    excluir: async () => { if (await confirmar(`Excluir a troca ${numeroTroca(t.numero)}? Esta ação não pode ser desfeita.`, "Excluir")) { if (await tentar(() => excluirDoc("trocas", t.id), "Troca excluída.")) render(); } },
  }, m);
}

// =====================================================================
// COLABORADORES
// =====================================================================
let buscaColab = "", mostrarInativos = false;
VIEWS.colaboradores = {
  html(per) {
    const b = norm(buscaColab);
    const lista = colaboradoresFiltrados(per, { incluirInativos: mostrarInativos }).filter((c) => !b || norm(`${c.nome} ${c.matricula} ${c.funcao} ${c.setor} ${c.supervisor}`).includes(b));
    return `
    <div class="entre mb">
      <div class="flex"><input id="busca-colab" placeholder="Buscar por nome, matrícula, função…" value="${esc(buscaColab)}" style="width:280px">
        <label class="flex" style="gap:4px"><input type="checkbox" id="ver-inativos" ${mostrarInativos ? "checked" : ""}> mostrar inativos</label></div>
      <div class="flex">
        <button class="btn" data-acao="baixar-planilha">⬇ Baixar planilha de cadastro</button>
        ${S.podeGravar ? `<button class="btn" data-acao="importar">⬆ Importar planilha</button><input type="file" id="arq-import" accept=".xlsx,.xls,.csv" hidden>
        <button class="btn pri" data-acao="novo">+ Novo colaborador</button>` : ""}
      </div>
    </div>
    ${!S.dados.colaboradores.length ? passoAPasso().replace(`<button class="btn pri" data-acao="ir-colab">Ir para Colaboradores</button>`, "") : lista.length ? `<div class="card" style="padding:0"><div class="rolagem"><table class="lista">
      <tr><th>Ord.</th><th>Nome</th><th>Matrícula</th><th>Função</th><th>Setor</th><th>Supervisor</th><th>Plantão (${D.brc(per.ini)})</th><th>Horário</th><th></th></tr>
      ${lista.map((c) => { const p = plantaoEm(c, per.ini); return `<tr class="${c.ativo === false ? "inativo" : ""}"><td class="mono">${esc(c.ordem ?? "")}</td>
        <td><b>${esc(c.nome)}</b>${c.registro ? `<div class="fraco" style="font-size:11px">${esc(c.registro)}</div>` : ""}${c.ativo === false ? ' <span class="fraco">(inativo)</span>' : ""}</td>
        <td class="mono">${esc(c.matricula || "")}</td><td>${esc(c.funcao || "")}</td><td>${esc(c.setor || "")}</td><td>${esc(c.supervisor || "")}</td>
        <td>${esc(rotuloPlantao(p))}${mudancasDe(c.id).length ? ' <span title="Tem mudança de plantão" style="color:#00A651">⇄</span>' : ""}</td><td class="mono" style="font-size:12px">${esc(horarioDe(p))}</td>
        <td><button class="btn peq" data-acao="editar" data-id="${c.id}">${S.podeGravar ? "Editar" : "Ver"}</button></td></tr>`; }).join("")}
    </table></div></div>` : `<div class="vazio">Nenhum colaborador encontrado com estes filtros.</div>`}`;
  },
  ligar(per) {
    const bc = $("#busca-colab");
    if (bc) bc.oninput = () => { buscaColab = bc.value; const pos = bc.selectionStart; render(); const n = $("#busca-colab"); n.focus(); n.setSelectionRange(pos, pos); };
    const vi = $("#ver-inativos"); if (vi) vi.onchange = () => { mostrarInativos = vi.checked; render(); };
    const arq = $("#arq-import");
    if (arq) arq.onchange = () => { const f = arq.files[0]; arq.value = ""; if (f) tentar(() => importarPlanilha(f)); };
    acoes({
      novo: () => modalColaborador({ setor: S.setor || cfg().setores[0] || "", periodo: "DIURNO", turno: "IMPAR", ativo: true }),
      editar: (b) => modalColaborador(colabPorId(b.dataset.id)),
      "baixar-planilha": () => tentar(() => planilhaCadastro()),
      importar: () => $("#arq-import").click(),
    }, $("#conteudo"));
  },
};

function modalColaborador(c0) {
  const c = { ...c0 };
  const ro = !S.podeGravar;
  const funcs = [...new Set(S.dados.colaboradores.map((x) => x.funcao).filter(Boolean))].sort();
  const sups = [...new Set(S.dados.colaboradores.map((x) => x.supervisor).filter(Boolean))].sort();
  const refCo = periodoAtual(S.offsetPeriodo).ini;
  const m = abrirModal(`
    <div class="entre"><h3>${c.id ? esc(c.nome) : "Novo colaborador"}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <div class="linha-form">
      ${campo("Nome completo", `<input id="co-nome" value="${esc(c.nome || "")}">`, "grid-column:span 2")}
      ${campo("Matrícula", `<input id="co-mat" value="${esc(c.matricula || "")}">`)}
      ${campo("Registro profissional (COREN, CRO…)", `<input id="co-reg" value="${esc(c.registro || "")}">`)}
      ${campo("Função", `<input id="co-func" list="dl-func" value="${esc(c.funcao || "")}"><datalist id="dl-func">${funcs.map((f) => `<option value="${esc(f)}">`).join("")}</datalist>`)}
      ${campo("Setor", `<select id="co-setor">${opcoes(cfg().setores, c.setor)}</select>`)}
      ${campo("Supervisor", `<input id="co-sup" list="dl-sup" value="${esc(c.supervisor || "")}"><datalist id="dl-sup">${sups.map((f) => `<option value="${esc(f)}">`).join("")}</datalist>`)}
      ${campo("Ordem na escala", `<input id="co-ordem" type="number" value="${esc(c.ordem ?? "")}">`)}
      ${htmlPlantaoCampos({ periodo: c.periodo, turno: c.ancora && regraContinua() ? turnoExibido(c.ancora, refCo) : c.turno, horario: c.horario }, "co")}
      ${regraContinua() ? `<div class="fraco" style="grid-column:1/-1;font-size:12px;margin-top:-6px">12x36 desta unidade alterna dia sim, dia não sem quebra entre os meses: o Ímpar/Par vale para o período de ${D.br(refCo)} a ${D.br(D.soma(D.somaMes(refCo, 1), -1))}.</div>` : ""}
      ${campo("Fim do período de experiência", `<input type="date" id="co-exp" value="${esc(c.fimExperiencia || "")}">`)}
      ${campo("Última medida disciplinar", `<input type="date" id="co-med" value="${esc(c.medidaDisciplinar || "")}">`)}
      <label style="display:flex;gap:8px;align-items:center;align-self:end"><input type="checkbox" id="co-ativo" ${c.ativo !== false ? "checked" : ""}> Ativo</label>
    </div>
    <div class="card mt" style="background:var(--claro)"><b>Prévia — próximos 5 plantões pelo cadastro:</b> <span id="co-previa"></span>
      ${c.id && mudancasDe(c.id).length ? `<div class="muted" style="font-size:12px;margin-top:6px">Mudanças de plantão registradas: ${mudancasDe(c.id).map((x) => `a partir de ${D.br(x.aPartir)} → ${esc(rotuloPlantao(x))}`).join("; ")}. Elas valem por cima do cadastro.</div>` : ""}</div>
    <div class="entre mt"><div>${c.id && !ro ? `<button class="btn perigo" data-acao="excluir">Excluir</button>` : ""}</div>
      <div class="flex"><button class="btn" data-acao="fechar">Fechar</button>${ro ? "" : `<button class="btn pri" data-acao="salvar">Salvar</button>`}</div></div>`, true);
  if (ro) $$("input,select", m).forEach((e) => (e.disabled = true));
  const previa = () => { $("#co-previa", m).innerHTML = previaPlantoes(lerPlantao(m, "co"), D.hoje(), 5, refCo); };
  ligarPlantaoCampos(m, "co", previa);
  previa();
  acoes({
    fechar: fecharModal,
    salvar: async () => {
      const p = comAncora(lerPlantao(m, "co"), refCo);
      const doc = {
        ...c, id: c.id || uid("co"), nome: up(val("#co-nome", m)), matricula: val("#co-mat", m), registro: up(val("#co-reg", m)), funcao: up(val("#co-func", m)),
        setor: val("#co-setor", m), supervisor: up(val("#co-sup", m)), ordem: val("#co-ordem", m) === "" ? "" : Number(val("#co-ordem", m)),
        periodo: p.periodo, turno: p.turno, ancora: p.ancora, horario: p.horario, fimExperiencia: val("#co-exp", m), medidaDisciplinar: val("#co-med", m), ativo: val("#co-ativo", m),
      };
      if (!doc.nome) return toast("Informe o nome.", true);
      if (doc.matricula && S.dados.colaboradores.some((x) => x.id !== doc.id && String(x.matricula) === doc.matricula)) return toast(`A matrícula ${doc.matricula} já está cadastrada.`, true);
      if (await tentar(() => salvarDoc("colaboradores", doc), "Colaborador salvo.")) { fecharModal(); render(); }
    },
    excluir: async () => {
      const usos = S.dados.ocorrencias.filter((o) => o.colaboradorId === c.id).length + S.dados.trocas.filter((t) => t.solicitanteId === c.id || t.substitutoId === c.id).length;
      if (usos) {
        if (await confirmar(`${esc(c.nome)} tem ${usos} ocorrência(s)/troca(s) registrada(s). Para não perder o histórico, ele(a) será marcado(a) como <b>inativo(a)</b> em vez de excluído(a).`, "Marcar inativo")) {
          if (await tentar(() => salvarDoc("colaboradores", { ...c, ativo: false }), "Colaborador marcado como inativo.")) render();
        }
        return;
      }
      if (await confirmar(`Excluir ${esc(c.nome)}? Esta ação não pode ser desfeita.`, "Excluir")) { if (await tentar(() => excluirDoc("colaboradores", c.id), "Colaborador excluído.")) render(); }
    },
  }, m);
}

// =====================================================================
// OCORRÊNCIAS E MUDANÇAS DE PLANTÃO
// =====================================================================
let ocSoPeriodo = true;
VIEWS.ocorrencias = {
  html(per) {
    const ids = new Set(colaboradoresFiltrados(per, { incluirInativos: true }).map((c) => c.id));
    let lista = S.dados.ocorrencias.filter((o) => ids.has(o.colaboradorId));
    if (ocSoPeriodo) lista = lista.filter((o) => (o.tipo === "MUDANCA" ? o.aPartir <= per.fim : o.inicio <= per.fim && (o.fim || o.inicio) >= per.ini));
    lista.sort((a, b) => ((a.inicio || a.aPartir) < (b.inicio || b.aPartir) ? 1 : -1));
    return `
    <div class="entre mb">
      <label class="flex" style="gap:6px"><input type="checkbox" id="oc-periodo" ${ocSoPeriodo ? "checked" : ""}> Somente o período ${D.brc(per.ini)} a ${D.brc(per.fim)}</label>
      ${S.podeGravar ? `<div class="flex"><button class="btn" data-acao="mudanca">⇄ Mudança de plantão</button><button class="btn pri" data-acao="nova">+ Lançar ocorrência</button></div>` : ""}
    </div>
    <div class="card mb" style="font-size:12.5px"><b>Códigos:</b> ${cfg().legenda.filter((l) => !["PD", "PN", "F", "PD48", "PN48", "EXP", "EXP4"].includes(l.codigo)).map((l) => `${chipCodigo(l.codigo)} ${esc(l.descricao)}`).join(" &nbsp; ")}
      <div class="fraco" style="margin-top:4px">Uma ocorrência de vários dias (ex.: férias de 30 dias) é lançada de uma vez. A mudança de plantão vale a partir da data informada e não altera os meses anteriores.</div></div>
    ${lista.length ? `<div class="card" style="padding:0"><div class="rolagem"><table class="lista">
      <tr><th>Tipo</th><th>Colaborador</th><th>Datas</th><th>Detalhe</th><th>Observação</th><th></th></tr>
      ${lista.map((o) => { const c = colabPorId(o.colaboradorId) || { nome: "?" }; return o.tipo === "MUDANCA"
        ? `<tr><td><span class="selo" style="background:#00A65122;color:#00813F">⇄ Mudança</span></td><td>${esc(c.nome)}</td><td>a partir de ${D.br(o.aPartir)}</td><td>${esc(rotuloPlantao(o))}${o.horario ? " · " + esc(o.horario) : ""}</td><td class="muted">${esc(o.motivo || "")}</td>
          <td style="white-space:nowrap">${S.podeGravar ? `<button class="btn peq" data-acao="editar" data-id="${o.id}">Editar</button> <button class="btn peq perigo" data-acao="excluir" data-id="${o.id}">Excluir</button>` : ""}</td></tr>`
        : `<tr><td>${chipCodigo(o.codigo)}</td><td>${esc(c.nome)}</td><td>${D.br(o.inicio)}${o.fim && o.fim !== o.inicio ? " a " + D.br(o.fim) + ` <span class="fraco">(${D.diff(o.inicio, o.fim) + 1} dias)</span>` : ""}</td><td>${esc((legendaDe(o.codigo) || {}).descricao || "")}</td><td class="muted">${esc(o.obs || "")}</td>
          <td style="white-space:nowrap">${S.podeGravar ? `<button class="btn peq" data-acao="editar" data-id="${o.id}">Editar</button> <button class="btn peq perigo" data-acao="excluir" data-id="${o.id}">Excluir</button>` : ""}</td></tr>`; }).join("")}
    </table></div></div>` : `<div class="vazio">Nenhuma ocorrência ${ocSoPeriodo ? "neste período" : "lançada"}.</div>`}`;
  },
  ligar() {
    const cb = $("#oc-periodo"); if (cb) cb.onchange = () => { ocSoPeriodo = cb.checked; render(); };
    acoes({
      nova: () => modalOcorrencia({}),
      mudanca: () => modalMudanca({}),
      editar: (b) => { const o = S.dados.ocorrencias.find((x) => x.id === b.dataset.id); o.tipo === "MUDANCA" ? modalMudanca(o) : modalOcorrencia(o); },
      excluir: async (b) => {
        const o = S.dados.ocorrencias.find((x) => x.id === b.dataset.id), c = colabPorId(o.colaboradorId) || {};
        const desc = o.tipo === "MUDANCA" ? `a mudança de plantão de ${esc(c.nome)} (a partir de ${D.br(o.aPartir)})` : `a ocorrência ${esc(o.codigo)} de ${esc(c.nome)} (${D.br(o.inicio)}${o.fim && o.fim !== o.inicio ? " a " + D.br(o.fim) : ""})`;
        if (await confirmar(`Excluir ${desc}? A escala volta ao padrão nesses dias.`, "Excluir")) { if (await tentar(() => excluirDoc("ocorrencias", o.id), "Excluída.")) render(); }
      },
    }, $("#conteudo"));
  },
};

function modalOcorrencia(o0) {
  const o = { tipo: "OCORRENCIA", codigo: "AT", inicio: D.hoje(), ...o0 };
  if (!o.fim) o.fim = o.inicio;
  const lista = colabsAtivos();
  if (o.colaboradorId && !lista.some((c) => c.id === o.colaboradorId)) lista.unshift(colabPorId(o.colaboradorId));
  const cods = cfg().legenda.filter((l) => !["PD", "PN", "PD48", "PN48", "EXP", "EXP4"].includes(l.codigo)).map((l) => [l.codigo, `${l.codigo} — ${l.descricao}`]);
  const m = abrirModal(`
    <div class="entre"><h3>${o.id ? "Editar ocorrência" : "Lançar ocorrência"}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <div class="linha-form" style="grid-template-columns:1fr 1fr">
      ${campo("Colaborador", `<select id="oc-colab">${opcoes(opColab(lista), o.colaboradorId, "Escolha…")}</select>`, "grid-column:1/-1")}
      ${campo("Código", `<select id="oc-cod">${opcoes(cods, o.codigo)}</select>`, "grid-column:1/-1")}
      ${campo("De", `<input type="date" id="oc-ini" value="${esc(o.inicio)}">`)}
      ${campo("Até", `<input type="date" id="oc-fim" value="${esc(o.fim)}">`)}
      ${campo("Observação", `<input id="oc-obs" value="${esc(o.obs || "")}" placeholder="Ex.: CID, nº do atestado, motivo…">`, "grid-column:1/-1")}
    </div>
    <p class="muted" id="oc-resumo" style="font-size:12px"></p>
    <div class="flex mt" style="justify-content:flex-end"><button class="btn" data-acao="fechar">Cancelar</button><button class="btn pri" data-acao="salvar">Salvar</button></div>`);
  const resumo = () => {
    const ini = val("#oc-ini", m), fim = val("#oc-fim", m), c = colabPorId(val("#oc-colab", m));
    if (!ini || !fim || fim < ini) { $("#oc-resumo", m).innerHTML = fim && ini && fim < ini ? `<span class="erro">A data final é anterior à inicial.</span>` : ""; return; }
    const n = D.diff(ini, fim) + 1;
    let pl = 0; if (c) { const fer = feriadosSet(); D.lista(ini, fim).forEach((d) => { if (ehPlantao(codigoBase(c, d, fer))) pl++; }); }
    $("#oc-resumo", m).textContent = `${n} dia(s)${c ? `, dos quais ${pl} seriam plantão de ${c.nome}` : ""}.`;
  };
  $("#oc-ini", m).addEventListener("change", () => { if (val("#oc-fim", m) < val("#oc-ini", m)) $("#oc-fim", m).value = val("#oc-ini", m); resumo(); });
  ["#oc-fim", "#oc-colab"].forEach((s) => $(s, m).addEventListener("change", resumo));
  resumo();
  acoes({
    fechar: fecharModal,
    salvar: async () => {
      const doc = { ...o, id: o.id || uid("oc"), tipo: "OCORRENCIA", colaboradorId: val("#oc-colab", m), codigo: val("#oc-cod", m), inicio: val("#oc-ini", m), fim: val("#oc-fim", m), obs: val("#oc-obs", m), criadoEm: o.criadoEm || new Date().toISOString() };
      if (!doc.colaboradorId) return toast("Escolha o colaborador.", true);
      if (!doc.inicio || !doc.fim || doc.fim < doc.inicio) return toast("Confira as datas.", true);
      if (await tentar(() => salvarDoc("ocorrencias", doc), "Ocorrência salva.")) { fecharModal(); render(); }
    },
  }, m);
}

function modalMudanca(m0) {
  const mu = { tipo: "MUDANCA", aPartir: D.hoje(), ...m0 };
  const lista = colabsAtivos();
  const c0 = colabPorId(mu.colaboradorId);
  const atual = c0 ? plantaoEm(c0, D.soma(mu.aPartir, -1)) : { periodo: "DIURNO", turno: "IMPAR" };
  const pIni = mu.turno ? mu : { periodo: atual.periodo, turno: atual.turno, horario: "" };
  const m = abrirModal(`
    <div class="entre"><h3>${mu.id ? "Editar mudança de plantão" : "Mudança de plantão"}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <p class="muted" style="margin-top:0;font-size:12.5px">A partir da data escolhida o colaborador passa para o novo plantão. Os dias anteriores continuam como estavam.</p>
    <div class="linha-form">
      ${campo("Colaborador", `<select id="mu-colab">${opcoes(opColab(lista), mu.colaboradorId, "Escolha…")}</select>`, "grid-column:span 2")}
      ${campo("A partir de", `<input type="date" id="mu-data" value="${esc(mu.aPartir)}">`)}
      ${htmlPlantaoCampos(pIni, "mu")}
      ${campo("Motivo", `<input id="mu-motivo" value="${esc(mu.motivo || "")}">`, "grid-column:span 2")}
    </div>
    <div class="card mt" style="background:var(--claro);font-size:13px"><div id="mu-atual"></div><div style="margin-top:6px"><b>Próximos 5 plantões no novo plantão:</b> <span id="mu-previa"></span></div></div>
    <div class="flex mt" style="justify-content:flex-end"><button class="btn" data-acao="fechar">Cancelar</button><button class="btn pri" data-acao="salvar">Salvar mudança</button></div>`);
  const atualizar = () => {
    const c = colabPorId(val("#mu-colab", m)), d = val("#mu-data", m) || D.hoje();
    $("#mu-atual", m).innerHTML = c ? `Plantão antes de ${D.br(d)}: <b>${esc(rotuloPlantao(plantaoEm(c, D.soma(d, -1))))}</b>` : "";
    $("#mu-previa", m).innerHTML = previaPlantoes(lerPlantao(m, "mu"), d, 5, d);
  };
  ligarPlantaoCampos(m, "mu", atualizar);
  $("#mu-colab", m).addEventListener("change", () => {
    const c = colabPorId(val("#mu-colab", m)); if (!c || mu.id) return atualizar();
    const p = plantaoEm(c, D.soma(val("#mu-data", m) || D.hoje(), -1));
    const jor = jornadaDoTurno(p.turno) || "12x36";
    $("#mu-periodo", m).value = p.periodo || "DIURNO"; $("#mu-jornada", m).value = jor; $("#mu-jornada", m).onchange(); $("#mu-turno", m).value = p.turno || JORNADAS[jor][0];
    atualizar();
  });
  $("#mu-data", m).addEventListener("change", atualizar);
  atualizar();
  acoes({
    fechar: fecharModal,
    salvar: async () => {
      const p = comAncora(lerPlantao(m, "mu"), val("#mu-data", m) || D.hoje());
      const doc = { ...mu, id: mu.id || uid("mu"), tipo: "MUDANCA", colaboradorId: val("#mu-colab", m), aPartir: val("#mu-data", m), ...p, motivo: val("#mu-motivo", m), criadoEm: mu.criadoEm || new Date().toISOString() };
      if (!doc.colaboradorId) return toast("Escolha o colaborador.", true);
      if (!doc.aPartir) return toast("Informe a data.", true);
      if (await tentar(() => salvarDoc("ocorrencias", doc), "Mudança de plantão salva.")) { fecharModal(); render(); }
    },
  }, m);
}

// =====================================================================
// RESUMO
// =====================================================================
function horasDoDia(p) {
  if (p && p.turno === "SEGSEX") {
    const h = horarioDe(p).match(/(\d{1,2})[:H](\d{2}).*?(\d{1,2})[:H](\d{2})/i);
    if (h) { const t = (Number(h[3]) * 60 + Number(h[4]) - Number(h[1]) * 60 - Number(h[2]) + 1440) % 1440; return Math.max(0, t / 60 - 1); }
    return 8;
  }
  return Number(cfg().horasPorPlantao) || 12;
}
function dadosResumo(per) {
  const cods = cfg().legenda.map((l) => l.codigo);
  const r = calcularPeriodo(per);
  const linhas = r.linhas.map((l) => {
    const cont = {}; cods.forEach((k) => (cont[k] = 0));
    let horas = 0;
    l.dias.forEach((cel) => { cont[cel.codigo] = (cont[cel.codigo] || 0) + 1; if (ehPlantao(cel.codigo)) horas += horasDoDia(plantaoEm(l.c, cel.iso)); });
    return { c: l.c, plantao: l.plantao, cont, plantoes: CODIGOS_PLANTAO.reduce((s, k) => s + (cont[k] || 0), 0), folgas: CODIGOS_FOLGA.reduce((s, k) => s + (cont[k] || 0), 0), horas, pct: l.presenca.pct };
  });
  return { cods, linhas };
}
VIEWS.resumo = {
  html(per) {
    const { cods, linhas } = dadosResumo(per);
    if (!linhas.length) return `<div class="vazio">Nenhum colaborador neste filtro.</div>`;
    const tot = (f) => linhas.reduce((s, l) => s + f(l), 0);
    return `
    <div class="entre mb"><p class="muted" style="margin:0">Contagem de ${D.br(per.ini)} a ${D.br(per.fim)}. Plantões = ${CODIGOS_PLANTAO.join(" + ")}; folgas = ${CODIGOS_FOLGA.join(" + ")}.</p>
      <button class="btn pri" data-acao="excel">⬇ Baixar Excel (escala + resumo)</button></div>
    <div class="card" style="padding:0"><div class="rolagem"><table class="lista">
      <tr><th>Colaborador</th><th>Função</th><th>Plantão</th>${cods.map((k) => `<th style="text-align:center">${chipCodigo(k)}</th>`).join("")}<th style="text-align:center">Plantões</th><th style="text-align:center">Folgas</th><th style="text-align:center">Horas</th><th style="text-align:center">Presença</th></tr>
      ${linhas.map((l) => `<tr><td><b>${esc(l.c.nome)}</b><div class="fraco" style="font-size:11px">${esc(l.c.matricula || "")}</div></td><td>${esc(l.c.funcao || "")}</td><td style="font-size:12px">${esc(rotuloCurto(l.plantao))}</td>
        ${cods.map((k) => `<td style="text-align:center;${l.cont[k] ? "" : "color:var(--fraco)"}">${l.cont[k] || 0}</td>`).join("")}
        <td style="text-align:center"><b>${l.plantoes}</b></td><td style="text-align:center">${l.folgas}</td><td style="text-align:center">${l.horas}</td>
        <td style="text-align:center;color:${corPct(l.pct)};font-weight:600">${l.pct === null ? "—" : l.pct + "%"}</td></tr>`).join("")}
      <tr style="background:var(--claro);font-weight:700"><td colspan="3">TOTAL (${linhas.length})</td>${cods.map((k) => `<td style="text-align:center">${tot((l) => l.cont[k] || 0)}</td>`).join("")}
        <td style="text-align:center">${tot((l) => l.plantoes)}</td><td style="text-align:center">${tot((l) => l.folgas)}</td><td style="text-align:center">${tot((l) => l.horas)}</td><td></td></tr>
    </table></div></div>`;
  },
  ligar(per) { acoes({ excel: () => tentar(() => excelEscala(per)) }, $("#conteudo")); },
};

// =====================================================================
// CONFIGURAÇÕES
// =====================================================================
let rascunhoCfg = null;
const clonar = (o) => JSON.parse(JSON.stringify(o));
function lerCamposCfg() {
  const r = rascunhoCfg; if (!$("#cf-unidade")) return r;
  r.unidade = up(val("#cf-unidade")); r.tituloEscala = up(val("#cf-titulo")); r.diaInicio = Math.min(28, Math.max(1, Number(val("#cf-dia")) || 21));
  PERIODOS.forEach((p) => (r.horarios[p] = up(val(`#cf-h-${p}`))));
  r.horasPorPlantao = Number(val("#cf-horas")) || 12; r.obs = up(val("#cf-obs"));
  const regraAntes = r.regra12x36 || "dia_mes";
  r.regra12x36 = val("#cf-regra") || "dia_mes"; r.codigosSimples = val("#cf-codigos") !== "0";
  if (regraAntes !== r.regra12x36) r._regraMudou = true;
  r.assinaturas = [0, 1, 2].map((i) => up(val(`#cf-ass-${i}`)));
  $$("[data-leg]").forEach((row) => { const i = Number(row.dataset.leg); const l = r.legenda[i]; if (!l.fixo) { l.codigo = up(val(".lc", row)); } l.descricao = up(val(".ld", row)); l.fundo = val(".lf", row).toUpperCase(); l.texto = val(".lt", row).toUpperCase(); });
  $$("[data-fer]").forEach((row) => { const i = Number(row.dataset.fer); r.feriados[i] = { data: val(".fd", row), descricao: up(val(".fn", row)) }; });
  const t = r.troca;
  t.pilotoInicio = val("#cf-pi"); t.pilotoFim = val("#cf-pf"); t.antecedenciaDiasUteis = Number(val("#cf-ant")); t.prazoDevolucaoMeses = Number(val("#cf-prazo")); t.maxPorMes = Number(val("#cf-max"));
  t.regraUnidade.antecedenciaDiasUteis = Number(val("#cf-u-ant")); t.regraUnidade.prazoDevolucaoDias = Number(val("#cf-u-prazo")); t.usarRegraUnidade = val("#cf-usar-unidade") === "1";
  return r;
}
VIEWS.config = {
  html() {
    if (!rascunhoCfg) rascunhoCfg = clonar(cfg());
    const r = rascunhoCfg, t = r.troca, ro = !S.podeGravar;
    const usoSetor = (s) => S.dados.colaboradores.filter((c) => c.setor === s).length;
    const fers = r.feriados.map((f, i) => ({ ...f, i })).sort((a, b) => (a.data < b.data ? -1 : 1));
    return `
    ${ro ? `<div class="aviso-local" style="margin-bottom:12px">Seu usuário pode só consultar as configurações.</div>` : ""}
    <div class="duas">
      <div class="card"><h3 class="sec">Unidade e escala</h3><div class="linha-form" style="grid-template-columns:1fr 1fr">
        ${campo("Nome da unidade (aparece na escala)", `<input id="cf-unidade" value="${esc(r.unidade)}">`, "grid-column:1/-1")}
        ${campo("Título da escala", `<input id="cf-titulo" value="${esc(r.tituloEscala)}">`, "grid-column:1/-1")}
        ${campo("Dia de início do período", `<input id="cf-dia" type="number" min="1" max="28" value="${esc(r.diaInicio)}">`)}
        ${campo("Horas por plantão (12x36 / 12x48)", `<input id="cf-horas" type="number" value="${esc(r.horasPorPlantao)}">`)}
        ${campo("Regra do 12x36", `<select id="cf-regra">${opcoes([["dia_mes", "Ímpar/Par pelo dia do mês (ímpar trabalha 31 e 1)"], ["continua", "Alterna sem parar entre os meses"]], r.regra12x36 || "dia_mes")}</select>`, "grid-column:1/-1")}
        ${campo("Códigos de plantão", `<select id="cf-codigos">${opcoes([["1", "PD/PN para todos"], ["0", "PD48/PN48 no 12x48, EXP no administrativo, EXP4 no parcial"]], r.codigosSimples === false ? "0" : "1")}</select>`, "grid-column:1/-1")}
        ${PERIODOS.map((p) => campo(`Horário ${p.toLowerCase()}`, `<input id="cf-h-${p}" value="${esc(r.horarios[p])}">`)).join("")}
        ${campo("OBS (rodapé da escala)", `<textarea id="cf-obs" rows="2">${esc(r.obs)}</textarea>`, "grid-column:1/-1")}
        ${[0, 1, 2].map((i) => campo(`Assinatura ${i + 1}`, `<input id="cf-ass-${i}" value="${esc(r.assinaturas[i] || "")}">`)).join("")}
      </div></div>
      <div class="card"><h3 class="sec">Setores</h3>
        <table class="lista">${r.setores.map((s, i) => `<tr><td>${esc(s)}</td><td class="muted" style="font-size:12px">${usoSetor(s)} colaborador(es)</td><td style="text-align:right">${ro ? "" : `<button class="btn peq" data-acao="setor-sobe" data-i="${i}" ${i ? "" : "disabled"}>↑</button> <button class="btn peq perigo" data-acao="setor-rem" data-i="${i}">✕</button>`}</td></tr>`).join("")}</table>
        ${ro ? "" : `<div class="flex mt"><input id="cf-novo-setor" placeholder="Novo setor" style="flex:1"><button class="btn" data-acao="setor-add">Adicionar</button></div>`}
      </div>
    </div>
    <div class="duas mt">
      <div class="card"><h3 class="sec">Legenda (códigos e cores)</h3>
        <p class="fraco" style="font-size:12px;margin-top:0">F, FF, PD e PN são fixos: dá para mudar a descrição e a cor, mas não o código. Plantão = PD, PN, PT · folga = F, FF, FT.</p>
        <table class="lista"><tr><th>Código</th><th>Descrição</th><th>Fundo</th><th>Texto</th><th></th></tr>
        ${r.legenda.map((l, i) => `<tr data-leg="${i}"><td><input class="lc" value="${esc(l.codigo)}" ${l.fixo ? "disabled" : ""} style="width:60px"></td><td><input class="ld" value="${esc(l.descricao)}"></td>
          <td><input type="color" class="lf" value="${esc(l.fundo)}"></td><td><input type="color" class="lt" value="${esc(l.texto)}"></td>
          <td>${l.fixo || ro ? "" : `<button class="btn peq perigo" data-acao="leg-rem" data-i="${i}">✕</button>`}</td></tr>`).join("")}</table>
        ${ro ? "" : `<button class="btn mt" data-acao="leg-add">+ Novo código</button>`}
      </div>
      <div class="card"><h3 class="sec">Feriados (${r.feriados.length})</h3>
        <p class="fraco" style="font-size:12px;margin-top:0">Feriado aparece em azul na escala. Quem está de folga no feriado recebe FF; o administrativo não trabalha.</p>
        <div style="max-height:380px;overflow:auto"><table class="lista">${fers.map((f) => `<tr data-fer="${f.i}"><td><input type="date" class="fd" value="${esc(f.data)}"></td><td><input class="fn" value="${esc(f.descricao)}"></td><td>${ro ? "" : `<button class="btn peq perigo" data-acao="fer-rem" data-i="${f.i}">✕</button>`}</td></tr>`).join("")}</table></div>
        ${ro ? "" : `<button class="btn mt" data-acao="fer-add">+ Feriado</button>`}
      </div>
    </div>
    <div class="card mt"><h3 class="sec">Trocas de plantão</h3><div class="linha-form">
      ${campo("Início do piloto", `<input type="date" id="cf-pi" value="${esc(t.pilotoInicio)}">`)}
      ${campo("Fim do piloto", `<input type="date" id="cf-pf" value="${esc(t.pilotoFim)}">`)}
      ${campo("Máximo de trocas por mês", `<input type="number" id="cf-max" value="${esc(t.maxPorMes)}">`)}
      ${campo("Regra em uso", `<select id="cf-usar-unidade">${opcoes([["0", "Regra do piloto (Memorando 08/2026)"], ["1", "Regra da unidade"]], t.usarRegraUnidade ? "1" : "0")}</select>`)}
      ${campo("Piloto: antecedência (dias úteis)", `<input type="number" id="cf-ant" value="${esc(t.antecedenciaDiasUteis)}">`)}
      ${campo("Piloto: prazo de devolução (meses)", `<input type="number" id="cf-prazo" value="${esc(t.prazoDevolucaoMeses)}">`)}
      ${campo("Unidade: antecedência (dias úteis)", `<input type="number" id="cf-u-ant" value="${esc(t.regraUnidade.antecedenciaDiasUteis)}">`)}
      ${campo("Unidade: prazo de devolução (dias)", `<input type="number" id="cf-u-prazo" value="${esc(t.regraUnidade.prazoDevolucaoDias)}">`)}
    </div></div>
    ${ro ? "" : `<div class="flex mt" style="justify-content:flex-end;position:sticky;bottom:0;background:var(--bg);padding:10px 0">
      <button class="btn" data-acao="descartar">Descartar alterações</button><button class="btn pri" data-acao="salvar">Salvar configurações</button></div>`}
    <div class="card mt"><h3 class="sec">Cópia dos dados</h3>
      <p class="muted" style="margin-top:0;font-size:13px">Guarde uma cópia de tudo (configurações, colaboradores, ocorrências e trocas) ou leve os dados entre o arquivo local e o sistema online.</p>
      <div class="flex">
        <button class="btn" data-acao="exportar">⬇ Baixar cópia (.json)</button>
        ${ro ? "" : `<button class="btn" data-acao="importar-json">⬆ Restaurar cópia (.json)</button><input type="file" id="arq-json" accept=".json,application/json" hidden>`}
        <button class="btn" data-acao="arquivo-embutido">⬇ Baixar arquivo do sistema com os dados</button>
      </div></div>`;
  },
  ligar() {
    const raiz = $("#conteudo");
    if (!S.podeGravar) $$("input,select,textarea", raiz).forEach((e) => { if (e.type !== "file") e.disabled = true; });
    const redesenhar = () => { lerCamposCfg(); raiz.innerHTML = VIEWS.config.html(); VIEWS.config.ligar(); };
    const arq = $("#arq-json");
    if (arq) arq.onchange = () => { const f = arq.files[0]; arq.value = ""; if (f) tentar(() => restaurarCopia(f)); };
    acoes({
      "setor-add": () => { const n = up(val("#cf-novo-setor")); if (!n) return; if (rascunhoCfg.setores.includes(n)) return toast("Este setor já existe.", true); lerCamposCfg(); rascunhoCfg.setores.push(n); redesenhar(); },
      "setor-rem": (b) => { const s = rascunhoCfg.setores[b.dataset.i]; const n = S.dados.colaboradores.filter((c) => c.setor === s).length; if (n) return toast(`Não dá para remover ${s}: ${n} colaborador(es) estão nele.`, true); lerCamposCfg(); rascunhoCfg.setores.splice(b.dataset.i, 1); redesenhar(); },
      "setor-sobe": (b) => { lerCamposCfg(); const i = Number(b.dataset.i), s = rascunhoCfg.setores; [s[i - 1], s[i]] = [s[i], s[i - 1]]; redesenhar(); },
      "leg-add": () => { lerCamposCfg(); rascunhoCfg.legenda.push({ codigo: "", descricao: "", fundo: "#FFFFFF", texto: "#000000" }); redesenhar(); },
      "leg-rem": (b) => { lerCamposCfg(); rascunhoCfg.legenda.splice(b.dataset.i, 1); redesenhar(); },
      "fer-add": () => { lerCamposCfg(); rascunhoCfg.feriados.push({ data: D.hoje(), descricao: "" }); redesenhar(); },
      "fer-rem": (b) => { lerCamposCfg(); rascunhoCfg.feriados.splice(b.dataset.i, 1); redesenhar(); },
      descartar: () => { rascunhoCfg = null; render(); },
      salvar: async () => {
        const r = lerCamposCfg();
        const cods = r.legenda.map((l) => l.codigo);
        if (cods.some((c) => !c)) return toast("Todo código da legenda precisa ter uma sigla.", true);
        if (new Set(cods).size !== cods.length) return toast("Há códigos repetidos na legenda.", true);
        if (r.feriados.some((f) => !f.data)) return toast("Há feriado sem data.", true);
        const usados = new Set(S.dados.ocorrencias.filter((o) => o.tipo !== "MUDANCA").map((o) => o.codigo));
        const sumiu = [...usados].filter((c) => !cods.includes(c));
        if (sumiu.length) return toast(`O código ${sumiu.join(", ")} tem ocorrências lançadas e não pode sair da legenda.`, true);
        const antes = S.dados.config;
        if (r._regraMudou && !(await confirmar("Você mudou a regra do 12x36. Os plantões ímpar/par de todos os colaboradores 12x36 passam a ser calculados pela nova regra. Confirma?", "Mudar a regra"))) return;
        delete r._regraMudou;
        S.dados.config = completarConfig(clonar(r));
        if (await tentar(salvarConfig, "Configurações salvas.")) { rascunhoCfg = null; render(); } else S.dados.config = antes;
      },
      exportar: () => { baixar(new Blob([JSON.stringify(S.dados, null, 1)], { type: "application/json" }), `controle-escala-jurunas-${D.hoje()}.json`); },
      "importar-json": () => $("#arq-json").click(),
      "arquivo-embutido": () => tentar(baixarArquivoComDados),
    }, raiz);
  },
};

async function restaurarCopia(arquivo) {
  const j = JSON.parse(await arquivo.text());
  if (!j || !Array.isArray(j.colaboradores)) throw new Error("Este arquivo não é uma cópia do Controle de Escala.");
  const n = `${j.colaboradores.length} colaboradores, ${(j.ocorrencias || []).length} ocorrências e ${(j.trocas || []).length} trocas`;
  if (!(await confirmar(`Restaurar a cópia com ${n}? <b>Os dados atuais ${S.modo === "online" ? "do sistema online" : "deste navegador"} serão substituídos.</b>`, "Restaurar"))) return;
  const dados = { config: completarConfig(j.config), colaboradores: j.colaboradores, ocorrencias: j.ocorrencias || [], trocas: j.trocas || [] };
  const docs = [{ colecao: "config", id: "config", dados: dados.config }];
  ["colaboradores", "ocorrencias", "trocas"].forEach((k) => dados[k].forEach((d) => docs.push({ colecao: k, id: d.id, dados: d })));
  if (!S.podeGravar) throw new Error("Seu usuário pode só consultar estes dados.");
  S.dados = dados;
  await Armazem.lote(docs, true);
  rascunhoCfg = null;
  toast("Cópia restaurada.");
  render();
}
function baixarArquivoComDados() {
  const json = JSON.stringify(S.dados).replace(/</g, "\\u003c");
  const html = HTML_BASE.replace(/(<script id="dados-embutidos" type="application\/json">)[\s\S]*?(<\/script>)/, (_, a, b) => a + json + b);
  baixar(new Blob(["<!DOCTYPE html>\n" + html], { type: "text/html" }), `controle-escala-jurunas-${D.hoje()}.html`);
}

// =====================================================================
// USUÁRIOS (administrador) — login por CPF e senha
// =====================================================================
const fmtCPF = (v) => { const d = String(v || "").replace(/\D/g, "").slice(0, 11); return d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1-$2"); };
function cpfOk(v) {
  const c = String(v || "").replace(/\D/g, "");
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
function mascaraCPF(inp) { inp.addEventListener("input", () => { inp.value = fmtCPF(inp.value); }); }
const NOMES_UNIDADE = { TERRA_FIRME: "UPA Terra Firme", JURUNAS: "UPA Jurunas" };
const PERFIL_TXT = { super: "Super usuário (todas as unidades e tudo)", admin: "Administrador da unidade (inclui usuários)", gestor: "Gestor (lança e altera)", consulta: "Somente consulta" };
const perfisQuePosso = () => Object.entries(PERFIL_TXT).filter(([k]) => k !== "super" || S.perfil === "super");
const unidadesQuePosso = () => Object.entries(NOMES_UNIDADE).filter(([k]) => S.perfil === "super" || S.unidades.some((u) => u.id === k));
let listaUsuarios = null;
VIEWS.usuarios = {
  html() {
    if (!listaUsuarios) { setTimeout(() => carregarUsuarios(), 0); return `<div class="vazio">Carregando usuários…</div>`; }
    return `
    <div class="entre mb"><p class="muted" style="margin:0;max-width:720px">Cada pessoa entra com o <b>CPF</b> e a senha, e escolhe a unidade no login. A senha provisória que você define aqui é trocada pela própria pessoa no primeiro acesso. ${S.perfil === "super" ? "Como <b>super usuário</b>, você vê e cuida dos usuários de todas as unidades." : "Você vê e cuida só dos usuários da(s) sua(s) unidade(s)."} Só o super usuário acessa todas as unidades; os demais ficam presos às unidades marcadas.</p>
      <button class="btn pri" data-acao="novo">+ Novo usuário</button></div>
    ${listaUsuarios.length ? `<div class="card" style="padding:0"><div class="rolagem"><table class="lista">
      <tr><th>Nome</th><th>CPF</th><th>Perfil</th><th>Unidades</th><th>Situação</th><th>Último acesso</th><th></th></tr>
      ${listaUsuarios.map((u) => `<tr class="${u.ativo ? "" : "inativo"}"><td><b>${esc(u.nome)}</b></td><td class="mono">${fmtCPF(u.cpf)}</td><td>${esc(PERFIL_TXT[u.perfil] || u.perfil)}</td>
        <td>${u.unidades.map((x) => selo(NOMES_UNIDADE[x] || x, x === "JURUNAS" ? "#2F56B0" : "#1E8E4E")).join(" ")}</td>
        <td>${!u.ativo ? selo("bloqueado", "#C62828") : u.trocarSenha ? selo("aguardando 1º acesso", "#E08A00") : selo("ativo", "#1E8E4E")}</td>
        <td class="muted">${u.ultimoAcesso ? D.br(u.ultimoAcesso.slice(0, 10)) : "—"}</td>
        <td><button class="btn peq" data-acao="editar" data-id="${u.id}">Editar</button></td></tr>`).join("")}
    </table></div></div>` : `<div class="vazio">Nenhum usuário com CPF ainda. Comece cadastrando o seu.</div>`}`;
  },
  ligar() {
    acoes({ novo: () => modalUsuario({ perfil: "gestor", unidades: S.unidade ? [S.unidade] : [], ativo: true }), editar: (b) => modalUsuario(listaUsuarios.find((u) => u.id === b.dataset.id)) }, $("#conteudo"));
  },
};
async function carregarUsuarios() {
  const ok = await tentar(async () => { listaUsuarios = await Armazem.api("/api/cde/usuarios"); });
  if (!ok) listaUsuarios = [];
  if (S.tela === "usuarios") render();
}
function modalUsuario(u0) {
  const u = { ...u0 };
  const m = abrirModal(`
    <div class="entre"><h3>${u.id ? esc(u.nome) : "Novo usuário"}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <div class="linha-form" style="grid-template-columns:1fr 1fr">
      ${campo("Nome", `<input id="us-nome" value="${esc(u.nome || "")}">`, "grid-column:1/-1")}
      ${campo("CPF", `<input id="us-cpf" inputmode="numeric" value="${fmtCPF(u.cpf || "")}" placeholder="000.000.000-00">`)}
      ${campo(u.id ? "Nova senha provisória (deixe vazio para manter)" : "Senha provisória", `<input id="us-senha" type="text" autocomplete="off" placeholder="mínimo 6 caracteres">`)}
      ${campo("Perfil", `<select id="us-perfil">${opcoes(perfisQuePosso(), u.perfil)}</select>`, "grid-column:1/-1")}
      <div id="us-unidades" style="grid-column:1/-1"><label class="campo">Unidades que pode acessar</label>
        <div class="flex">${unidadesQuePosso().map(([k, n]) => `<label class="flex" style="gap:6px;border:1px solid var(--linha);border-radius:8px;padding:8px 12px"><input type="checkbox" value="${k}" ${u.unidades.includes(k) ? "checked" : ""}> ${n}</label>`).join("")}</div></div>
      ${u.id ? `<label style="grid-column:1/-1;display:flex;gap:8px;align-items:center"><input type="checkbox" id="us-ativo" ${u.ativo ? "checked" : ""}> Acesso liberado</label>` : ""}
    </div>
    <div class="entre mt"><div>${u.id ? `<button class="btn perigo" data-acao="excluir">Excluir</button>` : ""}</div>
      <div class="flex"><button class="btn" data-acao="fechar">Cancelar</button><button class="btn pri" data-acao="salvar">Salvar</button></div></div>`);
  mascaraCPF($("#us-cpf", m));
  const per = $("#us-perfil", m), un = $("#us-unidades", m);
  const mostra = () => { un.style.display = per.value === "super" ? "none" : ""; };
  per.onchange = mostra; mostra();
  acoes({
    fechar: fecharModal,
    salvar: async () => {
      const body = { nome: val("#us-nome", m), cpf: val("#us-cpf", m), perfil: per.value, unidades: $$("#us-unidades input:checked", m).map((x) => x.value), senha: val("#us-senha", m), ativo: u.id ? val("#us-ativo", m) : true };
      if (!body.nome) return toast("Informe o nome.", true);
      if (!cpfOk(body.cpf)) return toast("CPF inválido.", true);
      if (body.perfil !== "super" && !body.unidades.length) return toast("Marque ao menos uma unidade.", true);
      if ((!u.id || body.senha) && body.senha.length < 6) return toast("A senha provisória precisa ter pelo menos 6 caracteres.", true);
      const ok = await tentar(async () => { await Armazem.api(u.id ? `/api/cde/usuarios/${u.id}` : "/api/cde/usuarios", { method: u.id ? "PUT" : "POST", body: JSON.stringify(body) }); },
        u.id ? "Usuário atualizado." : `Usuário criado. Passe o CPF e a senha provisória para ${body.nome.split(" ")[0]}.`);
      if (ok) { fecharModal(); listaUsuarios = null; render(); }
    },
    excluir: async () => {
      if (!(await confirmar(`Excluir o usuário ${esc(u.nome)}? Ele não vai mais conseguir entrar.`, "Excluir"))) return;
      if (await tentar(() => Armazem.api(`/api/cde/usuarios/${u.id}`, { method: "DELETE" }), "Usuário excluído.")) { listaUsuarios = null; render(); }
    },
  }, m);
}
function modalSenha(obrigatorio) {
  const m = abrirModal(`
    <div class="entre"><h3>${obrigatorio ? "Crie a sua senha" : "Alterar senha"}</h3>${obrigatorio ? "" : `<button class="btn peq" data-acao="fechar">✕</button>`}</div>
    ${obrigatorio ? `<p class="muted" style="margin-top:0">Este é o seu primeiro acesso. Troque a senha provisória por uma senha só sua.</p>` : ""}
    <form id="form-senha"><div class="linha-form" style="grid-template-columns:1fr">
      ${campo("Senha atual" + (obrigatorio ? " (a provisória)" : ""), `<input type="password" id="se-atual" autocomplete="current-password">`)}
      ${campo("Nova senha (mínimo 6 caracteres)", `<input type="password" id="se-nova" autocomplete="new-password">`)}
      ${campo("Repita a nova senha", `<input type="password" id="se-nova2" autocomplete="new-password">`)}
    </div>
    <div class="flex mt" style="justify-content:flex-end">${obrigatorio ? `<button class="btn" type="button" data-acao="sair">Sair</button>` : `<button class="btn" type="button" data-acao="fechar">Cancelar</button>`}<button class="btn pri" type="submit">Salvar senha</button></div></form>`);
  if (obrigatorio) { const bg = $("#modal-bg"); const novo = bg.cloneNode(true); novo.dataset.fixo = "1"; bg.replaceWith(novo); }
  const mm = $("#modal-bg .modal");
  acoes({ fechar: fecharModal, sair: () => { try { sessionStorage.removeItem("cde_token"); } catch (e) { /* ignora */ } location.reload(); } }, mm);
  $("#form-senha", mm).onsubmit = async (e) => {
    e.preventDefault();
    const nova = $("#se-nova", mm).value;
    if (nova.length < 6) return toast("A nova senha precisa ter pelo menos 6 caracteres.", true);
    if (nova !== $("#se-nova2", mm).value) return toast("As duas senhas novas não são iguais.", true);
    if (await tentar(() => Armazem.api("/api/cde/senha", { method: "POST", body: JSON.stringify({ atual: $("#se-atual", mm).value, nova }) }), "Senha alterada.")) { fecharModal(); if (obrigatorio && typeof obrigatorio === "function") obrigatorio(); }
  };
  setTimeout(() => { const a = $("#se-atual", mm); if (a) a.focus(); }, 0);
}
