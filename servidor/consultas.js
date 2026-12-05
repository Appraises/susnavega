'use strict';

const { exigir, permitir } = require('./validacao.js');
const modelo = require('../dist/model.js');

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

async function consultarEstado(conexao, usuario, pacienteId) {
  permitir(usuario, 'paciente', 'profissional');
  if (usuario.perfil === 'paciente') {
    exigir(!pacienteId || pacienteId === usuario.paciente_id, 'Você só pode consultar sua própria jornada.', 403);
    pacienteId = usuario.paciente_id;
  }
  if (!pacienteId) pacienteId = (await conexao.query('SELECT id FROM pacientes ORDER BY id LIMIT 1')).rows[0]?.id;
  const cadastro = await conexao.query('SELECT dados FROM pacientes WHERE id=$1', [pacienteId]);
  exigir(cadastro.rowCount, 'Paciente não encontrado.', 404);
  const consulta = await conexao.query(
    `SELECT j.*,
       CASE WHEN j.situacao = 'Suspensa' THEN (
         SELECT h.dados->>'reason' FROM historico h
         WHERE h.jornada_id = j.id AND h.dados->>'type' = 'journey-situation' AND h.dados->>'to' = 'Suspensa'
         ORDER BY h.dados->>'at' DESC, h.id DESC LIMIT 1
       ) END AS motivo_suspensao
     FROM jornadas j WHERE j.paciente_id = $1 ORDER BY j.atualizada_em DESC, j.id`,
    [pacienteId]
  );
  const etapas = await conexao.query('SELECT e.* FROM etapas e JOIN jornadas j ON j.id=e.jornada_id WHERE j.paciente_id=$1 ORDER BY e.ordem', [pacienteId]);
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
    unit: registro.unidade, startDate: registro.inicio, objective: registro.objetivo, updatedAt: registro.atualizada_em,
    situation: { Planejada: 'Aguardando', Ativa: 'Em andamento', Suspensa: 'Suspensa', Concluída: 'Concluída' }[registro.situacao],
    situationReason: registro.motivo_suspensao,
    situacao: registro.situacao, versao: registro.versao,
    stages: etapas.rows.filter((etapa) => etapa.jornada_id === registro.id).map((etapa) => {
      const vinculos = reusos.rows.filter((item) => item.etapa_id === etapa.id).map((item) => item.dados);
      return vinculos.length ? { ...etapa.dados, reusedResults: vinculos } : etapa.dados;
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

async function consultarIndicadores(conexao, usuario) {
  permitir(usuario, 'gestor');
  const jornadas = await conexao.query('SELECT situacao, COUNT(*)::int AS quantidade FROM jornadas GROUP BY situacao ORDER BY situacao');
  const encaminhamentos = await conexao.query('SELECT situacao, COUNT(*)::int AS quantidade FROM encaminhamentos GROUP BY situacao ORDER BY situacao');
  const pendencias = await conexao.query(`
    SELECT pendencia->>'owner' AS situacao, COUNT(*)::int AS quantidade
    FROM etapas e JOIN jornadas j ON j.id=e.jornada_id
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(e.dados->'pending', '[]'::jsonb)) AS pendencia
    WHERE j.situacao IN ('Ativa', 'Planejada') AND pendencia->>'status'='Aberta'
    GROUP BY 1 ORDER BY quantidade DESC, situacao
  `);
  const gargalos = await conexao.query(`
    SELECT CASE WHEN e.dados->>'owner' IN ('Equipe hospitalar', 'Equipe APS', 'Laboratório', 'Especialista', 'Secretariado', 'Profissional de Saúde', 'Setor de exames')
      THEN e.dados->>'owner' ELSE 'Outros setores' END AS situacao, COUNT(*)::int AS quantidade
    FROM etapas e JOIN jornadas j ON j.id=e.jornada_id
    WHERE j.situacao IN ('Ativa', 'Planejada') AND e.dados->>'status'<>'Concluído'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(e.dados->'pending', '[]'::jsonb)) AS pendencia
        WHERE pendencia->>'status'='Aberta' AND COALESCE(pendencia->>'blocking', 'true')<>'false')
    GROUP BY 1 ORDER BY quantidade DESC, situacao
  `);
  return { jornadas: jornadas.rows, encaminhamentos: encaminhamentos.rows, pendencias: pendencias.rows, gargalos: gargalos.rows };
}

module.exports = { buscarPacientes, consultarEstado, consultarIndicadores };
