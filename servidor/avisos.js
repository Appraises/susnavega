'use strict';

const { randomUUID } = require('node:crypto');

async function notificar(conexao, jornada, evento, detalhes) {
  const destinatarios = await conexao.query("SELECT id FROM usuarios WHERE id <> $3 AND ((perfil = 'paciente' AND paciente_id = $1) OR perfil = 'profissional' OR (perfil = 'secretariado' AND $2))", [jornada.paciente_id, evento.type === 'referral', evento.actorId]);
  for (const usuario of destinatarios.rows) {
    const aviso = { ...detalhes, id: randomUUID(), journeyId: jornada.id, patientId: jornada.paciente_id, at: evento.at };
    await conexao.query('INSERT INTO notificacoes (id,usuario_id,evento_id,dados) VALUES ($1,$2,$3,$4) ON CONFLICT(usuario_id,evento_id) DO NOTHING', [aviso.id, usuario.id, evento.id, aviso]);
  }
}

async function listarAvisos(conexao, usuario) {
  const consulta = await conexao.query(
    `SELECT dados, lida_em FROM notificacoes WHERE usuario_id=$1 ORDER BY dados->>'at' DESC, id LIMIT 100`,
    [usuario.id]
  );
  return consulta.rows.map((linha) => ({ ...linha.dados, readAt: linha.lida_em }));
}

async function marcarAvisoComoLido(conexao, usuario, id) {
  const consulta = await conexao.query(
    'UPDATE notificacoes SET lida_em=COALESCE(lida_em,$1) WHERE id=$2 AND usuario_id=$3 RETURNING lida_em',
    [new Date().toISOString(), id, usuario.id]
  );
  return consulta.rows[0];
}

module.exports = { notificar, listarAvisos, marcarAvisoComoLido };
