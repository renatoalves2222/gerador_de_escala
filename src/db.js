const { Pool, types } = require("pg");

// DATE (oid 1082) vem do Postgres como 'YYYY-MM-DD' puro, sem virar objeto Date —
// evita bugs de fuso horário e concatenação de string em toda a aplicação.
types.setTypeParser(1082, (val) => val);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false,
});

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS gestores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL,
  email text UNIQUE NOT NULL,
  senha_hash text NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  setores text[] NOT NULL DEFAULT '{}',
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS colaboradores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chapa text UNIQUE,
  nome text NOT NULL,
  setor text NOT NULL,
  cargo text NOT NULL,
  regime text NOT NULL,
  horario_texto text,
  grupo text,
  ciclo_inicio date,
  situacao text NOT NULL DEFAULT 'A',
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS escalas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setor text NOT NULL,
  inicio date NOT NULL,
  fim date NOT NULL,
  responsavel text NOT NULL,
  criado_por uuid REFERENCES gestores(id),
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alocacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escala_id uuid REFERENCES escalas(id) ON DELETE CASCADE,
  colaborador_id uuid REFERENCES colaboradores(id),
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alocacao_id uuid REFERENCES alocacoes(id) ON DELETE CASCADE,
  dia date NOT NULL,
  codigo text NOT NULL,
  UNIQUE (alocacao_id, dia)
);
`;

async function initSchema() {
  await pool.query(SCHEMA);
  // 12x36: grupo_ref = dia 21 da escala em que o "par/ímpar" foi definido.
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS grupo_ref date");
  // COREN dos colaboradores assistenciais (enfermeiros/técnicos) — aparece no PDF da escala.
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS coren text");
  // setor_rh = último setor informado pela planilha do RH. Permite que o gestor
  // troque o setor no sistema sem que a próxima importação desfaça a troca:
  // a importação só muda o setor quando o próprio RH mudar o setor da pessoa.
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS setor_rh text");
  await pool.query("UPDATE colaboradores SET setor_rh = setor WHERE chapa IS NOT NULL AND setor_rh IS NULL");
  // Escala pode juntar vários setores. escalas.setor vira o rótulo ("A / B") e
  // escalas.setores guarda a lista. Escalas antigas = lista com um setor só.
  await pool.query("ALTER TABLE escalas ADD COLUMN IF NOT EXISTS setores text[]");
  await pool.query("UPDATE escalas SET setores = ARRAY[setor] WHERE setores IS NULL");
  // Migração única: quem já tinha grupo sem referência passa a usar a escala
  // mais recente em que foi alocado (a que o gestor conferiu); sem escala,
  // usa o ciclo vigente. Assim a última escala gerada continua igual.
  const hoje = new Date();
  const ciclo = hoje.getDate() >= 21
    ? new Date(hoje.getFullYear(), hoje.getMonth(), 21)
    : new Date(hoje.getFullYear(), hoje.getMonth() - 1, 21);
  const cicloISO = `${ciclo.getFullYear()}-${String(ciclo.getMonth() + 1).padStart(2, "0")}-21`;
  await pool.query(
    `UPDATE colaboradores c SET grupo_ref = COALESCE(
        (SELECT max(e.inicio) FROM alocacoes a JOIN escalas e ON e.id = a.escala_id WHERE a.colaborador_id = c.id),
        $1::date)
     WHERE c.grupo IS NOT NULL AND c.grupo_ref IS NULL`,
    [cicloISO]
  );
  await initMultiUnidade();
}

// ------------------------------------------------------------- unidades
// Integração UPA Jurunas: o mesmo sistema atende várias UPAs. Tudo o que já
// existia passa a pertencer à unidade TERRA_FIRME (valor padrão das colunas),
// então a Terra Firme continua funcionando exatamente como antes.
const CONFIG_TERRA_FIRME = {
  nomeCabecalho: "UPA TERRA FIRME",
  tituloFormulario: "FORMULÁRIO - DEPARTAMENTO PESSOAL - DP",
  tituloEscala: "ESCALA DE TRABALHO DA EQUIPE APOIO",
  codigoFormulario: "FO.UPATF.DP.001",
  endereco: "Avenida Perimetral, s/n – Terra Firme, Belém - PA",
  cep: "Cep: 66.095-780",
  obs: "",
  assinaturas: ["RESPONSÁVEL PELO SETOR", "COORDENAÇÃO GERAL DE ENFERMAGEM", "COORD. ADM. DE PESSOAL", "DIRETOR IMEDIATO/GERAL"],
  horasPorPlantao: 12,
};
const CONFIG_JURUNAS = {
  nomeCabecalho: "UPA- JURUNAS",
  tituloFormulario: "UPA- JURUNAS",
  tituloEscala: "ESCALA DE TRABALHO DA EQUIPE ASSISTENCIAL",
  codigoFormulario: "",
  endereco: "UPA 24h Jurunas – Belém - PA",
  cep: "",
  obs: "TODOS OS COLABORADORES FARÃO INTRAJORNADA DE 1 (UMA) HORA DURANTE A ATIVIDADE LABORAL",
  assinaturas: ["COORDENAÇÃO ASSISTENCIAL", "COORD. ADM. DE PESSOAL", "DIRETOR GERAL"],
  horasPorPlantao: 12,
  horarioAdministrativo: "08:00–17:00",
  codigosSimples: true, // PD/PN também para 12x48 e administrativo
  destacar16: true,
  // parâmetros das trocas de plantão (etapa 2) — padrão do Memorando 08/2026
  trocaAntecedenciaDiasUteis: 3,
  trocaPrazoDevolucaoDias: 90,
  trocaMaxPorMes: 3,
  pilotoInicio: "2026-11-21",
  pilotoFim: "2027-02-18",
};

// conta: plantao = conta como plantão trabalhado; folga; ausencia; outro.
// fixo = não pode ser removido da legenda.
const LEGENDA_PADRAO = [
  ["F", "FOLGA", "#FFFFFF", "#000000", "folga", true],
  ["FF", "FOLGA FERIADO", "#FFFFFF", "#000000", "folga", true],
  ["PD", "PERÍODO DIURNO", "#FFFFFF", "#000000", "plantao", true],
  ["PN", "PERÍODO NOTURNO", "#FFFFFF", "#000000", "plantao", true],
  ["PD48", "DIURNO 12x48", "#FFFFFF", "#000000", "plantao", true],
  ["PN48", "NOTURNO 12x48", "#FFFFFF", "#000000", "plantao", true],
  ["EXP", "ADMINISTRATIVO", "#FFFFFF", "#000000", "plantao", true],
  ["EXP4", "PARCIAL 4H", "#FFFFFF", "#000000", "plantao", true],
  ["FE", "FÉRIAS", "#9BC2E6", "#000000", "ferias", false],
  ["AT", "ATESTADO", "#FFFF00", "#000000", "ausencia", false],
  ["FI", "FALTA INJUSTIFICADA", "#7030A0", "#FFFFFF", "ausencia", false],
  ["AB", "ABONO", "#92D050", "#000000", "ausencia", false],
  ["FT", "FOLGA TROCA DE PLANTÃO", "#F4B6C2", "#000000", "folga", false],
  ["PT", "PAGAMENTO DE TROCA", "#00B0F0", "#000000", "plantao", false],
];

// Feriados iniciais (Jurunas pediu: nacionais, 15/08 Adesão do Pará e municipais de Belém)
const FERIADOS_BELEM = [
  ["2026-01-01", "CONFRATERNIZAÇÃO UNIVERSAL"], ["2026-01-12", "ANIVERSÁRIO DE BELÉM"],
  ["2026-02-16", "CARNAVAL"], ["2026-02-17", "CARNAVAL"], ["2026-04-03", "PAIXÃO DE CRISTO"],
  ["2026-04-21", "TIRADENTES"], ["2026-05-01", "DIA DO TRABALHO"], ["2026-06-04", "CORPUS CHRISTI"],
  ["2026-08-15", "ADESÃO DO PARÁ"], ["2026-09-07", "INDEPENDÊNCIA"], ["2026-10-12", "N. SRA. APARECIDA"],
  ["2026-11-02", "FINADOS"], ["2026-11-15", "PROCLAMAÇÃO DA REPÚBLICA"], ["2026-11-20", "CONSCIÊNCIA NEGRA"],
  ["2026-12-08", "N. SRA. DA CONCEIÇÃO"], ["2026-12-25", "NATAL"],
  ["2027-01-01", "CONFRATERNIZAÇÃO UNIVERSAL"], ["2027-01-12", "ANIVERSÁRIO DE BELÉM"],
  ["2027-02-08", "CARNAVAL"], ["2027-02-09", "CARNAVAL"], ["2027-03-26", "PAIXÃO DE CRISTO"],
  ["2027-04-21", "TIRADENTES"], ["2027-05-01", "DIA DO TRABALHO"], ["2027-05-27", "CORPUS CHRISTI"],
  ["2027-08-15", "ADESÃO DO PARÁ"], ["2027-09-07", "INDEPENDÊNCIA"], ["2027-10-12", "N. SRA. APARECIDA"],
  ["2027-11-02", "FINADOS"], ["2027-11-15", "PROCLAMAÇÃO DA REPÚBLICA"], ["2027-11-20", "CONSCIÊNCIA NEGRA"],
  ["2027-12-08", "N. SRA. DA CONCEIÇÃO"], ["2027-12-25", "NATAL"],
];

const SETORES_JURUNAS = [
  "SERVIÇO SOCIAL", "ODONTOLOGIA", "POSTO DE ENFERMAGEM 1", "POSTO DE ENFERMAGEM 2",
  "CLASSIFICAÇÃO DE RISCO", "SALA DE URGENCIA UR", "NIR NUCLEO INTERNO DE REGULACAO", "CME",
  "MAQUEIRO", "SUPERVISÃO DE ENFERMAGEM", "COORDENACAO ASSISTENCIAL",
];

async function initMultiUnidade() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS unidades (
      id text PRIMARY KEY,
      nome text NOT NULL,
      -- 12x36: 'continua' (Terra Firme: alterna sem parar entre meses)
      --        'dia_mes'  (Jurunas: par/ímpar pelo dia do mês; ímpar trabalha 31 e 1)
      regra_paridade text NOT NULL DEFAULT 'continua',
      config jsonb NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS unidade_setores (
      unidade text NOT NULL REFERENCES unidades(id),
      setor text NOT NULL,
      PRIMARY KEY (unidade, setor)
    );
    CREATE TABLE IF NOT EXISTS legenda (
      unidade text NOT NULL REFERENCES unidades(id),
      codigo text NOT NULL,
      descricao text NOT NULL,
      cor_fundo text NOT NULL DEFAULT '#FFFFFF',
      cor_texto text NOT NULL DEFAULT '#000000',
      conta text NOT NULL DEFAULT 'outro',
      fixo boolean NOT NULL DEFAULT false,
      PRIMARY KEY (unidade, codigo)
    );
    CREATE TABLE IF NOT EXISTS feriados (
      unidade text NOT NULL REFERENCES unidades(id),
      dia date NOT NULL,
      descricao text NOT NULL,
      PRIMARY KEY (unidade, dia)
    );
    CREATE TABLE IF NOT EXISTS ocorrencias (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      colaborador_id uuid NOT NULL REFERENCES colaboradores(id) ON DELETE CASCADE,
      inicio date NOT NULL,
      fim date NOT NULL,
      codigo text NOT NULL,
      obs text,
      criado_por uuid REFERENCES gestores(id),
      criado_em timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ocorrencias_colab_idx ON ocorrencias (colaborador_id, inicio, fim);
    -- Trocas de plantão (Projeto Piloto – Memorando nº 08/2026)
    CREATE TABLE IF NOT EXISTS trocas (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      numero serial,
      unidade text NOT NULL REFERENCES unidades(id),
      data_solicitacao date NOT NULL,
      lideranca text,
      solicitante_id uuid NOT NULL REFERENCES colaboradores(id),
      substituto_id uuid NOT NULL REFERENCES colaboradores(id),
      data_cedida date NOT NULL,
      data_devolucao date NOT NULL,
      termo_assinado boolean NOT NULL DEFAULT false,
      obs text,
      -- SOLICITADA, AUTORIZADA, QUITADA, DESCUMPRIDA, NEGADA, CANCELADA
      status text NOT NULL DEFAULT 'SOLICITADA',
      autorizado_por text,
      autorizado_em timestamptz,
      descumprido_por uuid REFERENCES colaboradores(id),
      motivos jsonb NOT NULL DEFAULT '[]',
      criado_por uuid REFERENCES gestores(id),
      criado_em timestamptz NOT NULL DEFAULT now(),
      atualizado_em timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS trocas_datas_idx ON trocas (data_cedida, data_devolucao);
  `);
  await pool.query(
    `INSERT INTO unidades (id, nome, regra_paridade, config) VALUES
       ('TERRA_FIRME', 'UPA Terra Firme', 'continua', $1),
       ('JURUNAS', 'UPA 24h Jurunas', 'dia_mes', $2)
     ON CONFLICT (id) DO NOTHING`,
    [CONFIG_TERRA_FIRME, CONFIG_JURUNAS]
  );
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS unidade text NOT NULL DEFAULT 'TERRA_FIRME'");
  await pool.query("ALTER TABLE escalas ADD COLUMN IF NOT EXISTS unidade text NOT NULL DEFAULT 'TERRA_FIRME'");
  await pool.query("ALTER TABLE gestores ADD COLUMN IF NOT EXISTS unidade text NOT NULL DEFAULT 'TERRA_FIRME'");
  // dados extras de cadastro pedidos pela Jurunas
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS matricula text");
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS supervisor text");
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS horario_proprio text");
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS ordem integer");
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS fim_experiencia date");
  await pool.query("ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS medida_disciplinar date");

  for (const u of ["TERRA_FIRME", "JURUNAS"]) {
    for (const [codigo, descricao, fundo, texto, conta, fixo] of LEGENDA_PADRAO) {
      await pool.query(
        `INSERT INTO legenda (unidade, codigo, descricao, cor_fundo, cor_texto, conta, fixo)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [u, codigo, descricao, fundo, texto, conta, fixo]
      );
    }
  }
  // feriados e setores iniciais só para a Jurunas, e só na primeira vez
  const { rows: jf } = await pool.query("SELECT 1 FROM feriados WHERE unidade = 'JURUNAS' LIMIT 1");
  if (!jf[0]) {
    for (const [dia, desc] of FERIADOS_BELEM) {
      await pool.query("INSERT INTO feriados (unidade, dia, descricao) VALUES ('JURUNAS',$1,$2) ON CONFLICT DO NOTHING", [dia, desc]);
    }
  }
  const { rows: js } = await pool.query("SELECT 1 FROM unidade_setores WHERE unidade = 'JURUNAS' LIMIT 1");
  if (!js[0]) {
    for (const s of SETORES_JURUNAS) {
      await pool.query("INSERT INTO unidade_setores (unidade, setor) VALUES ('JURUNAS',$1) ON CONFLICT DO NOTHING", [s]);
    }
  }
}

module.exports = { pool, initSchema };
