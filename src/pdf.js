const PDFDocument = require("pdfkit");
const path = require("path");
const { REGIMES, LEGENDA } = require("./regimes");

const ASSETS = path.join(__dirname, "..", "assets");
const LOGO_BELEM = path.join(ASSETS, "image3.png");
const LOGO_ASELC = path.join(ASSETS, "image1.jpeg");
const LOGO_UPA = path.join(ASSETS, "image2.png");

const WEEKDAYS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const MESES = ["JANEIRO","FEVEREIRO","MARÇO","ABRIL","MAIO","JUNHO","JULHO","AGOSTO","SETEMBRO","OUTUBRO","NOVEMBRO","DEZEMBRO"];

const TITULO_PADRAO = "ESCALA DE TRABALHO DA EQUIPE APOIO";
const COR_DOMINGO = "#FF3B30";
const COR_SABADO = "#FF9F1C";
const COR_CINZA_GRUPO = "#D9D9D9";
const COR_CINZA_CLARO = "#F2F2F2";
const COR_BORDA = "#000000";

function fmtBR(iso) { const [y,m,d] = iso.split("-"); return `${d}/${m}/${y}`; }

// Horários impressos na linha: o do cadastro, mais o do outro turno quando algum dia foi mudado
// à mão. Se todos os plantões saíram no outro turno, só o horário dele.
const HORARIO_TURNO = { PD: REGIMES.doze36Diurno.horario, PN: REGIMES.doze36Noturno.horario };
// No administrativo o horário é o de cada pessoa, definido no cadastro ou em "Editar escala".
function horariosDaLinha(doRegime, daPessoa, codigos) {
  const doCadastro = doRegime || daPessoa;
  const turnos = ["PD", "PN"].filter((t) => codigos.includes(t));
  if (doCadastro) return turnos.length ? turnos.map((t) => (t === "PD" && daPessoa) || HORARIO_TURNO[t]) : [doCadastro];
  // administrativo sem horário definido: só identifica o da noite
  if (!turnos.includes("PN")) return [""];
  return [turnos.length > 1 ? `PN ${HORARIO_TURNO.PN}` : HORARIO_TURNO.PN];
}

