'use strict';

const { randomUUID } = require('node:crypto');
const { exigir, texto, dataValida, permitir } = require('./validacao.js');
const { carregarJornada, conferirVersao, exigirJornadaAberta, salvarEtapas } = require('./jornadas.js');

const TRANSICOES = {
  Solicitado: ['Aguardando agendamento', 'Devolvido'],
  'Aguardando agendamento': ['Agendado', 'Devolvido'],
  Agendado: ['Realizado', 'Devolvido'],
  Devolvido: ['Solicitado'],
  Realizado: []
};

const jornadaAberta = "j.situacao NOT IN ('Suspensa', 'Concluída')";
const etapaEncaminhavel = "e.dados->>'status' <> 'Concluído'";
const jornadaComEtapas = `${jornadaAberta} AND EXISTS (
  SELECT 1 FROM etapas e WHERE e.jornada_id = j.id AND ${etapaEncaminhavel}
)`;
const letrasAcentuadas = 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ';

function removerAcentos(valor) {
  return valor.normalize('NFD').replace(/\p{M}/gu, '');
}

async function listarEncaminhamentos(conexao, usuario) {
  permitir(usuario, 'secretariado');
  const consulta = await conexao.query(
    `SELECT en.id, en.jornada_id, j.titulo AS titulo_jornada, j.versao AS versao_jornada,
      en.etapa_id, e.dados->>'title' AS nome_etapa, p.id AS paciente_id, p.nome AS nome_paciente,
      en.destino, en.data, en.data_solicitacao, en.situacao, en.motivo, en.versao,
      u.nome AS atualizado_por, en.atualizado_em,
      e.dados->'pending' AS pendencias
     FROM encaminhamentos en
     JOIN jornadas j ON j.id = en.jornada_id
     JOIN pacientes p ON p.id = j.paciente_id
     JOIN etapas e ON e.id = en.etapa_id AND e.jornada_id = en.jornada_id
     JOIN usuarios u ON u.id = en.atualizado_por_id
     ORDER BY en.atualizado_em DESC, en.id`
  );
  return consulta.rows.map((registro) => formatarEncaminhamento(registro));
}

async function listarOpcoes(conexao, usuario) {
  permitir(usuario, 'secretariado');
  const consulta = await conexao.query(
    `SELECT p.id AS paciente_id, p.nome AS nome_paciente,
      j.id AS jornada_id, j.titulo AS titulo_jornada, j.versao AS versao_jornada,
      e.id AS etapa_id, e.dados->>'title' AS nome_etapa
     FROM pacientes p
     JOIN jornadas j ON j.paciente_id = p.id
     JOIN etapas e ON e.jornada_id = j.id
     WHERE ${jornadaAberta} AND ${etapaEncaminhavel}
     ORDER BY p.nome, j.atualizada_em DESC, e.ordem`
  );
  return consulta.rows.map((registro) => ({
    patientId: registro.paciente_id,
    patient: registro.nome_paciente,
    journeyId: registro.jornada_id,
    journey: registro.titulo_jornada,
    journeyVersion: registro.versao_jornada,
    stageId: registro.etapa_id,
    stage: registro.nome_etapa
  }));
}

async function buscarPacientesEncaminhamento(conexao, usuario, busca, pagina = 1) {
  permitir(usuario, 'secretariado');
  const limite = 8;
  exigir(Number.isSafeInteger(pagina) && pagina > 0 && pagina <= Number.MAX_SAFE_INTEGER / limite, 'Informe uma página válida.');
  const termo = texto(busca, 'busca', false, 150);
  const cpf = /^\d[\d.\s-]*$/.test(termo) ? termo.replace(/\D/g, '') : null;
  if (cpf && cpf.length > 11) return { pacientes: [], pagina, temProxima: false };
  const nome = cpf ? '' : removerAcentos(termo).toLowerCase();
  const consulta = await conexao.query(`
    SELECT p.id, p.nome FROM pacientes p
    WHERE CASE
      WHEN $1::text IS NOT NULL THEN p.cpf LIKE ($1 || '%')
      WHEN $2::text <> '' THEN STRPOS(LOWER(TRANSLATE(p.nome, $3, $4)), $2) > 0
      ELSE EXISTS (SELECT 1 FROM jornadas j WHERE j.paciente_id = p.id AND ${jornadaComEtapas})
    END
    ORDER BY p.nome, p.id LIMIT $5 OFFSET $6
  `, [cpf, nome, letrasAcentuadas, removerAcentos(letrasAcentuadas), limite + 1, (pagina - 1) * limite]);
  return { pacientes: consulta.rows.slice(0, limite), pagina, temProxima: consulta.rows.length > limite };
}

async function listarJornadasEncaminhamento(conexao, usuario, pacienteId) {
  permitir(usuario, 'secretariado');
  const consulta = await conexao.query(`
    SELECT j.id, j.titulo FROM jornadas j
    WHERE j.paciente_id = $1 AND ${jornadaComEtapas}
    ORDER BY j.atualizada_em DESC, j.id
  `, [pacienteId]);
  return { jornadas: consulta.rows };
}

async function listarEtapasEncaminhamento(conexao, usuario, pacienteId, jornadaId) {
  permitir(usuario, 'secretariado');
  const consulta = await conexao.query(`
    SELECT j.versao, e.id, e.dados->>'title' AS nome FROM jornadas j
    LEFT JOIN etapas e ON e.jornada_id = j.id AND ${etapaEncaminhavel}
    WHERE j.paciente_id = $1 AND j.id = $2 AND ${jornadaAberta}
    ORDER BY e.ordem, e.id
  `, [pacienteId, jornadaId]);
  const etapas = consulta.rows.filter(({ id }) => id !== null).map(({ id, nome }) => ({ id, nome }));
  return { etapas, versaoJornada: consulta.rows[0]?.versao ?? null };
}

