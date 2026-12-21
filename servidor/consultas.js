// Consultas de leitura do que cada perfil pode ver
'use strict';

const { exigir, permitir } = require('./validacao.js');
const modelo = require('../dist/model.js');

// Categorias e fragmentos SQL reutilizados nos indicadores agregados do painel de Gestão
const setores = ['Equipe hospitalar', 'Equipe APS', 'Laboratório', 'Especialista', 'Secretariado', 'Profissional de Saúde', 'Setor de exames', 'Cardiologia', 'Oftalmologia', 'Outros setores'];
const responsaveis = ['Paciente', 'Profissional de Saúde', 'Equipe hospitalar', 'Equipe APS', 'Secretariado', 'Sem responsável', 'Outros responsáveis'];
const situacoesJornada = ['Planejada', 'Ativa', 'Suspensa', 'Concluída'];
const situacoesEncaminhamento = ['Solicitado', 'Aguardando agendamento', 'Agendado', 'Realizado', 'Devolvido'];
const tiposJornada = ['Acompanhamento especializado', 'Exames e diagnóstico', 'Tratamento continuado'];
const situacoesEtapa = ['Aguardando', 'Agendado', 'Em andamento', 'Concluído', 'Pendente', 'Devolvido'];

function rotuloCategoria(expressao, categorias, outro) {
  return `CASE WHEN ${expressao} IN (${categorias.map((rotulo) => `'${rotulo}'`).join(', ')})
    THEN ${expressao} ELSE '${outro}' END`;
}

const setorDaEtapa = `CASE WHEN e.dados->>'owner' IN ('Setor de Cardiologia', 'Equipe de Cardiologia') THEN 'Cardiologia'
  ELSE ${rotuloCategoria("e.dados->>'owner'", setores, 'Outros setores')} END`;
const responsavelDaPendencia = rotuloCategoria("COALESCE(NULLIF(BTRIM(pendencia->>'owner'), ''), 'Sem responsável')", responsaveis, 'Outros responsáveis');
const jornadaMonitorada = "j.situacao IN ('Ativa', 'Planejada')";
const etapaIncompleta = "e.dados->>'status' <> 'Concluído'";
const pendenciaAberta = "pendencia->>'status' = 'Aberta'";
const pendenciaImpeditiva = "COALESCE(pendencia->>'blocking', 'true') <> 'false'";
const pendenciasDaEtapa = "jsonb_array_elements(COALESCE(e.dados->'pending', '[]'::jsonb)) AS pendencia";
const prazoDaPendencia = `CASE
  WHEN COALESCE(pendencia->>'dueDate', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN 'Sem prazo'
  WHEN pendencia->>'dueDate' < TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') THEN 'Vencidas'
  ELSE 'No prazo'
END`;
const tempoDesdeAtualizacao = `CASE
  WHEN NOT pg_input_is_valid(en.atualizado_em, 'timestamp with time zone') THEN 'Sem data válida'
  WHEN en.atualizado_em::timestamptz >= NOW() - INTERVAL '2 days' THEN 'Até 2 dias'
  WHEN en.atualizado_em::timestamptz >= NOW() - INTERVAL '7 days' THEN 'Mais de 2 a 7 dias'
  ELSE 'Mais de 7 dias'
END`;
const pendenciasDoHospital = `
  FROM etapas e JOIN jornadas j ON j.id = e.jornada_id
  CROSS JOIN LATERAL ${pendenciasDaEtapa}
  WHERE ${jornadaMonitorada} AND ${pendenciaAberta}
`;

// Busca pacientes por nome, CNS ou id — aceita paginação de 10 em 10 com LIMIT + 1 pra saber se tem próxima
async function buscarPacientes(conexao, usuario, busca = '', pagina) {
  permitir(usuario, 'profissional');
  const paginado = pagina !== undefined;
  const numero = paginado && typeof pagina === 'string' && /^\d{1,6}$/.test(pagina) ? Number(pagina) : 0;
  exigir(!paginado || numero > 0, 'Informe uma página válida.');
  const limite = paginado ? 10 : 30;
  const consulta = await conexao.query(
    'SELECT dados FROM pacientes WHERE nome ILIKE $1 OR cns LIKE $1 OR id ILIKE $1 ORDER BY nome, id LIMIT $2 OFFSET $3',
    [`%${String(busca).slice(0, 150)}%`, limite + Number(paginado), paginado ? (numero - 1) * limite : 0]
  );
  const pacientes = consulta.rows.slice(0, limite).map((linha) => linha.dados);
  return paginado ? { pacientes, pagina: numero, temProxima: consulta.rows.length > limite } : pacientes;
}

