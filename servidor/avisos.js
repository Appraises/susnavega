// Cuida da criação, listagem e leitura individual dos avisos (notificações)
'use strict';

const { randomUUID } = require('node:crypto');

// Gera um aviso individual pra cada destinatário da jornada (sem avisar quem disparou a ação)
// Pro Secretariado a gente tira motivo clínico quando não é encaminhamento e evita duplicata no banco
async function notificar(conexao, jornada, evento, detalhes) {
  const contexto = await conexao.query(
    `SELECT p.nome AS paciente, e.dados->>'title' AS etapa
     FROM pacientes p
     LEFT JOIN etapas e ON e.jornada_id=$2 AND e.id=$3
     WHERE p.id=$1`,
    [jornada.paciente_id, jornada.id, detalhes.stageId]
  );
  const dadosAviso = {
    ...detalhes,
    patientName: contexto.rows[0]?.paciente || '',
    journeyTitle: jornada.titulo,
    stageTitle: contexto.rows[0]?.etapa || '',
    actor: evento.actor
  };
  const avisarSecretariado = evento.type === 'referral' || detalhes.owner === 'Secretariado' || detalhes.previousOwner === 'Secretariado' || detalhes.stageOwner === 'Secretariado';
  const destinatarios = await conexao.query(
    `SELECT id, perfil FROM usuarios
     WHERE id <> $3 AND (
       (perfil = 'paciente' AND paciente_id = $1)
       OR perfil = 'profissional'
       OR (perfil = 'secretariado' AND $2)
     )`,
    [jornada.paciente_id, avisarSecretariado, evento.actorId]
  );
  for (const usuario of destinatarios.rows) {
    const base = usuario.perfil === 'secretariado' && evento.type !== 'referral'
      ? { ...dadosAviso, reason: '', action: 'Conferir pendência atribuída ao Secretariado.' }
      : dadosAviso;
    const aviso = { ...base, id: randomUUID(), journeyId: jornada.id, patientId: jornada.paciente_id, at: evento.at };
    await conexao.query('INSERT INTO notificacoes (id,usuario_id,evento_id,dados) VALUES ($1,$2,$3,$4) ON CONFLICT(usuario_id,evento_id) DO NOTHING', [aviso.id, usuario.id, evento.id, aviso]);
  }
}

// Puxa até os 100 avisos mais recentes do usuário logado
async function listarAvisos(conexao, usuario) {
  const consulta = await conexao.query(
    `SELECT dados, lida_em FROM notificacoes WHERE usuario_id=$1 ORDER BY dados->>'at' DESC, id LIMIT 100`,
    [usuario.id]
  );
  return consulta.rows.map((linha) => ({ ...linha.dados, readAt: linha.lida_em }));
}

// Marca como lido preservando a primeira data de leitura (COALESCE) e só pro dono do aviso
async function marcarAvisoComoLido(conexao, usuario, id) {
  const consulta = await conexao.query(
    'UPDATE notificacoes SET lida_em=COALESCE(lida_em,$1) WHERE id=$2 AND usuario_id=$3 RETURNING lida_em',
    [new Date().toISOString(), id, usuario.id]
  );
  return consulta.rows[0];
}

module.exports = { notificar, listarAvisos, marcarAvisoComoLido };
