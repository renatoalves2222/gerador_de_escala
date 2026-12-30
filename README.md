# Escala UPA D'Água — Backend

API real (Node + Express + Postgres) para o sistema de gestão de escalas.
O banco Postgres já está provisionado no Railway, no projeto **escala-upa-dagua**.

## O que já existe
- `src/db.js` — conexão e schema (gestores, colaboradores, escalas, alocações, overrides)
- `src/regimes.js` — regras de cálculo do código do dia (12x36 par/ímpar, 12x48, administrativo)
- `src/importer.js` — leitor do export de RH, mapeado às colunas reais:
  `Chapa`, `Nome`, `Nome Funcão`, `Descrição Seção`, `Situação`, `Descrição do Horario`
- `src/server.js` — API REST (auth por JWT, colaboradores, importação, escalas, overrides)

## Como colocar no ar (Railway)

1. Crie um repositório no GitHub (pode ser privado) e suba este código:
   ```bash
   cd escala-upa-backend
   git init
   git add .
   git commit -m "backend inicial"
   git branch -M main
   git remote add origin https://github.com/SEU_USUARIO/escala-upa-backend.git
   git push -u origin main
   ```
2. Me avise o nome do repositório (`SEU_USUARIO/escala-upa-backend`) — eu conecto ele
   ao projeto Railway que já criei, defino as variáveis de ambiente (incluindo o
   `DATABASE_URL` do Postgres já provisionado) e disparo o primeiro deploy.
3. No primeiro boot, se as variáveis `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` estiverem
   definidas, o sistema cria automaticamente o primeiro gestor administrador — é com ele
   que você faz o primeiro login e cadastra os demais gestores pela API.

## Endpoints principais
- `POST /api/auth/login` `{email, senha}` → `{token}`
- `GET/POST /api/gestores`, `PATCH /api/gestores/:id` (só admin) → usuários: cadastrar, editar,
  trocar senha e bloquear (`ativo: false`); vale na hora, também para quem já está logado
- `POST /api/me/senha` `{atual, nova}` → cada pessoa troca a própria senha
- `GET  /api/colaboradores` (qualquer gestor autenticado — visualização total)
- `POST /api/colaboradores` (só nos seus setores)
- `PATCH /api/colaboradores/:id` (editar chapa, nome, setor, cargo, COREN, regime, situação, ou definir
  `grupo`/`ciclo_inicio`); na tela, botão **Editar** em cada linha de Colaboradores
- `POST /api/colaboradores/importar` (multipart, campo `arquivo`; só admin) — faz upsert
  por `Chapa`, então reenviar o arquivo atualiza quem já existe sem duplicar
- `POST /api/escalas` `{setor, inicio, responsavel, excluidos:[]}` → gera a escala do ciclo
- `PATCH /api/escalas/:id` `{nome, titulo, responsavel, incluir:[ids de colaboradores], remover:[ids de alocações], horarios:{id: "08:00–17:00"}}` → edita a escala
  gerada sem perder férias, dias mudados e ordem de quem continua; sem `nome`, ela leva o nome do responsável
- `GET  /api/escalas/:id/grade` → grade pronta (dias × colaboradores × código)
- `PUT  /api/escalas/:id/ordem` `{alocacoes:[ids]}` (ou `null` para a ordem padrão) → ordem de exibição na tela e no PDF;
  a próxima escala do setor repete a ordem da anterior (`src/ordem.js`)
- `PUT  /api/alocacoes/:id/dias` `{dias: {"YYYY-MM-DD": codigo|null}}` → muda vários dias de uma vez, com as mesmas permissões do `override`
- `PUT  /api/alocacoes/:id/override` `{dia, codigo}` → muda um dia da escala gerada (`codigo: null` volta ao
  automático). FE/FF: qualquer gestor do setor. Demais códigos (PD, PN, F): administrador ou usuário com
  `pode_editar_dias`, marcado em **Usuários**. Guarda quem mudou e quando

## Observação sobre a coluna "Situação"
`A` = ativo (entra na escala). Qualquer outro valor (ex: `P` = prorrogado/afastado) é
importado como `situacao = 'inativo'` e fica automaticamente fora de novas escalas,
mas o cadastro não é apagado — preserva o histórico de escalas já geradas com essa pessoa.

## Várias unidades (Terra Firme + Jurunas)
- Tabela `unidades` (`TERRA_FIRME`, `JURUNAS`). Colaboradores, escalas e gestores têm `unidade`;
  tudo que existia antes ficou como `TERRA_FIRME`.
- Admin troca a unidade no topo da tela; gestor comum vê só a própria unidade.
- Regra do 12x36 por unidade: `continua` (Terra Firme) ou `dia_mes` (Jurunas: ímpar trabalha 31 e 1).
- 12x48 por grupo A/B/C (serial da data, padrão Excel, mod 3) ou pela data do 1º plantão.
- Novas tabelas: `legenda` (códigos e cores), `feriados` (folga em feriado vira FF), `ocorrencias`
  (AT, FI, AB, FE… por período; a última lançada vence), `unidade_setores`.
- `GET /api/painel?inicio=YYYY-MM-21` → presença, cobertura diária, alertas e 16º plantão.

## Controle de Escala — UPAs Terra Firme e Jurunas (sistema principal, `/`)

Sistema único das duas unidades, conforme a especificação "Controle de Escala":

- Endereço: `https://<servidor>/` (também `/jurunas` e `/terra-firme`). Login com **CPF e senha** e escolha da unidade (UPA Terra Firme ou UPA Jurunas). Usuários na tabela `cde_usuarios` (perfil admin, gestor ou consulta; unidades que pode acessar). O administrador cadastra em **Usuários** com uma senha provisória, trocada pela pessoa no primeiro acesso. O acesso antigo por e-mail (tabela `gestores`) continua valendo para cadastrar os primeiros CPFs.
- Dados de cada unidade em `cde_docs` (coluna `unidade`; coleções `config`, `colaboradores`, `ocorrencias`, `trocas`) pelas rotas `/api/cde/*` (`src/cde.js`). Toda a regra de escala roda no navegador.
- Regra do 12x36 por unidade (Configurações): `dia_mes` (Jurunas: ímpar trabalha 31 e 1) ou `continua` (Terra Firme: alterna sem parar entre os meses; cada colaborador guarda uma `ancora`, um dia trabalhado). Códigos: PD/PN para todos, ou PD48/PN48, EXP e EXP4 (Terra Firme).
- Na primeira subida, `src/migrar-terra-firme.js` copia uma vez os dados da Terra Firme das tabelas antigas (colaboradores, ajustes das escalas, ocorrências, legenda, feriados). As tabelas antigas não mudam.
- A tela antiga continua em `/antigo` (caminho de volta).
- Fonte da página: `sistema/template.html` + `sistema/0*.js` + logos em `assets/`. Depois de mudar qualquer um, rode `node sistema/build.js` (gera `public/escala.html`, que vai no commit).
- O mesmo arquivo aberto direto do computador funciona em "modo arquivo local", com os dados no navegador.