// Monta o snapshot completo do paciente com jornadas, etapas, encaminhamentos, histórico e próximo passo
// Resultados FHIR e vínculos de reúso só vão quando quem consulta é profissional
async function consultarEstado(conexao, usuario, pacienteId) {
  permitir(usuario, 'paciente', 'profissional');
  if (usuario.perfil === 'paciente') {
    // Se o id do paciente que estamos tentando buscar o estado, não for o mesmo do usuário, retornamos 403
    exigir(!pacienteId || pacienteId === usuario.paciente_id, 'Você só pode consultar sua própria jornada.', 403);
    pacienteId = usuario.paciente_id;
  }
  if (!pacienteId) pacienteId = (await conexao.query('SELECT id FROM pacientes ORDER BY id LIMIT 1')).rows[0]?.id;
  const cadastro = await conexao.query('SELECT dados FROM pacientes WHERE id=$1', [pacienteId]);
  exigir(cadastro.rowCount, 'Paciente não encontrado.', 404);
  const consulta = await conexao.query(
    `SELECT j.*, l.nome AS local_nome, l.link AS local_link,
       CASE WHEN j.situacao = 'Suspensa' THEN (
         SELECT h.dados->>'reason' FROM historico h
         WHERE h.jornada_id = j.id AND h.dados->>'type' = 'journey-situation' AND h.dados->>'to' = 'Suspensa'
         ORDER BY h.dados->>'at' DESC, h.id DESC LIMIT 1
       ) END AS motivo_suspensao
     FROM jornadas j LEFT JOIN locais l ON l.id = j.local_id
     WHERE j.paciente_id = $1 ORDER BY j.atualizada_em DESC, j.id`,
    [pacienteId]
  );
  const etapas = await conexao.query(
    `SELECT e.*, l.nome AS local_nome, l.link AS local_link
     FROM etapas e JOIN jornadas j ON j.id=e.jornada_id LEFT JOIN locais l ON l.id=e.local_id
     WHERE j.paciente_id=$1 ORDER BY e.ordem`, [pacienteId]
  );
  const encaminhamentos = await conexao.query(
    `SELECT en.*, j.titulo AS titulo_jornada, j.versao AS versao_jornada,
      p.nome AS nome_paciente, u.nome AS atualizado_por, e.dados->>'title' AS nome_etapa
     FROM encaminhamentos en
     JOIN jornadas j ON j.id = en.jornada_id
     JOIN pacientes p ON p.id = j.paciente_id
     JOIN usuarios u ON u.id = en.atualizado_por_id
     JOIN etapas e ON e.id = en.etapa_id AND e.jornada_id = en.jornada_id
     WHERE j.paciente_id = $1
     ORDER BY en.atualizado_em DESC, en.id`,
    [pacienteId]
  );
  const resultados = usuario.perfil === 'profissional' ? await conexao.query('SELECT dados FROM resultados WHERE paciente_id=$1 ORDER BY id', [pacienteId]) : { rows: [] };
  const reusos = usuario.perfil === 'profissional' ? await conexao.query(
    'SELECT r.etapa_id,r.dados FROM reusos r JOIN etapas e ON e.id=r.etapa_id JOIN jornadas j ON j.id=e.jornada_id WHERE j.paciente_id=$1', [pacienteId]
  ) : { rows: [] };
  const jornadas = consulta.rows.map((registro) => ({
    id: registro.id, patientId: registro.paciente_id, title: registro.titulo, type: registro.tipo,
    unit: registro.local_nome || registro.unidade, unitLink: registro.local_link || '',
    startDate: registro.inicio, objective: registro.objetivo, updatedAt: registro.atualizada_em,
    situation: { Planejada: 'Aguardando', Ativa: 'Em andamento', Suspensa: 'Suspensa', Concluída: 'Concluída' }[registro.situacao],
    situationReason: registro.motivo_suspensao,
    situacao: registro.situacao, versao: registro.versao,
    stages: etapas.rows.filter((etapa) => etapa.jornada_id === registro.id).map((etapa) => {
      const vinculos = reusos.rows.filter((item) => item.etapa_id === etapa.id).map((item) => item.dados);
      return {
        ...etapa.dados, location: etapa.local_nome || etapa.dados.location, locationLink: etapa.local_link || '',
        ...(vinculos.length ? { reusedResults: vinculos } : {})
      };
    })
  }));
  const historico = await conexao.query('SELECT h.dados FROM historico h JOIN jornadas j ON j.id=h.jornada_id WHERE j.paciente_id=$1 ORDER BY h.dados->>\'at\' DESC LIMIT 100', [pacienteId]);
  return {
    version: 3,
    patient: cadastro.rows[0].dados,
    journeys: jornadas.map((jornada) => ({
      ...jornada,
      nextStep: modelo.nextStep(jornada),
      stageAvailability: Object.fromEntries(jornada.stages.map((etapa) => [etapa.id, modelo.stageAvailability(jornada, etapa)]))
    })),
    events: historico.rows.map((linha) => linha.dados).filter((evento) => usuario.perfil === 'profissional' || evento.type !== 'result-reuse'),
    ...(usuario.perfil === 'profissional' ? { results: resultados.rows.map((linha) => linha.dados) } : {}),
    referrals: encaminhamentos.rows.map((registro) => {
      const etapa = etapas.rows.find((linha) => linha.id === registro.etapa_id);
      const pendencia = (etapa?.dados.pending || []).find((item) => item.id === `REF-${registro.id}` && item.status === 'Aberta');
      return {
        id: registro.id,
        patient: registro.nome_paciente,
        patientId: pacienteId,
        journey: registro.jornada_id,
        journeyTitle: registro.titulo_jornada,
        stageId: registro.etapa_id,
        stage: registro.nome_etapa,
        destination: registro.destino,
        date: registro.data,
        requestDate: registro.data_solicitacao,
        status: registro.situacao,
        reason: registro.motivo,
        owner: pendencia?.owner || '',
        nextAction: pendencia?.action || '',
        updatedBy: registro.atualizado_por,
        updatedAt: registro.atualizado_em,
        version: registro.versao,
        journeyVersion: registro.versao_jornada
      };
    })
  };
}

