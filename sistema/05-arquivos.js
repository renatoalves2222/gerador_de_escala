// =====================================================================
// Arquivos — PDF e Excel da escala, termo de troca, planilha de cadastro
// =====================================================================
const rgb = (hex) => { const h = String(hex || "#FFFFFF").replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) || 0); };
const argb = (hex) => "FF" + String(hex || "#FFFFFF").replace("#", "").toUpperCase();
const NAVY = "#1E2A78", INDIGO = "#2E3192";
function exigir(lib, nome) { if (!lib) throw new Error(`A biblioteca de ${nome} não carregou. Confira a internet e recarregue a página.`); return lib; }
const nomeArquivo = (s) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
function agoraBR() { const n = new Date(); return `${String(n.getDate()).padStart(2, "0")}/${String(n.getMonth() + 1).padStart(2, "0")}/${n.getFullYear()} ${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`; }

// cores de cabeçalho/célula iguais às da tela
function corCabDia(d, aselc) {
  if (feriadoDe(d)) return ["#0070C0", "#FFFFFF"];
  if (D.dow(d) === 0) return aselc ? ["#2F56B0", "#FFFFFF"] : ["#FF0000", "#FFFFFF"];
  if (D.dow(d) === 6) return aselc ? ["#6F8FD6", "#FFFFFF"] : ["#ED7D31", "#FFFFFF"];
  return aselc ? [NAVY, "#FFFFFF"] : ["#FFFFFF", "#000000"];
}
function corCelula(cel, aselc) {
  let c = ["#FFFFFF", "#000000"];
  const w = D.dow(cel.iso);
  if (cel.feriado) c = ["#0070C0", "#FFFFFF"];
  else if (w === 0) c = aselc ? ["#DCE5F7", "#000000"] : ["#FF0000", "#FFFFFF"];
  else if (w === 6) c = aselc ? ["#EEF2FB", "#000000"] : ["#ED7D31", "#FFFFFF"];
  const l = legendaDe(cel.codigo);
  if (l && l.fundo && l.fundo.toUpperCase() !== "#FFFFFF") c = [l.fundo, l.texto];
  if (cel.p16) c = [NAVY, "#FFFFFF"];
  return c;
}
function gruposEscala(per) {
  const linhas = colaboradoresFiltrados(per).map((c) => ({ c, p: plantaoEm(c, per.ini), dias: linhaEscala(c, per.dias) }));
  return PERIODOS.map((g) => ({ g, ls: linhas.filter((l) => (l.p.periodo || "DIURNO") === g) })).filter((x) => x.g !== "ADMINISTRATIVO" || x.ls.length);
}
const textoSetor = () => (S.setor || "TODOS OS SETORES") + (S.filtros.supervisor && S.filtros.supervisor !== "__sem" ? ` · SUPERVISOR: ${S.filtros.supervisor}` : "");
function tamanhoImg(doc, data, altura) { const p = doc.getImageProperties(data); return [altura * (p.width / p.height), altura]; }
// o jsPDF desenha mal PNG com transparência: converte os logos para JPEG (fundo branco) uma vez
const LOGOS_PDF = {};
async function logosPdf() {
  if (LOGOS_PDF.upa) return LOGOS_PDF;
  const jpeg = (src) => new Promise((ok, falha) => {
    const im = new Image();
    im.onload = () => { const cv = document.createElement("canvas"); cv.width = im.naturalWidth; cv.height = im.naturalHeight; const cx = cv.getContext("2d"); cx.fillStyle = "#FFFFFF"; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0); ok(cv.toDataURL("image/jpeg", 0.92)); };
    im.onerror = () => falha(new Error("Não foi possível preparar os logos."));
    im.src = src;
  });
  LOGOS_PDF.aselc = await jpeg(LOGO_ASELC); LOGOS_PDF.upa = await jpeg(LOGO_UPA);
  return LOGOS_PDF;
}

