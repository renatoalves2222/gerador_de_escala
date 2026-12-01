const PDFDocument = require("pdfkit");
const path = require("path");
const { REGIMES } = require("./regimes");

const ASSETS = path.join(__dirname, "..", "assets");
const LOGO_BELEM = path.join(ASSETS, "image3.png");
const LOGO_ASELC = path.join(ASSETS, "image1.jpeg");
const LOGO_UPA = path.join(ASSETS, "image2.png");

const WEEKDAYS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const MESES = ["JANEIRO","FEVEREIRO","MARÇO","ABRIL","MAIO","JUNHO","JULHO","AGOSTO","SETEMBRO","OUTUBRO","NOVEMBRO","DEZEMBRO"];

const COR_DOMINGO = "#FF3B30";
const COR_SABADO = "#FF9F1C";
const COR_CINZA_GRUPO = "#D9D9D9";
const COR_CINZA_CLARO = "#F2F2F2";
const COR_BORDA = "#000000";

const REGIME_TITULO = {
  administrativo: "ADMINISTRATIVO",
  parcial4h: "PARCIAL",
};
function tituloGrupo(regime, grupo) {
  if (regime === "doze36Diurno") return grupo === "par" ? "DIURNO PAR" : "DIURNO ÍMPAR";
  if (regime === "doze36Noturno") return grupo === "par" ? "NOTURNO PAR" : "NOTURNO ÍMPAR";
  if (regime === "doze48Diurno") return "DIURNO 12x48" + (grupo ? " " + grupo : "");
  if (regime === "doze48Noturno") return "NOTURNO 12x48" + (grupo ? " " + grupo : "");
  return REGIME_TITULO[regime] || regime;
}
const REGIME_ORDEM = ["doze36Diurno","doze36Noturno","doze48Diurno","doze48Noturno","administrativo","parcial4h"];
const GRUPO_ORDEM = ["par", "impar"];

function fmtBR(iso) { const [y,m,d] = iso.split("-"); return `${d}/${m}/${y}`; }

const COR_FERIADO = "#0070C0";
const COR_16 = "#1E2A78";
const ASSINATURAS_PADRAO = ["RESPONSÁVEL PELO SETOR", "COORDENAÇÃO GERAL DE ENFERMAGEM", "COORD. ADM. DE PESSOAL", "DIRETOR IMEDIATO/GERAL"];

