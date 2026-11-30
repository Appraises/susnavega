'use strict';

const { randomUUID } = require('node:crypto');

async function notificar(conexao, jornada, evento, detalhes) {
  const destinatarios = await conexao.query("SELECT id FROM usuarios WHERE (perfil = 'paciente' AND paciente_id = $1) OR perfil = 'profissional' OR (perfil = 'secretariado' AND $2)", [jornada.paciente_id, evento.type === 'referral']);
  for (const usuario of destinatarios.rows) {
    const aviso = { ...detalhes, id: randomUUID(), journeyId: jornada.id, patientId: jornada.paciente_id, at: evento.at };
    await conexao.query('INSERT INTO notificacoes (id,usuario_id,evento_id,dados) VALUES ($1,$2,$3,$4) ON CONFLICT(usuario_id,evento_id) DO NOTHING', [aviso.id, usuario.id, evento.id, aviso]);
  }
}

module.exports = { notificar };