// ---------------------------------------------------------------- PDF da escala
async function pdfEscala(per) {
  const { jsPDF } = exigir(window.jspdf, "PDF");
  const aselc = (cfg().modeloArquivo || "original") === "aselc";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const LG = await logosPdf();
  const W = 297, M = 6, n = per.dias.length;
  const grupos = gruposEscala(per);
  const ncol = 4 + n + 1;
  const linhaBorda = aselc ? rgb("#9DB0E0") : [0, 0, 0];

  const cabecalho = () => {
    const [wa, ha] = tamanhoImg(doc, LG.aselc, 13), [wu, hu] = tamanhoImg(doc, LG.upa, 13);
    if (aselc) { doc.setFillColor(...rgb(NAVY)); doc.rect(0, 0, W, 3, "F"); }
    doc.addImage(LG.aselc, "JPEG", M, 5, wa, ha, "aselc");
    doc.addImage(LG.upa, "JPEG", W - M - wu, 5, wu, hu, "upa");
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(...(aselc ? rgb(NAVY) : [0, 0, 0]));
    doc.text(cfg().unidade, W / 2, 10, { align: "center" });
    doc.setFontSize(10); doc.text(cfg().tituloEscala, W / 2, 15.5, { align: "center" });
    doc.setTextColor(0, 0, 0);
  };
  const st = (fundo, texto, extra = {}) => ({ fillColor: rgb(fundo), textColor: rgb(texto), ...extra });
  const head = [
    [{ content: `SETOR: ${textoSetor()}`, colSpan: 4, styles: st(aselc ? "#E8EDFA" : "#FFFFFF", aselc ? NAVY : "#000000", { halign: "left", fontStyle: "bold" }) },
      { content: `MÊS ${D.br(per.ini)} A ${D.br(per.fim)} - ${per.rotulo}`, colSpan: n, styles: st(aselc ? "#E8EDFA" : "#FFFFFF", aselc ? NAVY : "#000000", { fontStyle: "bold" }) },
      { content: per.ano, styles: st(aselc ? "#E8EDFA" : "#FFFFFF", aselc ? NAVY : "#000000", { fontStyle: "bold" }) }],
    [...["NOME DO FUNCIONÁRIO", "MATRÍCULA", "FUNÇÃO", "HORÁRIO"].map((t) => ({ content: t, rowSpan: 2, styles: st(aselc ? NAVY : "#FFFFFF", aselc ? "#FFFFFF" : "#000000", { valign: "middle" }) })),
      ...per.dias.map((d) => { const [f, t] = corCabDia(d, aselc); return { content: SEMANA[D.dow(d)], styles: st(f, t, { fontSize: 4.2 }) }; }),
      { content: "ASSINATURA", rowSpan: 2, styles: st(aselc ? NAVY : "#FFFFFF", aselc ? "#FFFFFF" : "#000000", { valign: "middle" }) }],
    per.dias.map((d) => { const [f, t] = corCabDia(d, aselc); return { content: String(D.dia(d)), styles: st(f, t) }; }),
  ];
  const body = [];
  grupos.forEach(({ g, ls: gl }) => {
    body.push([{ content: g, colSpan: ncol, styles: st(aselc ? INDIGO : "#D9D9D9", aselc ? "#FFFFFF" : "#000000", { fontStyle: "bold", halign: "left" }) }]);
    if (!gl.length) body.push([{ content: "Nenhum colaborador", colSpan: ncol, styles: { textColor: [140, 140, 140] } }]);
    gl.forEach((l, i) => {
      const zebra = aselc && i % 2 ? "#F3F6FD" : "#FFFFFF";
      body.push([
        { content: l.c.nome + (l.c.registro ? `\n${l.c.registro}` : ""), styles: st(zebra, "#000000", { halign: "left", fontStyle: "bold" }) },
        { content: l.c.matricula || "", styles: st(zebra, "#000000") },
        { content: l.c.funcao || "", styles: st(zebra, "#000000", { halign: "left" }) },
        { content: horarioDe(l.p), styles: st(zebra, "#000000") },
        ...l.dias.map((cel) => { const [f, t] = corCelula(cel, aselc); return { content: cel.codigo, styles: st(f, t, { fontStyle: cel.p16 ? "bold" : "normal" }) }; }),
        { content: "", styles: st(zebra, "#000000") },
      ]);
    });
  });
  const larguraDia = (W - 2 * M - 40 - 14 - 22 - 17 - 24) / n;
  const colStyles = { 0: { cellWidth: 40 }, 1: { cellWidth: 14 }, 2: { cellWidth: 22 }, 3: { cellWidth: 17 }, [ncol - 1]: { cellWidth: 24 } };
  per.dias.forEach((_, i) => (colStyles[4 + i] = { cellWidth: larguraDia }));
  doc.autoTable({
    head, body, startY: 20, margin: { left: M, right: M, top: 20, bottom: 12 }, theme: "grid", showHead: "everyPage",
    styles: { font: "helvetica", fontSize: 5.4, cellPadding: 0.6, halign: "center", valign: "middle", lineColor: linhaBorda, lineWidth: 0.12, overflow: "linebreak" },
    headStyles: { fontStyle: "bold", lineColor: linhaBorda, lineWidth: 0.12 },
    columnStyles: colStyles,
    didDrawPage: cabecalho,
  });
  // rodapé: OBS, legenda e assinaturas
  let y = doc.lastAutoTable.finalY + 4;
  if (y > 210 - 40) { doc.addPage(); cabecalho(); y = 22; }
  doc.setFontSize(7); doc.setFont("helvetica", "bold"); doc.text("OBS:", M, y); doc.setFont("helvetica", "normal");
  doc.text(doc.splitTextToSize(cfg().obs, W - 2 * M - 10), M + 8, y);
  y += 5;
  doc.setFont("helvetica", "bold"); doc.text("LEGENDA:", M, y); doc.setFont("helvetica", "normal");
  let x = M + 15;
  const itens = [...cfg().legenda.map((l) => [l.codigo, l.descricao, l.fundo, l.texto]), ["16º", "16º PLANTÃO", NAVY, "#FFFFFF"]];
  itens.forEach(([c, d, f, t]) => {
    const w = doc.getTextWidth(d) + 12;
    if (x + w > W - M) { x = M + 15; y += 4.5; }
    doc.setFillColor(...rgb(f)); doc.setDrawColor(120, 120, 120); doc.rect(x, y - 2.8, 7, 3.6, "FD");
    doc.setTextColor(...rgb(t)); doc.setFont("helvetica", "bold"); doc.text(c, x + 3.5, y, { align: "center" });
    doc.setTextColor(0, 0, 0); doc.setFont("helvetica", "normal"); doc.text(d, x + 8, y);
    x += w + 2;
  });
  y += 16;
  const ass = cfg().assinaturas, larg = (W - 2 * M) / ass.length;
  ass.forEach((a, i) => { const cx = M + larg * i + larg / 2; doc.setDrawColor(0, 0, 0); doc.line(cx - larg / 2 + 10, y, cx + larg / 2 - 10, y); doc.text(a, cx, y + 3.5, { align: "center" }); });
  const total = doc.internal.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p); doc.setFontSize(6.5); doc.setTextColor(...(aselc ? rgb(NAVY) : [90, 90, 90]));
    doc.text(`Emitido em ${agoraBR()} · Controle de Escala — ${cfg().unidade}`, M, 205);
    doc.text(`Página ${p} de ${total}`, W - M, 205, { align: "right" });
    if (aselc) { doc.setFillColor(...rgb(NAVY)); doc.rect(0, 207, W, 3, "F"); }
  }
  doc.save(nomeArquivo(`ESCALA ${S.setor || "GERAL"} ${per.rotulo}.pdf`));
}