function gerarPdfEscala({ escala, dias, linhas, unidade, legenda, feriados }, res) {
  const cfg = (unidade && unidade.config) || {};
  const ehTerraFirme = !unidade || unidade.id === "TERRA_FIRME";
  const destacar16 = cfg.destacar16 !== undefined ? !!cfg.destacar16 : !ehTerraFirme;
  const legendaMap = Object.fromEntries((legenda || []).map((l) => [l.codigo, l]));
  const feriadoSet = new Set((feriados || []).map((f) => f.dia));
  // cor de célula vinda da legenda (só códigos com fundo diferente de branco)
  const corDoCodigo = (codigo) => {
    const l = legendaMap[codigo];
    if (!l || !l.cor_fundo || l.cor_fundo.toUpperCase() === "#FFFFFF") return null;
    return { bg: l.cor_fundo, fg: l.cor_texto || "#000000" };
  };
  const colNome = 140, colCargo = 100, colHorario = 62, colDia = 20, colAssinatura = 190;
  // COREN: coluna extra só quando algum colaborador da escala tem COREN
  // (escalas assistenciais). Escalas de apoio continuam com o layout original.
  const temCoren = linhas.some((l) => l.colaborador.coren);
  const colCoren = temCoren ? 70 : 0;
  const colIdent = colNome + colCargo + colCoren; // tudo antes de HORÁRIO
  const nDias = dias.length;
  const larguraGrade = nDias * colDia;
  const larguraTabela = colIdent + colHorario + larguraGrade + colAssinatura;
  const margin = 24;
  const pageWidth = larguraTabela + margin * 2;

  // agrupa por setor (quando a escala junta vários), cargo, depois regime+grupo (par/ímpar)
  const setoresLinhas = [...new Set(linhas.map((l) => l.colaborador.setor || ""))];
  const multiSetor = setoresLinhas.length > 1;
  let totalLinhasComGrupo = 0;
  const grupos = [];
  setoresLinhas.forEach((setorL) => {
  const linhasSetor = linhas.filter((l) => (l.colaborador.setor || "") === setorL);
  const cargos = [...new Set(linhasSetor.map((l) => l.colaborador.cargo))];
  cargos.forEach((cargo) => {
    REGIME_ORDEM.forEach((regime) => {
      const precisaSplitParImpar = regime === "doze36Diurno" || regime === "doze36Noturno";
      const eh48 = regime === "doze48Diurno" || regime === "doze48Noturno";
      const temGrupo48 = eh48 && linhasSetor.some((l) => l.colaborador.regime === regime && ["A", "B", "C"].includes(l.colaborador.grupo));
      const subgrupos = precisaSplitParImpar ? GRUPO_ORDEM : temGrupo48 ? ["A", "B", "C", "__sem"] : [null];
      subgrupos.forEach((grupo) => {
        const doGrupo = linhasSetor.filter((l) => l.colaborador.cargo === cargo && l.colaborador.regime === regime &&
          (grupo === null || l.colaborador.grupo === grupo || (grupo === "__sem" && !["A", "B", "C"].includes(l.colaborador.grupo))));
        if (grupo === "__sem") grupo = null;
        if (doGrupo.length === 0) return;
        const titulo = (multiSetor ? `${setorL} — ` : "") + tituloGrupo(regime, grupo);
        grupos.push({ cargo, regime, grupo, titulo, linhas: doGrupo });
        totalLinhasComGrupo += 1 + doGrupo.length; // 1 = linha do cabeçalho do grupo
      });
    });
  });
  });

  const alturaTopo = 96;
  const alturaFaixa = 16;
  const alturaSetorMes = 24;
  const alturaCabecalhoDias = 26;
  const alturaLinha = 14;
  const alturaCorpo = totalLinhasComGrupo * alturaLinha;
  const alturaLegendaAssinaturas = 190 + (cfg.obs ? 12 : 0) + (ehTerraFirme ? 0 : 20); // legenda + espaço livre para carimbo/assinatura + rodapé
  const pageHeight = margin * 2 + alturaTopo + alturaFaixa + alturaSetorMes + alturaCabecalhoDias + alturaCorpo + alturaLegendaAssinaturas;

  const doc = new PDFDocument({ size: [pageWidth, pageHeight], margin: 0 });
  doc.pipe(res);

  let y = margin;
  const x0 = margin;

  // ---------- bloco de topo: logos + título ----------
  const largLogoEsq = 150, largLogoDir = 90;
  const largTitulo = larguraTabela - largLogoEsq - largLogoDir;
  doc.rect(x0, y, larguraTabela, alturaTopo).stroke(COR_BORDA);
  doc.rect(x0, y, largLogoEsq, alturaTopo).stroke(COR_BORDA);
  doc.rect(x0 + larguraTabela - largLogoDir, y, largLogoDir, alturaTopo).stroke(COR_BORDA);
  // logos da esquerda empilhados: prefeitura em cima, ASELC em baixo
  const alturaMeioLogoEsq = alturaTopo / 2;
  try {
    const largBelem = 70, altBelem = 32;
    doc.image(LOGO_BELEM, x0 + (largLogoEsq - largBelem) / 2, y + (alturaMeioLogoEsq - altBelem) / 2, { fit: [largBelem, altBelem] });
  } catch (e) { /* segue sem logo se o arquivo não existir */ }
  try {
    const largAselc = 62, altAselc = 32;
    doc.image(LOGO_ASELC, x0 + (largLogoEsq - largAselc) / 2, y + alturaMeioLogoEsq + (alturaMeioLogoEsq - altAselc) / 2, { fit: [largAselc, altAselc] });
  } catch (e) { /* segue sem logo se o arquivo não existir */ }
  try { doc.image(LOGO_UPA, x0 + larguraTabela - largLogoDir + 8, y + 8, { fit: [largLogoDir - 16, alturaTopo - 16] }); } catch (e) {}

  const xTitulo = x0 + largLogoEsq;
  doc.moveTo(xTitulo, y).lineTo(xTitulo, y + alturaTopo).stroke(COR_BORDA);
  doc.font("Helvetica-Bold").fontSize(11).text(cfg.tituloFormulario || "FORMULÁRIO - DEPARTAMENTO PESSOAL - DP", xTitulo, y + 6, { width: largTitulo, align: "center" });
  doc.moveTo(xTitulo, y + 22).lineTo(xTitulo + largTitulo, y + 22).stroke(COR_BORDA);
  doc.font("Helvetica-Bold").fontSize(10).text("Escala de Trabalho", xTitulo, y + 27, { width: largTitulo, align: "center" });
  doc.moveTo(xTitulo, y + 44).lineTo(xTitulo + largTitulo, y + 44).stroke(COR_BORDA);
  const terco = largTitulo / 3;
  doc.moveTo(xTitulo + terco, y + 44).lineTo(xTitulo + terco, y + alturaTopo).stroke(COR_BORDA);
  doc.moveTo(xTitulo + 2 * terco, y + 44).lineTo(xTitulo + 2 * terco, y + alturaTopo).stroke(COR_BORDA);
  doc.font("Helvetica").fontSize(8);
  doc.text(cfg.codigoFormulario === "" ? "" : `Código: ${cfg.codigoFormulario || "FO.UPATF.DP.001"}`, xTitulo, y + 52, { width: terco, align: "center" });
  doc.text("Versão: 001", xTitulo + terco, y + 52, { width: terco, align: "center" });
  doc.text("Página 1 de 1", xTitulo + 2 * terco, y + 52, { width: terco, align: "center" });
  y += alturaTopo;

  // ---------- faixa "ESCALA DE TRABALHO DA EQUIPE APOIO" ----------
  doc.rect(x0, y, larguraTabela, alturaFaixa).fillAndStroke(COR_CINZA_CLARO, COR_BORDA);
  doc.fillColor("black").font("Helvetica-Bold").fontSize(9).text(cfg.tituloEscala || "ESCALA DE TRABALHO DA EQUIPE APOIO", x0, y + 4, { width: larguraTabela, align: "center" });
  y += alturaFaixa;

  // ---------- SETOR / MÊS ----------
  const largSetor = colIdent;
  doc.rect(x0, y, larguraTabela, alturaSetorMes).stroke(COR_BORDA);
  doc.moveTo(x0 + largSetor, y).lineTo(x0 + largSetor, y + alturaSetorMes).stroke(COR_BORDA);
  doc.moveTo(x0 + largSetor + colHorario, y).lineTo(x0 + largSetor + colHorario, y + alturaSetorMes).stroke(COR_BORDA);
  doc.moveTo(x0 + colIdent + colHorario + larguraGrade, y).lineTo(x0 + colIdent + colHorario + larguraGrade, y + alturaSetorMes + alturaCabecalhoDias).stroke(COR_BORDA);
  const textoSetor = `${multiSetor || (escala.setores && escala.setores.length > 1) ? "SETORES" : "SETOR"}: ${escala.setor}`;
  doc.font("Helvetica-Bold").fontSize(textoSetor.length > 45 ? 6.5 : 8).text(textoSetor, x0 + 4, y + (textoSetor.length > 45 ? 3 : 5), { width: largSetor - 8, height: alturaSetorMes - 4, ellipsis: true });
  const periodoTexto = `${fmtBR(dias[0])} A ${fmtBR(dias[dias.length - 1])} - ${MESES[new Date(dias[dias.length - 1] + "T00:00:00").getMonth()]}`;
  doc.font("Helvetica-Bold").fontSize(7).text("MÊS", x0 + largSetor + colHorario, y + 2, { width: larguraGrade, align: "center" });
  doc.font("Helvetica").fontSize(7).text(periodoTexto, x0 + largSetor + colHorario, y + 10, { width: larguraGrade, align: "center" });
  y += alturaSetorMes;

  // ---------- cabeçalho dos dias (dia da semana + número) ----------
  const yCabDias = y;
  doc.rect(x0, yCabDias, colIdent + colHorario, alturaCabecalhoDias).stroke(COR_BORDA);
  doc.font("Helvetica-Bold").fontSize(7);
  doc.text("NOME DO FUNCIONÁRIO", x0 + 2, yCabDias + 4, { width: colNome - 4 });
  doc.text("HORÁRIO", x0 + colIdent, yCabDias + 9, { width: colHorario, align: "center" });
  doc.moveTo(x0 + colNome, yCabDias).lineTo(x0 + colNome, yCabDias + alturaCabecalhoDias).stroke(COR_BORDA);
  if (temCoren) {
    doc.text("COREN", x0 + colNome + colCargo, yCabDias + 9, { width: colCoren, align: "center" });
    doc.moveTo(x0 + colNome + colCargo, yCabDias).lineTo(x0 + colNome + colCargo, yCabDias + alturaCabecalhoDias).stroke(COR_BORDA);
  }
  doc.moveTo(x0 + colIdent, yCabDias).lineTo(x0 + colIdent, yCabDias + alturaCabecalhoDias).stroke(COR_BORDA);

  dias.forEach((dia, i) => {
    const wd = new Date(dia + "T00:00:00").getDay();
    const xd = x0 + colIdent + colHorario + i * colDia;
    const ehFeriado = feriadoSet.has(dia);
    const bg = ehFeriado ? COR_FERIADO : wd === 0 ? COR_DOMINGO : wd === 6 ? COR_SABADO : "#FFFFFF";
    const fg = ehFeriado || wd === 0 || wd === 6 ? "#FFFFFF" : "#000000";
    doc.rect(xd, yCabDias, colDia, alturaCabecalhoDias / 2).fillAndStroke(bg, COR_BORDA);
    doc.fillColor(fg).font("Helvetica-Bold").fontSize(6).text(WEEKDAYS[wd], xd, yCabDias + 3, { width: colDia, align: "center" });
    doc.rect(xd, yCabDias + alturaCabecalhoDias / 2, colDia, alturaCabecalhoDias / 2).fillAndStroke(bg, COR_BORDA);
    doc.fillColor(fg).font("Helvetica-Bold").fontSize(6).text(String(new Date(dia + "T00:00:00").getDate()), xd, yCabDias + alturaCabecalhoDias / 2 + 3, { width: colDia, align: "center" });
  });
  doc.fillColor("black");

  const xAssinatura = x0 + colIdent + colHorario + larguraGrade;
  doc.rect(xAssinatura, yCabDias, colAssinatura, alturaCabecalhoDias).stroke(COR_BORDA);
  doc.font("Helvetica-Bold").fontSize(7).text("ASSINATURA", xAssinatura, yCabDias + 9, { width: colAssinatura, align: "center" });
  y += alturaCabecalhoDias;

  // ---------- corpo: grupos + linhas ----------
  grupos.forEach((grupo) => {
    doc.rect(x0, y, larguraTabela - colAssinatura, alturaLinha).fillAndStroke(COR_CINZA_GRUPO, COR_BORDA);
    doc.rect(xAssinatura, y, colAssinatura, alturaLinha).stroke(COR_BORDA);
    doc.fillColor("black").font("Helvetica-Bold").fontSize(7).text(grupo.titulo, x0, y + 3, { width: larguraTabela - colAssinatura, align: "center" });
    y += alturaLinha;

    grupo.linhas.forEach((linha) => {
      const r = REGIMES[linha.colaborador.regime];
      doc.rect(x0, y, colNome, alturaLinha).stroke(COR_BORDA);
      doc.rect(x0 + colNome, y, colCargo, alturaLinha).stroke(COR_BORDA);
      if (temCoren) doc.rect(x0 + colNome + colCargo, y, colCoren, alturaLinha).stroke(COR_BORDA);
      doc.rect(x0 + colIdent, y, colHorario, alturaLinha).stroke(COR_BORDA);
      doc.font("Helvetica").fontSize(6.5);
      doc.text(linha.colaborador.nome, x0 + 3, y + 3.5, { width: colNome - 6, ellipsis: true });
      doc.text(linha.colaborador.cargo, x0 + colNome + 2, y + 3.5, { width: colCargo - 4, ellipsis: true });
      if (temCoren) doc.text(linha.colaborador.coren || "", x0 + colNome + colCargo + 2, y + 3.5, { width: colCoren - 4, align: "center", ellipsis: true });
      const horarioAdm = linha.colaborador.regime === "administrativo" ? cfg.horarioAdministrativo : null;
      doc.text(linha.colaborador.horario_proprio || r.horario || horarioAdm || "", x0 + colIdent + 2, y + 3.5, { width: colHorario - 4, align: "center" });

      dias.forEach((dia, i) => {
        const wd = new Date(dia + "T00:00:00").getDay();
        const xd = x0 + colIdent + colHorario + i * colDia;
        const codigo = linha.dias[i];
        const weekend = wd === 0 || wd === 6;
        let bg = weekend ? (wd === 0 ? COR_DOMINGO : COR_SABADO) : "#FFFFFF";
        let fg = weekend ? "#FFFFFF" : "#000000";
        if (feriadoSet.has(dia)) { bg = COR_FERIADO; fg = "#FFFFFF"; }
        const corLeg = corDoCodigo(codigo);
        // Terra Firme mantém o visual de antes para FE (só ocorrências novas ganham cor)
        if (corLeg && !(ehTerraFirme && codigo === "FE")) { bg = corLeg.bg; fg = corLeg.fg; }
        if (destacar16 && linha.dia16 === i) { bg = COR_16; fg = "#FFFFFF"; }
        doc.rect(xd, y, colDia, alturaLinha).fillAndStroke(bg, COR_BORDA);
        doc.fillColor(fg).font("Helvetica-Bold").fontSize(6).text(codigo, xd, y + 3.5, { width: colDia, align: "center" });
      });
      doc.fillColor("black");
      doc.rect(xAssinatura, y, colAssinatura, alturaLinha).stroke(COR_BORDA);
      y += alturaLinha;
    });
  });

  // ---------- legenda ----------
  y += 10;
  if (cfg.obs) {
    doc.font("Helvetica-Bold").fontSize(7).text(`OBS: ${cfg.obs}`, x0, y, { width: larguraTabela });
    y += 12;
  }
  doc.font("Helvetica-Bold").fontSize(7).text("Legenda:", x0, y);
  y += 10;
  const usados = new Set(linhas.flatMap((l) => l.dias));
  let legendaTexto;
  if (ehTerraFirme) {
    legendaTexto = [
      "F = FOLGA", "FF = FOLGA FERIADO", "FE = FÉRIAS",
      "PD = Período Diurno   PN = Período Noturno   PD48/PN48 = 12x48   EXP = Administrativo   EXP4 = Parcial",
    ];
  } else {
    const basicos = (legenda || []).filter((l) => l.fixo && (usados.has(l.codigo) || ["F", "FF", "PD", "PN"].includes(l.codigo)));
    legendaTexto = [basicos.map((l) => `${l.codigo} = ${l.descricao}`).join("   ")];
  }
  doc.font("Helvetica").fontSize(6.5);
  legendaTexto.forEach((linha) => { doc.text(linha, x0, y, { width: larguraTabela }); y += 8; });

  const swatches = [
    { cor: COR_DOMINGO, texto: "Domingo" },
    { cor: COR_SABADO, texto: "Sábado" },
  ];
  if (feriadoSet.size) swatches.push({ cor: COR_FERIADO, texto: "Feriado" });
  if (destacar16 && linhas.some((l) => l.dia16 !== null && l.dia16 !== undefined)) swatches.push({ cor: COR_16, texto: "16º plantão" });
  // códigos coloridos (ocorrências): na Terra Firme só os que aparecem nesta escala
  (legenda || []).forEach((l) => {
    if (!corDoCodigo(l.codigo)) return;
    if (ehTerraFirme && (!usados.has(l.codigo) || l.codigo === "FE")) return;
    swatches.push({ cor: l.cor_fundo, texto: `${l.codigo} = ${l.descricao}` });
  });
  let xs = x0;
  swatches.forEach((s) => {
    const larg = Math.max(60, doc.font("Helvetica").fontSize(6.5).widthOfString(s.texto) + 22);
    if (xs + larg > x0 + larguraTabela) { xs = x0; y += 11; }
    doc.rect(xs, y, 8, 8).fillAndStroke(s.cor, COR_BORDA);
    doc.fillColor("black").font("Helvetica").fontSize(6.5).text(s.texto, xs + 11, y + 1);
    xs += larg;
  });
  doc.fillColor("black");

  // ---------- assinaturas ----------
  // espaço livre acima da linha para caber carimbo + assinatura sem sobrepor a legenda
  const ESPACO_CARIMBO = 85;
  const yAss = y + 8 + ESPACO_CARIMBO;
  const rotulos = Array.isArray(cfg.assinaturas) && cfg.assinaturas.length ? cfg.assinaturas : ASSINATURAS_PADRAO;
  const larguraAss = larguraTabela / rotulos.length;
  rotulos.forEach((rotulo, i) => {
    const xr = x0 + i * larguraAss;
    doc.moveTo(xr + 15, yAss).lineTo(xr + larguraAss - 15, yAss).stroke(COR_BORDA);
    doc.font("Helvetica").fontSize(6.5).text(rotulo, xr, yAss + 3, { width: larguraAss, align: "center" });
  });

  doc.font("Helvetica").fontSize(6).text(cfg.endereco || "Avenida Perimetral, s/n – Terra Firme, Belém - PA", x0, yAss + 24, { width: larguraTabela, align: "center" });
  doc.text(cfg.cep === undefined ? "Cep: 66.095-780" : cfg.cep, x0, yAss + 33, { width: larguraTabela, align: "center" });

  doc.end();
}

module.exports = { gerarPdfEscala };