function gerarPdfEscala({ escala, dias, linhas, blocos }, res) {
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

  // blocos já na ordem de exibição da escala (src/ordem.js), a mesma da tela
  const multiSetor = new Set(linhas.map((l) => l.colaborador.setor || "")).size > 1;
  const totalLinhasComGrupo = blocos.reduce((n, b) => n + 1 + b.linhas.length, 0); // 1 = faixa de título do bloco

  const alturaTopo = 96;
  const alturaFaixa = 16;
  // o nome sai na faixa quando a escala tem um próprio; com vários setores e sem nome, vale o do responsável. A faixa cresce para caber todos os setores
  const variosSetores = multiSetor || (escala.setores && escala.setores.length > 1);
  const textoSetor = `${variosSetores ? "SETORES" : "SETOR"}: ${escala.setor}`;
  // Nome igual ao título da faixa não se repete logo abaixo dela.
  const titulo = escala.titulo || TITULO_PADRAO;
  const nomeEscala = escala.nome || (variosSetores ? escala.responsavel : "");
  const textoNome = nomeEscala === titulo ? "" : nomeEscala;
  const comNome = variosSetores || !!textoNome;
  const medida = new PDFDocument({ autoFirstPage: false });
  const alturaNome = textoNome ? Math.ceil(medida.font("Helvetica-Bold").fontSize(8).heightOfString(textoNome, { width: colIdent - 8 })) : 0;
  const alturaTextoSetores = comNome ? medida.font("Helvetica-Bold").fontSize(6.5).heightOfString(textoSetor, { width: colIdent - 8 }) : 0;
  const alturaSetorMes = Math.max(24, Math.ceil(alturaTextoSetores) + alturaNome + 6);
  const alturaCabecalhoDias = 26;
  const alturaLinha = 14;
  const alturaCorpo = totalLinhasComGrupo * alturaLinha;
  const alturaLegendaAssinaturas = 190; // legenda + espaço livre para carimbo/assinatura + rodapé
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
  doc.font("Helvetica-Bold").fontSize(11).text("FORMULÁRIO - DEPARTAMENTO PESSOAL - DP", xTitulo, y + 6, { width: largTitulo, align: "center" });
  doc.moveTo(xTitulo, y + 22).lineTo(xTitulo + largTitulo, y + 22).stroke(COR_BORDA);
  doc.font("Helvetica-Bold").fontSize(10).text("Escala de Trabalho", xTitulo, y + 27, { width: largTitulo, align: "center" });
  doc.moveTo(xTitulo, y + 44).lineTo(xTitulo + largTitulo, y + 44).stroke(COR_BORDA);
  const terco = largTitulo / 3;
  doc.moveTo(xTitulo + terco, y + 44).lineTo(xTitulo + terco, y + alturaTopo).stroke(COR_BORDA);
  doc.moveTo(xTitulo + 2 * terco, y + 44).lineTo(xTitulo + 2 * terco, y + alturaTopo).stroke(COR_BORDA);
  doc.font("Helvetica").fontSize(8);
  doc.text("Código: FO.UPATF.DP.001", xTitulo, y + 52, { width: terco, align: "center" });
  doc.text("Versão: 001", xTitulo + terco, y + 52, { width: terco, align: "center" });
  doc.text("Página 1 de 1", xTitulo + 2 * terco, y + 52, { width: terco, align: "center" });
  y += alturaTopo;

  // ---------- faixa do título ----------
  doc.rect(x0, y, larguraTabela, alturaFaixa).fillAndStroke(COR_CINZA_CLARO, COR_BORDA);
  doc.fillColor("black").font("Helvetica-Bold").fontSize(9).text(titulo, x0, y + 4, { width: larguraTabela, align: "center" });
  y += alturaFaixa;

  // ---------- SETOR / MÊS ----------
  const largSetor = colIdent;
  doc.rect(x0, y, larguraTabela, alturaSetorMes).stroke(COR_BORDA);
  doc.moveTo(x0 + largSetor, y).lineTo(x0 + largSetor, y + alturaSetorMes).stroke(COR_BORDA);
  doc.moveTo(x0 + largSetor + colHorario, y).lineTo(x0 + largSetor + colHorario, y + alturaSetorMes).stroke(COR_BORDA);
  doc.moveTo(x0 + colIdent + colHorario + larguraGrade, y).lineTo(x0 + colIdent + colHorario + larguraGrade, y + alturaSetorMes + alturaCabecalhoDias).stroke(COR_BORDA);
  if (comNome) {
    doc.font("Helvetica-Bold").fontSize(8);
    if (textoNome) doc.text(textoNome, x0 + 4, y + 3, { width: largSetor - 8 });
    doc.fontSize(6.5).text(textoSetor, x0 + 4, y + 4 + alturaNome, { width: largSetor - 8 });
  } else doc.font("Helvetica-Bold").fontSize(textoSetor.length > 45 ? 6.5 : 8).text(textoSetor, x0 + 4, y + (textoSetor.length > 45 ? 3 : 5), { width: largSetor - 8, height: alturaSetorMes - 4, ellipsis: true });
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
    const bg = wd === 0 ? COR_DOMINGO : wd === 6 ? COR_SABADO : "#FFFFFF";
    const fg = wd === 0 || wd === 6 ? "#FFFFFF" : "#000000";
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
  blocos.forEach((grupo) => {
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
      const horarios = horariosDaLinha(r.horario, linha.colaborador.horario, linha.dias);
      if (horarios.length > 1) doc.fontSize(5.5);
      horarios.forEach((t, i) => {
        doc.text(t, x0 + colIdent + 2, y + (horarios.length > 1 ? 1.8 + i * 5.8 : 3.5), { width: colHorario - 4, align: "center", lineBreak: false });
      });

      dias.forEach((dia, i) => {
        const wd = new Date(dia + "T00:00:00").getDay();
        const xd = x0 + colIdent + colHorario + i * colDia;
        const codigo = linha.dias[i];
        const weekend = wd === 0 || wd === 6;
        const bg = weekend ? (wd === 0 ? COR_DOMINGO : COR_SABADO) : "#FFFFFF";
        doc.rect(xd, y, colDia, alturaLinha).fillAndStroke(bg, COR_BORDA);
        doc.fillColor(weekend ? "#FFFFFF" : "#000000").font("Helvetica-Bold").fontSize(6).text(codigo, xd, y + 3.5, { width: colDia, align: "center" });
      });
      doc.fillColor("black");
      doc.rect(xAssinatura, y, colAssinatura, alturaLinha).stroke(COR_BORDA);
      y += alturaLinha;
    });
  });

  // ---------- legenda ----------
  y += 10;
  doc.font("Helvetica-Bold").fontSize(7).text("Legenda:", x0, y);
  y += 10;
  const legendaTexto = LEGENDA.map(([codigo, nome]) => `${codigo} = ${nome}`);
  doc.font("Helvetica").fontSize(6.5);
  legendaTexto.forEach((linha) => { doc.text(linha, x0, y); y += 8; });

  const swatches = [
    { cor: COR_DOMINGO, texto: "Domingo" },
    { cor: COR_SABADO, texto: "Sábado" },
  ];
  let xs = x0;
  swatches.forEach((s) => {
    doc.rect(xs, y, 8, 8).fillAndStroke(s.cor, COR_BORDA);
    doc.fillColor("black").font("Helvetica").fontSize(6.5).text(s.texto, xs + 11, y + 1);
    xs += 60;
  });
  doc.fillColor("black");

  // ---------- assinaturas ----------
  // espaço livre acima da linha para caber carimbo + assinatura sem sobrepor a legenda
  const ESPACO_CARIMBO = 85;
  const yAss = y + 8 + ESPACO_CARIMBO;
  const rotulos = ["RESPONSÁVEL PELO SETOR", "COORDENAÇÃO GERAL DE ENFERMAGEM", "COORD. ADM. DE PESSOAL", "DIRETOR IMEDIATO/GERAL"];
  const larguraAss = larguraTabela / rotulos.length;
  rotulos.forEach((rotulo, i) => {
    const xr = x0 + i * larguraAss;
    doc.moveTo(xr + 15, yAss).lineTo(xr + larguraAss - 15, yAss).stroke(COR_BORDA);
    doc.font("Helvetica").fontSize(6.5).text(rotulo, xr, yAss + 3, { width: larguraAss, align: "center" });
  });

  doc.font("Helvetica").fontSize(6).text("Avenida Perimetral, s/n – Terra Firme, Belém - PA", x0, yAss + 24, { width: larguraTabela, align: "center" });
  doc.text("Cep: 66.095-780", x0, yAss + 33, { width: larguraTabela, align: "center" });

  doc.end();
}

module.exports = { gerarPdfEscala };
