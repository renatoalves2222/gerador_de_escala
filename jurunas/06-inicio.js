// =====================================================================
// Início — login (online) ou modo arquivo local
// =====================================================================
// cópia do HTML antes de qualquer desenho: base do "arquivo com os dados embutidos"
const HTML_BASE = document.documentElement.outerHTML;

function telaLogin(msg) {
  $("#raiz").innerHTML = `
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;background:linear-gradient(160deg,var(--navy),var(--indigo))">
    <form id="form-login" class="card" style="width:100%;max-width:380px;padding:28px">
      <div class="entre" style="margin-bottom:18px"><img src="${LOGO_ASELC}" style="height:46px" alt="ASELC"><img src="${LOGO_UPA}" style="height:46px" alt="UPA 24h"></div>
      <h1 class="cond" style="margin:0;color:var(--navy);font-size:22px">CONTROLE DE ESCALA</h1>
      <p class="muted" style="margin:2px 0 18px">UPA 24h Jurunas · ASELC</p>
      ${msg ? `<p class="erro" style="font-size:13px">${esc(msg)}</p>` : ""}
      ${campo("E-mail", `<input id="lg-email" type="email" autocomplete="username" required style="width:100%">`)}
      <div style="height:10px"></div>
      ${campo("Senha", `<input id="lg-senha" type="password" autocomplete="current-password" required style="width:100%">`)}
      <button class="btn pri" style="width:100%;margin-top:18px;padding:10px" type="submit">Entrar</button>
      <p class="fraco" style="font-size:12px;margin:14px 0 0">Use o mesmo login do gerador de escalas.</p>
    </form>
  </div>`;
  $("#form-login").onsubmit = async (e) => {
    e.preventDefault();
    const b = $("#form-login button"); b.disabled = true; b.textContent = "Entrando…";
    try {
      const r = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: val("#lg-email"), senha: $("#lg-senha").value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || "Não foi possível entrar.");
      S.token = j.token;
      try { sessionStorage.setItem("cde_token", j.token); } catch (er) { /* sem sessionStorage: segue só nesta aba */ }
      await iniciar();
    } catch (er) { telaLogin(er.message); }
  };
  const em = $("#lg-email"); if (em) em.focus();
}

async function iniciar() {
  S.modo = location.protocol === "file:" ? "local" : "online";
  if (!TELAS.some(([k]) => k === S.tela)) S.tela = "painel";
  if (S.modo === "local") {
    S.podeGravar = true; S.usuario = "";
    await Armazem.carregar();
    render();
    return;
  }
  if (!S.token) { try { S.token = sessionStorage.getItem("cde_token"); } catch (e) { S.token = null; } }
  if (!S.token) return telaLogin();
  try {
    $("#raiz").innerHTML = `<div class="vazio" style="margin:40px">Carregando…</div>`;
    await Armazem.carregar();
    render();
  } catch (e) {
    console.error(e);
    try { sessionStorage.removeItem("cde_token"); } catch (er) { /* ignora */ }
    S.token = null;
    telaLogin(e.message);
  }
}
iniciar();