function formatarEncaminhamento(registro) {
  const pendencias = Array.isArray(registro.pendencias) ? registro.pendencias : [];
  const pendencia = pendencias.find((item) => item.id === `REF-${registro.id}` && item.status === 'Aberta');
  return {
    id: registro.id,
    patientId: registro.paciente_id,
    patient: registro.nome_paciente,
    journey: registro.jornada_id,
    journeyTitle: registro.titulo_jornada,
    journeyVersion: registro.versao_jornada,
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
    version: registro.versao
  };
}

async function salvarEncaminhamento(conexao, usuario, dados, id = null) {
  permitir(usuario, 'secretariado');

  let registro;
  if (id) {
    const consulta = await conexao.query('SELECT * FROM encaminhamentos WHERE id = $1 FOR UPDATE', [id]);
    exigir(consulta.rowCount, 'Encaminhamento não encontrado.', 404);
    registro = consulta.rows[0];
  }

  const jornadaId = registro?.jornada_id || texto(dados.jornadaId, 'jornada', true, 80);
  const jornada = await carregarJornada(conexao, jornadaId, true);
  conferirVersao(jornada, dados.versao);
  exigirJornadaAberta(jornada);

  const etapaId = registro?.etapa_id || texto(dados.etapaId, 'etapa', true, 100);
  const etapa = jornada.etapas.find((item) => item.id === etapaId);
  exigir(etapa, 'A etapa não pertence à jornada informada.', 422);
  exigir(etapa.status !== 'Concluído', 'Não é possível encaminhar uma etapa concluída.', 409);

  const situacao = texto(dados.situacao, 'situação', true, 40);
  if (registro) {
    exigir(TRANSICOES[registro.situacao]?.includes(situacao), 'Transição de encaminhamento não permitida.', 409);
  } else {
    exigir(situacao === 'Solicitado', 'Um novo encaminhamento começa como Solicitado.');
  }

  const motivo = texto(dados.motivo, 'motivo da devolução', situacao === 'Devolvido', 1000);
  const destino = registro?.destino || texto(dados.destino, 'destino interno', true, 150);
  const data = registro?.data || dataValida(dados.data);
  // DEC08: a data da solicitação é própria do encaminhamento; sem informação, vale o dia do cadastro.
  const dataSolicitacao = registro?.data_solicitacao
    || dataValida(dados.dataSolicitacao || new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }));
  const protocolo = registro?.id || `ENC-${randomUUID().slice(0, 8).toUpperCase()}`;
  const agora = new Date().toISOString();

  if (registro) {
    await conexao.query(
      `UPDATE encaminhamentos
       SET situacao = $1, motivo = $2, atualizado_por_id = $3, atualizado_em = $4, versao = versao + 1
       WHERE id = $5`,
      [situacao, situacao === 'Devolvido' ? motivo : '', usuario.id, agora, protocolo]
    );
  } else {
    await conexao.query(
      `INSERT INTO encaminhamentos
      (id,jornada_id,etapa_id,destino,data,data_solicitacao,situacao,motivo,criado_por_id,atualizado_por_id,criado_em,atualizado_em,versao)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'',$8,$8,$9,$9,1)`,
      [protocolo, jornada.id, etapa.id, destino, data, dataSolicitacao, situacao, usuario.id, agora]
    );
  }

  const pendenciaId = `REF-${protocolo}`;
  let pendencia = etapa.pending.find((item) => item.id === pendenciaId);
  if (situacao === 'Devolvido') {
    if (!pendencia) {
      pendencia = { id: pendenciaId, createdAt: agora };
      etapa.pending.push(pendencia);
    }
    Object.assign(pendencia, {
      status: 'Aberta',
      blocking: true,
      reason: motivo,
      action: 'O Secretariado deve conferir e reenviar o documento do encaminhamento.',
      owner: 'Secretariado'
    });
  } else if (registro?.situacao === 'Devolvido' && pendencia?.status === 'Aberta') {
    pendencia.status = 'Resolvida';
    pendencia.resolvedAt = agora;
  }

  const evento = {
    type: 'referral',
    stageId: etapa.id,
    protocol: protocolo,
    requestDate: dataSolicitacao,
    from: registro?.situacao || null,
    to: situacao,
    reason: situacao === 'Devolvido' ? motivo : ''
  };
  const aviso = {
    stageId: etapa.id,
    referralId: protocolo,
    title: `Encaminhamento ${situacao.toLowerCase()}`,
    reason: evento.reason,
    action: situacao === 'Devolvido' ? pendencia.action : 'Confira a situação do encaminhamento.',
    owner: 'Secretariado'
  };
  await salvarEtapas(conexao, jornada, usuario, `${protocolo} · ${situacao}`, evento, aviso);

  return {
    id: protocolo,
    jornadaId: jornada.id,
    etapaId: etapa.id,
    version: (registro?.versao || 0) + 1,
    journeyVersion: jornada.versao + 1
  };
}

module.exports = {
  listarEncaminhamentos, listarOpcoes, buscarPacientesEncaminhamento, listarJornadasEncaminhamento,
  listarEtapasEncaminhamento, salvarEncaminhamento, TRANSICOES
};