// ---------------------------------------------------------------- Excel da escala (+ resumo)
async function excelEscala(per) {
  const ExcelJS = exigir(window.ExcelJS, "Excel");
  const aselc = (cfg().modeloArquivo || "original") === "aselc";
  const wb = new ExcelJS.Workbook(); wb.creator = "Controle de Escala";
  const ws = wb.addWorksheet("ESCALA", { pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.2, right: 0.2, top: 0.3, bottom: 0.3, header: 0.1, footer: 0.1 } }, views: [{ state: "frozen", xSplit: 1, ySplit: 6 }] });
  const n = per.dias.length, ncol = 4 + n + 1;
  const fill = (hex) => ({ type: "pattern", pattern: "solid", fgColor: { argb: argb(hex) } });
  const borda = { style: "thin", color: { argb: aselc ? "FF9DB0E0" : "FF000000" } };
  const bordas = { top: borda, left: borda, bottom: borda, right: borda };
  ws.columns = [{ width: 34 }, { width: 11 }, { width: 18 }, { width: 15 }, ...per.dias.map(() => ({ width: 4.3 })), { width: 22 }];
  const colL = (i) => ws.getColumn(i).letter;
  const iA = wb.addImage({ base64: LOGO_ASELC, extension: "jpeg" }), iU = wb.addImage({ base64: LOGO_UPA, extension: "png" });
  ws.addImage(iA, { tl: { col: 0.1, row: 0.1 }, ext: { width: 130, height: 50 } });
  ws.addImage(iU, { tl: { col: ncol - 1.2, row: 0.1 }, ext: { width: 110, height: 50 } });
  ws.mergeCells(1, 5, 1, ncol - 1); ws.mergeCells(2, 5, 2, ncol - 1);
  Object.assign(ws.getCell(1, 5), { value: cfg().unidade, font: { bold: true, size: 14, color: { argb: aselc ? argb(NAVY) : "FF000000" } }, alignment: { horizontal: "center" } });
  Object.assign(ws.getCell(2, 5), { value: cfg().tituloEscala, font: { bold: true, size: 12, color: { argb: aselc ? argb(NAVY) : "FF000000" } }, alignment: { horizontal: "center" } });
  ws.getRow(1).height = 22; ws.getRow(2).height = 20;
  // linha 4: setor / mês / ano
  ws.mergeCells(4, 1, 4, 4); ws.mergeCells(4, 5, 4, 4 + n);
  const c4 = [[1, `SETOR: ${textoSetor()}`], [5, `MÊS ${D.br(per.ini)} A ${D.br(per.fim)} - ${per.rotulo}`], [ncol, per.ano]];
  c4.forEach(([c, v]) => Object.assign(ws.getCell(4, c), { value: v, font: { bold: true, color: { argb: aselc ? argb(NAVY) : "FF000000" } }, alignment: { horizontal: c === 1 ? "left" : "center" } }));
  for (let c = 1; c <= ncol; c++) { ws.getCell(4, c).border = bordas; if (aselc) ws.getCell(4, c).fill = fill("#E8EDFA"); }
  // cabeçalho 5-6
  ["NOME DO FUNCIONÁRIO", "MATRÍCULA", "FUNÇÃO", "HORÁRIO"].forEach((t, i) => { ws.mergeCells(5, i + 1, 6, i + 1); ws.getCell(5, i + 1).value = t; });
  ws.mergeCells(5, ncol, 6, ncol); ws.getCell(5, ncol).value = "ASSINATURA";
  per.dias.forEach((d, i) => { ws.getCell(5, 5 + i).value = SEMANA[D.dow(d)]; ws.getCell(6, 5 + i).value = D.dia(d); });
  for (let r = 5; r <= 6; r++) for (let c = 1; c <= ncol; c++) {
    const cel = ws.getCell(r, c), d = per.dias[c - 5];
    const [f, t] = d ? corCabDia(d, aselc) : aselc ? [NAVY, "#FFFFFF"] : ["#FFFFFF", "#000000"];
    cel.fill = fill(f); cel.font = { bold: true, size: d && r === 5 ? 7 : 9, color: { argb: argb(t) } };
    cel.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; cel.border = bordas;
  }
  let r = 7;
  const linhasResumo = [];
  gruposEscala(per).forEach(({ g, ls: gl }) => {
    ws.mergeCells(r, 1, r, ncol);
    Object.assign(ws.getCell(r, 1), { value: g, font: { bold: true, color: { argb: aselc ? "FFFFFFFF" : "FF000000" } }, fill: fill(aselc ? INDIGO : "#D9D9D9"), border: bordas });
    r++;
    gl.forEach((l, i) => {
      const zebra = aselc && i % 2 ? "#F3F6FD" : "#FFFFFF";
      const vals = [l.c.nome + (l.c.registro ? "\n" + l.c.registro : ""), l.c.matricula || "", l.c.funcao || "", horarioDe(l.p)];
      vals.forEach((v, k) => Object.assign(ws.getCell(r, k + 1), { value: v, fill: fill(zebra), border: bordas, font: { bold: k === 0, size: 9 }, alignment: { horizontal: k === 0 || k === 2 ? "left" : "center", vertical: "middle", wrapText: true } }));
      l.dias.forEach((cel, k) => { const [f, t] = corCelula(cel, aselc); Object.assign(ws.getCell(r, 5 + k), { value: cel.codigo, fill: fill(f), font: { size: 9, bold: !!cel.p16, color: { argb: argb(t) } }, alignment: { horizontal: "center", vertical: "middle" }, border: bordas }); });
      Object.assign(ws.getCell(r, ncol), { fill: fill(zebra), border: bordas });
      ws.getRow(r).height = l.c.registro ? 24 : 16;
      linhasResumo.push({ l, r });
      r++;
    });
  });
  r++;
  ws.getCell(r, 1).value = { richText: [{ font: { bold: true }, text: "OBS: " }, { text: cfg().obs }] }; ws.mergeCells(r, 1, r, ncol); r += 2;
  ws.getCell(r, 1).value = "LEGENDA:"; ws.getCell(r, 1).font = { bold: true }; r++;
  [...cfg().legenda.map((l) => [l.codigo, l.descricao, l.fundo, l.texto]), ["16º", "16º PLANTÃO", NAVY, "#FFFFFF"]].forEach(([c, d, f, t]) => {
    Object.assign(ws.getCell(r, 2), { value: c, fill: fill(f), font: { bold: true, color: { argb: argb(t) } }, alignment: { horizontal: "center" }, border: bordas });
    ws.getCell(r, 3).value = d; r++;
  });
  r += 3;
  const ass = cfg().assinaturas;
  const blocos = [[1, 1], [3, 4 + Math.floor(n / 2) - 3], [4 + Math.floor(n / 2) + 2, ncol]];
  ass.forEach((a, i) => { const [c1, c2] = blocos[i] || blocos[2]; if (c2 > c1) ws.mergeCells(r, c1, r, c2); Object.assign(ws.getCell(r, c1), { value: a, alignment: { horizontal: "center" }, border: { top: { style: "thin" } }, font: { bold: true } }); });

  // RESUMO com fórmulas
  const wr = wb.addWorksheet("RESUMO", { views: [{ state: "frozen", ySplit: 3 }] });
  const cods = cfg().legenda.map((l) => l.codigo);
  wr.columns = [{ width: 34 }, { width: 11 }, { width: 18 }, { width: 22 }, ...cods.map(() => ({ width: 6 })), { width: 10 }, { width: 9 }, { width: 9 }];
  wr.mergeCells(1, 1, 1, 7 + cods.length);
  Object.assign(wr.getCell(1, 1), { value: `RESUMO — ${cfg().unidade} — ${textoSetor()} — ${D.br(per.ini)} A ${D.br(per.fim)}`, font: { bold: true, size: 12, color: { argb: argb(NAVY) } } });
  const cab = ["NOME", "MATRÍCULA", "FUNÇÃO", "PLANTÃO", ...cods, "PLANTÕES", "FOLGAS", "HORAS"];
  cab.forEach((t, i) => { const c = wr.getCell(3, i + 1); const l = legendaDe(t); Object.assign(c, { value: t, font: { bold: true, color: { argb: l ? argb(l.texto) : "FFFFFFFF" } }, fill: fill(l ? l.fundo : NAVY), alignment: { horizontal: "center" }, border: bordas }); });
  const ini = colL(5), fim = colL(4 + n);
  const colCod = (k) => colL(5 + cods.indexOf(k));
  linhasResumo.forEach(({ l, r: re }, i) => {
    const rr = 4 + i, faixa = `ESCALA!$${ini}$${re}:$${fim}$${re}`;
    [l.c.nome, l.c.matricula || "", l.c.funcao || "", rotuloPlantao(l.p)].forEach((v, k) => Object.assign(wr.getCell(rr, k + 1), { value: v, border: bordas }));
    cods.forEach((k, j) => Object.assign(wr.getCell(rr, 5 + j), { value: { formula: `COUNTIF(${faixa},"${k}")` }, alignment: { horizontal: "center" }, border: bordas }));
    const soma = (lista) => lista.filter((k) => cods.includes(k)).map((k) => `${colCod(k)}${rr}`).join("+") || "0";
    const cP = 5 + cods.length;
    Object.assign(wr.getCell(rr, cP), { value: { formula: soma(CODIGOS_PLANTAO) }, font: { bold: true }, alignment: { horizontal: "center" }, border: bordas });
    Object.assign(wr.getCell(rr, cP + 1), { value: { formula: soma(CODIGOS_FOLGA) }, alignment: { horizontal: "center" }, border: bordas });
    Object.assign(wr.getCell(rr, cP + 2), { value: { formula: `${colL(cP)}${rr}*${horasDoDia(l.p)}` }, alignment: { horizontal: "center" }, border: bordas });
  });
  const rt = 4 + linhasResumo.length;
  Object.assign(wr.getCell(rt, 1), { value: `TOTAL (${linhasResumo.length})`, font: { bold: true } });
  for (let c = 5; c <= 7 + cods.length; c++) Object.assign(wr.getCell(rt, c), { value: { formula: linhasResumo.length ? `SUM(${colL(c)}4:${colL(c)}${rt - 1})` : "0" }, font: { bold: true }, alignment: { horizontal: "center" }, border: bordas });
  for (let c = 1; c <= 7 + cods.length; c++) wr.getCell(rt, c).fill = fill("#E8EDFA");

  const buf = await wb.xlsx.writeBuffer();
  baixar(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nomeArquivo(`ESCALA ${S.setor || "GERAL"} ${per.rotulo}.xlsx`));
}

