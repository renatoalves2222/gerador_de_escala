// Ordem de exibição da escala, na tela e no PDF.
// A escala é impressa em blocos (setor + cargo + regime + par/ímpar), cada um com sua faixa de título.
// O gestor define a ordem dos blocos e das pessoas dentro de cada bloco; ela fica gravada em
// alocacoes.ordem (posição na escala inteira). Sem ordem gravada, vale a padrão.

const REGIME_ORDEM = ["doze36Diurno", "doze36Noturno", "doze48Diurno", "doze48Noturno", "administrativo", "parcial4h"];
const GRUPO_ORDEM = ["par", "impar"];

const rotuloGrupo = (g) => (g === "par" ? "PAR" : g === "impar" ? "ÍMPAR" : "(DEFINIR PAR/ÍMPAR)");
function tituloGrupo(regime, grupo) {
  if (regime === "doze36Diurno") return `DIURNO ${rotuloGrupo(grupo)}`;
  if (regime === "doze36Noturno") return `NOTURNO ${rotuloGrupo(grupo)}`;
  if (regime === "doze48Diurno") return "DIURNO 12x48";
  if (regime === "doze48Noturno") return "NOTURNO 12x48";
  if (regime === "administrativo") return "ADMINISTRATIVO";
  if (regime === "parcial4h") return "PARCIAL";
  return regime;
}

const posicao = (lista, v) => { const i = lista.indexOf(v); return i < 0 ? lista.length : i; };
const temOrdem = (l) => l.ordem !== null && l.ordem !== undefined;
const ordemDe = (l) => (temOrdem(l) ? l.ordem : Infinity);
const comparar = (a, b) => (a === b ? 0 : a < b ? -1 : 1); // aceita Infinity dos dois lados

// chave do bloco, do mais geral para o mais específico
const partesDaLinha = ({ colaborador: c }) => [
  c.setor || "", c.cargo, c.regime,
  c.regime === "doze36Diurno" || c.regime === "doze36Noturno" ? c.grupo || null : null,
];
const chave = (partes) => JSON.stringify(partes);

// linhas (na ordem setor, cargo, regime, nome) -> blocos na ordem em que saem na escala
function montarBlocos(linhas) {
  const setores = [...new Set(linhas.map((l) => l.colaborador.setor || ""))];
  const porChave = new Map();
  linhas.forEach((l) => {
    const partes = partesDaLinha(l);
    const k = chave(partes);
    if (!porChave.has(k)) porChave.set(k, { partes, linhas: [] });
    porChave.get(k).linhas.push(l);
  });
  const cargos = [...new Set(linhas.map((l) => chave(partesDaLinha(l).slice(0, 2))))];
  const blocos = [...porChave.values()].map(({ partes, linhas: ls }) => {
    const [setor, cargo, regime, grupo] = partes;
    return {
      partes, setor, cargo,
      titulo: (setores.length > 1 ? `${setor} — ` : "") + tituloGrupo(regime, grupo),
      linhas: ls,
      padrao: [setores.indexOf(setor), cargos.indexOf(chave([setor, cargo])), posicao(REGIME_ORDEM, regime), posicao(GRUPO_ORDEM, grupo)],
    };
  });
  blocos.sort((a, b) => a.padrao.map((v, i) => v - b.padrao[i]).find((d) => d) || 0);
  if (linhas.some(temOrdem)) {
    // sort é estável: quem não tem ordem fica no fim, na ordem padrão
    blocos.forEach((b) => b.linhas.sort((x, y) => comparar(ordemDe(x), ordemDe(y))));
    blocos.sort((a, b) => comparar(ordemDe(a.linhas[0]), ordemDe(b.linhas[0])));
  }
  return blocos;
}

// Ordem da escala nova a partir das anteriores. fontes: { setor: { id, blocos } } (só setores com ordem definida).
// Devolve os alocacaoId em ordem.
function herdarOrdem(blocosNovos, fontes) {
  const grupos = new Map(); // blocos que vêm da mesma escala anterior ficam juntos
  blocosNovos.forEach((b) => {
    const fonte = fontes[b.setor];
    const k = fonte ? fonte.id : `setor:${b.setor}`;
    if (!grupos.has(k)) grupos.set(k, { fonte, blocos: [] });
    grupos.get(k).blocos.push(b);
  });
  return [...grupos.values()].flatMap(({ fonte, blocos }) => {
    if (!fonte) return blocos.flatMap((b) => b.linhas);
    const pessoas = fonte.blocos.flatMap((b) => b.linhas.map((l) => l.colaborador.id));
    // bloco que não existia antes entra logo depois do mais parecido (mesmo regime, cargo ou setor)
    const posBloco = (b) => {
      for (let n = b.partes.length; n > 0; n--) {
        const k = chave(b.partes.slice(0, n));
        const i = fonte.blocos.map((f) => chave(f.partes.slice(0, n))).lastIndexOf(k);
        if (i >= 0) return n === b.partes.length ? i : i + 0.5;
      }
      return Infinity;
    };
    return blocos.map((b) => ({ pos: posBloco(b), b })).sort((x, y) => comparar(x.pos, y.pos))
      .flatMap(({ b }) => [...b.linhas].sort((x, y) => posicao(pessoas, x.colaborador.id) - posicao(pessoas, y.colaborador.id)));
  }).map((l) => l.alocacaoId);
}

module.exports = { montarBlocos, herdarOrdem };