// Agrega totais de jornadas, encaminhamentos, pendências e gargalos pro painel de gestão (sem expor dado individual)
async function consultarIndicadores(conexao, usuario) {
  permitir(usuario, 'gestor');
  const pacientes = await conexao.query('SELECT COUNT(*)::int AS quantidade FROM pacientes');
  const jornadas = await conexao.query('SELECT situacao, COUNT(*)::int AS quantidade FROM jornadas GROUP BY situacao ORDER BY situacao');
  const encaminhamentos = await conexao.query('SELECT situacao, COUNT(*)::int AS quantidade FROM encaminhamentos GROUP BY situacao ORDER BY situacao');
  const pendencias = await conexao.query(`
    SELECT ${responsavelDaPendencia} AS situacao,
      COUNT(*)::int AS quantidade,
      COUNT(*) FILTER (WHERE ${prazoDaPendencia} = 'Vencidas')::int AS vencidas
    ${pendenciasDoHospital}
    GROUP BY 1 ORDER BY quantidade DESC, situacao
  `);
  const gargalos = await conexao.query(`
    SELECT ${setorDaEtapa} AS situacao, COUNT(*)::int AS quantidade
    FROM etapas e JOIN jornadas j ON j.id=e.jornada_id
    WHERE ${jornadaMonitorada} AND ${etapaIncompleta}
      AND EXISTS (SELECT 1 FROM ${pendenciasDaEtapa} WHERE ${pendenciaAberta} AND ${pendenciaImpeditiva})
    GROUP BY 1 ORDER BY quantidade DESC, situacao
  `);
  return {
    pacientes: pacientes.rows[0].quantidade,
    jornadas: jornadas.rows,
    encaminhamentos: encaminhamentos.rows,
    pendencias: pendencias.rows.map(({ situacao, quantidade }) => ({ situacao, quantidade })),
    pendenciasVencidas: pendencias.rows.filter(({ vencidas }) => vencidas > 0)
      .map(({ situacao, vencidas }) => ({ situacao, quantidade: vencidas })),
    gargalos: gargalos.rows
  };
}