// ---------------------------------------------------------------- Termo de troca (A4 retrato)
async function termoTroca(t) {
  const { jsPDF } = exigir(window.jspdf, "PDF");
  const sol = colabPorId(t.solicitanteId), sub = colabPorId(t.substitutoId);
  if (!sol || !sub || !t.dataCedida || !t.dataDevolucao) throw new Error("Preencha quem cede, quem assume e as datas antes de gerar o termo.");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const LG = await logosPdf();
  const W = 210, M = 18;
  const [wa, ha] = tamanhoImg(doc, LG.aselc, 16), [wu, hu] = tamanhoImg(doc, LG.upa, 16);
  doc.setFillColor(...rgb(NAVY)); doc.rect(0, 0, W, 4, "F");
  doc.addImage(LG.aselc, "JPEG", M, 8, wa, ha); doc.addImage(LG.upa, "JPEG", W - M - wu, 8, wu, hu);
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.setTextColor(...rgb(NAVY));
  doc.text("TERMO DE TROCA DE PLANTÃO", W / 2, 15, { align: "center" });
  doc.setFontSize(10); doc.text(`${cfg().unidade} · ${t.numero ? numeroTroca(t.numero) : "(sem número)"}`, W / 2, 21, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90, 90, 90);
  doc.text("Projeto piloto de trocas de plantão — Memorando 08/2026", W / 2, 26, { align: "center" });
  doc.setTextColor(0, 0, 0);
  const pS = plantaoEm(sol, t.dataCedida), pB = plantaoEm(sub, t.dataCedida);
  doc.autoTable({
    startY: 32, theme: "grid", margin: { left: M, right: M },
    styles: { fontSize: 8.5, cellPadding: 1.3, lineColor: rgb("#9DB0E0") }, headStyles: { fillColor: rgb(NAVY), textColor: 255 },
    head: [["", "SOLICITANTE (cede o plantão)", "SUBSTITUTO (assume o plantão)"]],
    body: [["Nome", sol.nome, sub.nome], ["Matrícula", sol.matricula || "", sub.matricula || ""], ["Função", sol.funcao || "", sub.funcao || ""], ["Setor", sol.setor || "", sub.setor || ""], ["Plantão", rotuloPlantao(pS), rotuloPlantao(pB)]],
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 28, fillColor: rgb("#E8EDFA") } },
  });
  let y = doc.lastAutoTable.finalY + 6;
  const par = (txt, negrito) => { doc.setFont("helvetica", negrito ? "bold" : "normal"); const l = doc.splitTextToSize(txt, W - 2 * M); doc.text(l, M, y); y += l.length * 3.9 + 1.2; };
  doc.setFontSize(9);
  par(`Pelo presente termo, ${sol.nome} cede o plantão do dia ${D.br(t.dataCedida)} (${SEMANA[D.dow(t.dataCedida)]}), ${horarioDe(pS)}, que será cumprido por ${sub.nome}. Em devolução, ${sol.nome} cumprirá o plantão de ${sub.nome} no dia ${D.br(t.dataDevolucao)} (${SEMANA[D.dow(t.dataDevolucao)]}), dentro do prazo máximo de ${D.br(prazoMaximo(t.dataCedida))}.`);
  par("Os colaboradores declaram estar cientes de que:", true);
  const r = regrasTroca();
  [`a troca foi solicitada com no mínimo ${r.antecedencia} dias úteis de antecedência e só vale depois de autorizada pela liderança;`,
    `a devolução do plantão deve ocorrer em até ${r.prazoTxt}, e o não cumprimento caracteriza descumprimento da troca;`,
    `cada colaborador pode fazer no máximo ${r.max} trocas por mês, entre profissionais da mesma função, turno e carga horária;`,
    "a troca não gera hora extra, banco de horas nem pagamento adicional, e não pode resultar em 3 ou mais plantões seguidos;",
    "na escala, o dia de folga pela troca é registrado como FT e o plantão de pagamento como PT;",
    "a falta em plantão de troca é considerada falta injustificada (FI) de quem assumiu o plantão.",
  ].forEach((txt) => par("•  " + txt));
  const conf = conferirTroca(t);
  doc.autoTable({
    startY: y + 1, theme: "grid", margin: { left: M, right: M }, styles: { fontSize: 6.8, cellPadding: 0.7, lineColor: rgb("#C9D3EE") },
    head: [["Conferência das regras", "Situação"]], headStyles: { fillColor: rgb(INDIGO), textColor: 255 },
    body: conf.itens.map((i) => [i.regra + (i.detalhe ? ` — ${i.detalhe}` : ""), { content: i.st === "ok" ? "OK" : i.st === "alerta" ? "AVISO" : "NÃO ATENDE", styles: { textColor: i.st === "ok" ? rgb("#1E8E4E") : i.st === "alerta" ? rgb("#E08A00") : rgb("#C62828"), fontStyle: "bold", halign: "center" } }]),
    columnStyles: { 1: { cellWidth: 26 } },
  });
  y = doc.lastAutoTable.finalY + 7;
  if (y > 297 - 62) { doc.addPage(); y = 25; }
  doc.setFontSize(9.5); doc.setFont("helvetica", "normal");
  doc.text(`Belém, ${D.br(t.dataSolicitacao || D.hoje())}.`, M, y); y += 16;
  const ass = [[sol.nome, "Solicitante"], [sub.nome, "Substituto"], [t.lideranca || "", "Liderança imediata"], [t.autorizadoPor || "", "Autorização — Coordenação"]];
  ass.forEach(([nome, papel], i) => {
    const x = i % 2 ? W / 2 + 6 : M, yy = y + Math.floor(i / 2) * 20, w = W / 2 - M - 6;
    doc.line(x, yy, x + w, yy); doc.setFont("helvetica", "bold"); doc.text(nome || " ", x + w / 2, yy + 4, { align: "center" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.text(papel, x + w / 2, yy + 8, { align: "center" }); doc.setFontSize(9.5);
  });
  doc.setFontSize(7); doc.setTextColor(90, 90, 90); doc.text(`Emitido em ${agoraBR()} · Controle de Escala`, M, 290);
  doc.setFillColor(...rgb(NAVY)); doc.rect(0, 293, W, 4, "F");
  doc.save(nomeArquivo(`TERMO ${t.numero ? numeroTroca(t.numero) : "TROCA"} ${sol.nome.split(" ")[0]} x ${sub.nome.split(" ")[0]}.pdf`));
}

// ---------------------------------------------------------------- Planilha de cadastro
const CAD_COLS = [
  ["NOME", 38, "nome"], ["MATRÍCULA", 13, "matricula"], ["REGISTRO PROFISSIONAL", 18, "registro"], ["FUNÇÃO", 24, "funcao"], ["SETOR", 34, "setor"],
  ["SUPERVISOR", 24, "supervisor"], ["PERÍODO", 16, "periodo"], ["JORNADA", 11, "jornada"], ["TURNO", 10, "turno"], ["HORÁRIO", 16, "horario"],
  ["ORDEM", 8, "ordem"], ["FIM DA EXPERIÊNCIA", 14, "fimExperiencia"], ["ATIVO", 8, "ativo"],
];
async function planilhaCadastro() {
  const ExcelJS = exigir(window.ExcelJS, "Excel");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("CADASTRO", { views: [{ state: "frozen", ySplit: 1 }] });
  const wl = wb.addWorksheet("LISTAS", { state: "hidden" });
  const wi = wb.addWorksheet("INSTRUÇÕES");
  ws.columns = CAD_COLS.map(([h, w]) => ({ header: h, width: w }));
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(NAVY) } }; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; });
  ws.getRow(1).height = 30;
  const listas = { A: cfg().setores, B: PERIODOS, C: ["12x36", "12x48", "ADM"], D: ["IMPAR", "PAR", "A", "B", "C", "SEGSEX", "SEGSEX4"], E: ["SIM", "NÃO"] };
  Object.entries(listas).forEach(([col, vals]) => vals.forEach((v, i) => (wl.getCell(`${col}${i + 1}`).value = v)));
  const ref = (col) => [`LISTAS!$${col}$1:$${col}$${listas[col].length}`];
  const existentes = S.dados.colaboradores.filter((c) => !S.setor || c.setor === S.setor).sort(ordenarColab);
  existentes.forEach((c) => ws.addRow([c.nome, c.matricula || "", c.registro || "", c.funcao || "", c.setor || "", c.supervisor || "", c.periodo || "", jornadaDoTurno(c.turno) || "", plantaoEm({ ...c, id: "" }, periodoAtual(S.offsetPeriodo).ini).turno || "", c.horario || "", c.ordem ?? "", c.fimExperiencia ? D.br(c.fimExperiencia) : "", c.ativo === false ? "NÃO" : "SIM"]));
  const ate = Math.max(300, existentes.length + 100);
  const dv = (lista) => ({ type: "list", allowBlank: true, formulae: lista, showErrorMessage: true, errorTitle: "Valor inválido", error: "Escolha um valor da lista." });
  for (let r = 2; r <= ate; r++) {
    ws.getCell(`E${r}`).dataValidation = dv(ref("A")); ws.getCell(`G${r}`).dataValidation = dv(ref("B"));
    ws.getCell(`H${r}`).dataValidation = dv(ref("C")); ws.getCell(`I${r}`).dataValidation = dv(ref("D")); ws.getCell(`M${r}`).dataValidation = dv(ref("E"));
    ws.getCell(`B${r}`).numFmt = "@";
  }
  wi.columns = [{ width: 110 }];
  [
    ["PLANILHA DE CADASTRO — CONTROLE DE ESCALA", true],
    [`${cfg().unidade}`, true], [""],
    ["1. Preencha a aba CADASTRO com uma linha por colaborador. Não mude os títulos da primeira linha."],
    ["2. NOME, FUNÇÃO, SETOR, PERÍODO, JORNADA e TURNO são obrigatórios. MATRÍCULA não pode se repetir."],
    ["3. SETOR: escolha da lista (os setores vêm de Configurações do sistema)."],
    ["4. PERÍODO: DIURNO, NOTURNO ou ADMINISTRATIVO."],
    ["5. JORNADA e TURNO:"],
    ["     12x36 → turno IMPAR (trabalha nos dias ímpares do mês) ou PAR (dias pares). Em mês de 31 dias o ÍMPAR trabalha dia 31 e dia 1."],
    ["     12x48 → turno A, B ou C (um dia de trabalho a cada três)."],
    ["     ADM → turno SEGSEX (segunda a sexta, sem feriados) ou SEGSEX4 (parcial 4h). Período ADMINISTRATIVO."],
    ...(regraContinua() ? [["     Nesta unidade o 12x36 alterna dia sim, dia não sem quebra entre os meses: IMPAR/PAR vale para o período atual da escala."]] : []),
    ["6. HORÁRIO: deixe vazio para usar o horário padrão do período (Configurações). Ex.: 07:00 ÀS 19:00."],
    ["7. ORDEM: posição do colaborador na escala (opcional). FIM DA EXPERIÊNCIA: dd/mm/aaaa (opcional)."],
    ["8. ATIVO: SIM ou NÃO."],
    ["9. No sistema: Colaboradores → Importar planilha. Confira as linhas válidas e as com erro antes de confirmar."],
    ["   Colaborador com a mesma matrícula (ou o mesmo nome, quando não houver matrícula) é atualizado; os demais são incluídos."],
  ].forEach(([t, b]) => { const row = wi.addRow([t]); if (b) row.font = { bold: true, size: 13, color: { argb: argb(NAVY) } }; });
  const buf = await wb.xlsx.writeBuffer();
  baixar(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nomeArquivo(`PLANILHA DE CADASTRO ${S.setor || "JURUNAS"}.xlsx`));
}

