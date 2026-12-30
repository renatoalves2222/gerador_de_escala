// =====================================================================
// Início — login (CPF, senha e unidade) ou modo arquivo local
// =====================================================================
// cópia do HTML antes de qualquer desenho: base do "arquivo com os dados embutidos"
const HTML_BASE = document.documentElement.outerHTML;

function telaLogin(msg, porEmail) {
  const ultima = "JURUNAS"; // Terra Firme voltou para a tela anterior (endereço principal)
  $("#raiz").innerHTML = `
  <div class="login-fundo">
    <form id="form-login" class="login-card">
      <div class="selos" style="justify-content:center"><span class="selo-logo"><img src="${LOGO_BELEM}" alt="Saúde Belém · Prefeitura"></span><span class="selo-logo"><img src="${LOGO_UPA}" alt="UPA 24h"></span><span class="selo-logo"><img src="${LOGO_ASELC}" alt="ASELC"></span></div>
      <div class="kicker" style="text-align:center;margin-top:18px">PREFEITURA DE BELÉM · SECRETARIA DE SAÚDE</div>
      <h1 style="text-align:center;margin:6px 0 2px">Controle de Escala</h1>
      <p class="subt" style="text-align:center;margin:0 0 18px">UPA Jurunas · <a href="/">UPA Terra Firme entra pela tela da Terra Firme</a></p>
      ${msg ? `<p class="msg-erro">${esc(msg)}</p>` : ""}
      <label class="campo">Unidade</label>
      <div class="unidades">${[["JURUNAS", "UPA Jurunas"]].map(([k, n]) => `<label class="op-unidade"><input type="radio" name="unidade" value="${k}" ${k === ultima ? "checked" : ""}><span>${n}</span></label>`).join("")}</div>
      <div style="height:12px"></div>
      ${porEmail ? campo("E-mail (acesso antigo)", `<input id="lg-email" type="email" autocomplete="username" required>`) : campo("CPF", `<input id="lg-cpf" inputmode="numeric" autocomplete="username" placeholder="000.000.000-00" required>`)}
      <div style="height:10px"></div>
      ${campo("Senha", `<input id="lg-senha" type="password" autocomplete="current-password" required>`)}
      <button class="btn pri" style="width:100%;margin-top:18px;padding:11px;justify-content:center" type="submit">Entrar</button>
      <p style="text-align:center;margin:14px 0 0;font-size:12px"><button class="link" type="button" id="lg-troca">${porEmail ? "Entrar com CPF" : "Ainda não tem CPF cadastrado? Entrar com e-mail (acesso antigo)"}</button></p>
    </form>
  </div>`;
  if (!porEmail) mascaraCPF($("#lg-cpf"));
  $("#lg-troca").onclick = () => telaLogin("", !porEmail);
  $("#form-login").onsubmit = async (e) => {
    e.preventDefault();
    const unidade = ($("input[name=unidade]:checked") || {}).value;
    if (!porEmail && !cpfOk(val("#lg-cpf"))) return telaLogin("CPF inválido. Confira os números.", false);
    const b = $("#form-login button[type=submit]"); b.disabled = true; b.textContent = "Entrando…";
    try {
      const corpo = { unidade, senha: $("#lg-senha").value, ...(porEmail ? { email: val("#lg-email") } : { cpf: val("#lg-cpf") }) };
      const r = await fetch("/api/cde/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || "Não foi possível entrar.");
      S.token = j.token; ls("cde_unidade", unidade);
      try { sessionStorage.setItem("cde_token", j.token); } catch (er) { /* sem sessionStorage: segue só nesta aba */ }
      await iniciar();
      if (j.trocarSenha) modalSenha(true);
      else if (j.legado) toast("Você entrou com o acesso antigo. Peça ao administrador (ou cadastre em Usuários) o seu CPF.");
    } catch (er) { telaLogin(er.message, porEmail); }
  };
  const f = $(porEmail ? "#lg-email" : "#lg-cpf"); if (f) f.focus();
}

async function iniciar() {
  S.modo = location.protocol === "file:" ? "local" : "online";
  if (!TELAS.some(([k]) => k === S.tela)) S.tela = "painel";
  if (S.modo === "local") {
    S.podeGravar = true; S.usuario = ""; S.admin = false;
    await Armazem.carregar();
    render();
    return;
  }
  if (!S.token) { try { S.token = sessionStorage.getItem("cde_token"); } catch (e) { S.token = null; } }
  if (!S.token) return telaLogin();
  try {
    $("#raiz").innerHTML = `<div class="vazio" style="margin:40px">Carregando…</div>`;
    await Armazem.carregar();
    document.title = `Controle de Escala · ${nomeUnidade()}`;
    render();
  } catch (e) {
    console.error(e);
    try { sessionStorage.removeItem("cde_token"); } catch (er) { /* ignora */ }
    S.token = null;
    telaLogin(e.message);
  }
}
iniciar();