function contarDimensoes(primeira, segunda, origem) {
  return `
    WITH registros AS (SELECT ${primeira} AS primeira, ${segunda} AS segunda ${origem})
    SELECT secao, situacao, COUNT(*)::int AS quantidade
    FROM registros
    CROSS JOIN LATERAL (VALUES (0, primeira), (1, segunda)) AS dimensao(secao, situacao)
    GROUP BY secao, situacao ORDER BY secao, quantidade DESC, situacao
  `;
}

const detalhes = {
  gargalos: {
    situacoes: setores,
    secoes: [['Quem precisa agir', 'pendências impeditivas'], ['Situação dos prazos', 'pendências impeditivas']],
    sql: contarDimensoes(responsavelDaPendencia, prazoDaPendencia, `
      ${pendenciasDoHospital} AND ${etapaIncompleta} AND ${pendenciaImpeditiva} AND ${setorDaEtapa} = $1
    `)
  },
  pendencias: {
    situacoes: responsaveis,
    secoes: [['Setores das etapas', 'pendências abertas'], ['Situação dos prazos', 'pendências abertas']],
    sql: contarDimensoes(setorDaEtapa, prazoDaPendencia, `
      ${pendenciasDoHospital} AND ${responsavelDaPendencia} = $1
    `)
  },
  encaminhamentos: {
    situacoes: situacoesEncaminhamento,
    secoes: [['Setores das etapas', 'encaminhamentos'], ['Tempo desde a última atualização', 'encaminhamentos']],
    sql: contarDimensoes(setorDaEtapa, tempoDesdeAtualizacao, `
      FROM encaminhamentos en JOIN etapas e ON e.id = en.etapa_id AND e.jornada_id = en.jornada_id
      WHERE en.situacao = $1
    `)
  },
  jornadas: {
    situacoes: situacoesJornada,
    secoes: [['Tipos de jornada', 'jornadas'], ['Situação das etapas', 'etapas']],
    sql: `
      SELECT 0 AS secao, ${rotuloCategoria('j.tipo', tiposJornada, 'Outros tipos')} AS situacao, COUNT(*)::int AS quantidade
      FROM jornadas j WHERE j.situacao = $1 GROUP BY 2
      UNION ALL
      SELECT 1, ${rotuloCategoria("e.dados->>'status'", situacoesEtapa, 'Outras situações')}, COUNT(*)::int
      FROM etapas e JOIN jornadas j ON j.id = e.jornada_id WHERE j.situacao = $1 GROUP BY 2
      ORDER BY secao, quantidade DESC, situacao
    `
  }
};

// Retorna os subgrupos agregados pro modal de detalhes quando o gestor clica numa categoria do gráfico
async function consultarDetalhesIndicador(conexao, usuario, grupo, situacao) {
  permitir(usuario, 'gestor');
  exigir(typeof grupo === 'string' && Object.hasOwn(detalhes, grupo), 'Selecione um grupo de indicadores válido.');
  const indicador = detalhes[grupo];
  exigir(indicador.situacoes.includes(situacao), 'Selecione uma categoria válida para este indicador.');
  const consulta = await conexao.query(indicador.sql, [situacao]);
  const secoes = indicador.secoes.map(([titulo, unidade]) => ({ titulo, unidade, linhas: [] }));
  for (const { secao, situacao: rotulo, quantidade } of consulta.rows) {
    secoes[secao].linhas.push({ situacao: rotulo, quantidade });
  }
  return { secoes };
}

module.exports = { buscarPacientes, consultarEstado, consultarIndicadores, consultarDetalhesIndicador };