// ---------------------------------------------------------------- Importação
function lerTurno(jor, tur, per) {
  let j = norm(jor).replace(/\s/g, ""), t = norm(tur).replace(/[\s-]/g, ""), p = norm(per);
  if (j.startsWith("PARC") || t === "SEGSEX4" || t.startsWith("PARC")) return { periodo: "ADMINISTRATIVO", turno: "SEGSEX4" };
  if (j.startsWith("ADM") || j.includes("SEG") || t === "SEGSEX" || t === "SEGASEX" || p.startsWith("ADM")) return { periodo: "ADMINISTRATIVO", turno: "SEGSEX" };
  if (t === "I" || t === "IMP") t = "IMPAR"; if (t === "P") t = "PAR";
  if (!j && t) j = ["IMPAR", "PAR"].includes(t) ? "12X36" : ["A", "B", "C"].includes(t) ? "12X48" : "";
  const jornada = j === "12X36" ? "12x36" : j === "12X48" ? "12x48" : null;
  if (!jornada) return { erro: `jornada "${jor || ""}" inválida (use 12x36, 12x48 ou ADM)` };
  if (!JORNADAS[jornada].includes(t)) return { erro: `turno "${tur || ""}" não combina com a jornada ${jornada} (use ${JORNADAS[jornada].join(", ")})` };
  if (p.startsWith("D")) p = "DIURNO"; else if (p.startsWith("N")) p = "NOTURNO"; else return { erro: `período "${per || ""}" inválido (use DIURNO ou NOTURNO)` };
  return { periodo: p, turno: t };
}
async function importarPlanilha(arquivo) {
  const XLSX = exigir(window.XLSX, "planilhas");
  const wb = XLSX.read(await arquivo.arrayBuffer(), { type: "array", cellDates: true });
  const sh = wb.Sheets[wb.SheetNames.find((n) => norm(n) === "CADASTRO") || wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sh, { header: 1, raw: true, defval: "" });
  const hi = rows.slice(0, 15).findIndex((r) => r.some((c) => norm(c) === "NOME"));
  if (hi < 0) throw new Error("Não achei a coluna NOME. Use a planilha de cadastro baixada do sistema.");
  const cab = rows[hi].map((c) => norm(c));
  const idx = {};
  const chaves = { nome: ["NOME"], matricula: ["MATRICULA"], registro: ["REGISTRO", "COREN"], funcao: ["FUNCAO", "CARGO"], setor: ["SETOR"], supervisor: ["SUPERVISOR"], periodo: ["PERIODO"], jornada: ["JORNADA", "ESCALA"], turno: ["TURNO"], horario: ["HORARIO"], ordem: ["ORDEM"], fimExperiencia: ["FIM DA EXPERIENCIA", "EXPERIENCIA"], ativo: ["ATIVO", "SITUACAO"] };
  Object.entries(chaves).forEach(([k, alts]) => { const i = cab.findIndex((c) => alts.some((a) => c === a || c.startsWith(a))); if (i >= 0) idx[k] = i; });
  const setoresN = new Map(cfg().setores.map((s) => [norm(s), s]));
  const validos = [], erros = [], vistos = new Set();
  rows.slice(hi + 1).forEach((row, k) => {
    const g = (key) => (idx[key] === undefined ? "" : row[idx[key]]);
    const txt = (key) => String(g(key) === null ? "" : g(key)).trim();
    if (!row.some((c) => String(c).trim())) return;
    const linha = hi + 2 + k, nome = up(txt("nome")), motivos = [];
    if (!nome) motivos.push("sem nome");
    const matricula = txt("matricula").replace(/\.0$/, "");
    if (matricula && vistos.has(matricula)) motivos.push(`matrícula ${matricula} repetida na planilha`);
    if (matricula) vistos.add(matricula);
    const setor = setoresN.get(norm(txt("setor"))) || (!txt("setor") && S.setor ? S.setor : null);
    if (!setor) motivos.push(txt("setor") ? `setor "${txt("setor")}" não existe (cadastre em Configurações)` : "sem setor");
    if (!txt("funcao")) motivos.push("sem função");
    const pl = lerTurno(txt("jornada"), txt("turno"), txt("periodo"));
    if (pl.erro) motivos.push(pl.erro);
    const exp = g("fimExperiencia") === "" ? "" : D.deBR(g("fimExperiencia"));
    if (g("fimExperiencia") !== "" && !exp) motivos.push("fim da experiência inválido (use dd/mm/aaaa)");
    if (motivos.length) { erros.push({ linha, nome: nome || "(sem nome)", motivos }); return; }
    const existente = S.dados.colaboradores.find((c) => (matricula ? String(c.matricula) === matricula : !c.matricula && norm(c.nome) === norm(nome)));
    const ordem = txt("ordem") === "" ? "" : Number(txt("ordem"));
    validos.push({
      novo: !existente,
      doc: { ...(existente || {}), id: existente ? existente.id : uid("co"), nome, matricula, registro: up(txt("registro")), funcao: up(txt("funcao")), setor, supervisor: up(txt("supervisor")),
        periodo: pl.periodo, turno: pl.turno, ancora: comAncora(pl, periodoAtual(S.offsetPeriodo).ini).ancora, horario: up(txt("horario")), ordem: Number.isNaN(ordem) ? "" : ordem, fimExperiencia: exp || "", medidaDisciplinar: (existente || {}).medidaDisciplinar || "",
        ativo: !["NAO", "N", "INATIVO", "FALSE", "0"].includes(norm(txt("ativo"))) },
    });
  });
  const novos = validos.filter((v) => v.novo).length;
  const m = abrirModal(`
    <div class="entre"><h3>Conferência da importação — ${esc(arquivo.name)}</h3><button class="btn peq" data-acao="fechar">✕</button></div>
    <div class="grade-kpi"><div class="card kpi"><div class="t">Novos</div><div class="v ok">${novos}</div></div><div class="card kpi"><div class="t">Atualizados</div><div class="v">${validos.length - novos}</div></div><div class="card kpi"><div class="t">Linhas com erro</div><div class="v ${erros.length ? "erro" : ""}">${erros.length}</div></div></div>
    ${erros.length ? `<h3 class="sec mt">Linhas com erro (não serão importadas)</h3><div class="rolagem" style="max-height:200px"><table class="lista"><tr><th>Linha</th><th>Nome</th><th>Motivo</th></tr>${erros.map((e) => `<tr><td>${e.linha}</td><td>${esc(e.nome)}</td><td class="erro">${esc(e.motivos.join("; "))}</td></tr>`).join("")}</table></div>` : ""}
    ${validos.length ? `<h3 class="sec mt">Válidos</h3><div class="rolagem" style="max-height:260px"><table class="lista"><tr><th></th><th>Nome</th><th>Matrícula</th><th>Função</th><th>Setor</th><th>Plantão</th></tr>${validos.map((v) => `<tr><td>${v.novo ? selo("novo", "#1E8E4E") : selo("atualiza", "#2F56B0")}</td><td>${esc(v.doc.nome)}</td><td class="mono">${esc(v.doc.matricula)}</td><td>${esc(v.doc.funcao)}</td><td>${esc(v.doc.setor)}</td><td>${esc(rotuloPlantao(v.doc))}</td></tr>`).join("")}</table></div>` : `<p class="fraco">Nenhuma linha válida.</p>`}
    <div class="flex mt" style="justify-content:flex-end"><button class="btn" data-acao="fechar">Cancelar</button>${validos.length ? `<button class="btn pri" data-acao="confirmar">Importar ${validos.length} colaborador(es)</button>` : ""}</div>`, true);
  acoes({
    fechar: fecharModal,
    confirmar: async () => {
      const ok = await tentar(async () => {
        if (!S.podeGravar) throw new Error("Seu usuário pode só consultar estes dados.");
        validos.forEach(({ doc }) => { const i = S.dados.colaboradores.findIndex((c) => c.id === doc.id); if (i >= 0) S.dados.colaboradores[i] = doc; else S.dados.colaboradores.push(doc); });
        await Armazem.lote(validos.map(({ doc }) => ({ colecao: "colaboradores", id: doc.id, dados: doc })));
      }, `${validos.length} colaborador(es) importado(s).`);
      if (ok) { fecharModal(); render(); }
    },
  }, m);
}
