// Importação de resultados sintéticos (FHIR) e confirmação de reúso
'use strict';

const { exigir, texto, dataValida, permitir } = require('./validacao.js');
const { registrarEvento, carregarJornada, conferirVersao, exigirJornadaAberta, salvarEtapas } = require('./jornadas.js');

// Só aceita o recorte sintético com um Patient e uma Observation do mesmo paciente
// Salva o resultado separado da jornada pra exigir confirmação depois
async function importarResultado(conexao, usuario, dados) {
  permitir(usuario, 'profissional');
  const pacote = dados.bundle;
  exigir(pacote?.resourceType === 'Bundle' && pacote.type === 'collection' && Array.isArray(pacote.entry), 'Informe um Bundle collection com Patient e Observation.');
  exigir(pacote.entry.length === 2, 'Envie exatamente um recurso Patient e um recurso Observation.');
  const paciente = pacote.entry.find((entrada) => entrada?.resource?.resourceType === 'Patient')?.resource;
  const observacao = pacote.entry.find((entrada) => entrada?.resource?.resourceType === 'Observation')?.resource;
  exigir(paciente?.id && observacao?.subject?.reference === `Patient/${paciente.id}`, 'Paciente e referência do resultado devem corresponder.');
  exigir(paciente.id === dados.pacienteId, 'O resultado deve ser do paciente selecionado.');
  const cadastro = await conexao.query('SELECT id FROM pacientes WHERE id = $1', [paciente.id]);
  exigir(cadastro.rowCount, 'Paciente não cadastrado.', 404);
  exigir(observacao.status === 'final', 'A Observation deve estar finalizada.');
  const id = texto(observacao.id, 'identificador do resultado', true, 64);
  exigir(/^[A-Za-z0-9.-]{1,64}$/.test(id), 'Identificador FHIR inválido.');
  const dataCompleta = texto(observacao.effectiveDateTime, 'data', true, 50);
  exigir(/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(dataCompleta), 'Data FHIR inválida.');
  const data = dataValida(dataCompleta.slice(0, 10));
  exigir(dataCompleta.length === 10 || !Number.isNaN(Date.parse(dataCompleta)), 'Data e horário FHIR inválidos.');
  const resultado = { id, patientId: paciente.id, type: texto(observacao.code?.text, 'tipo do exame'), date: data, content: texto(observacao.valueString, 'conteúdo'), origin: 'Bundle FHIR sintético importado' };
  const inserido = await conexao.query('INSERT INTO resultados VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [id, paciente.id, resultado]);
  exigir(inserido.rowCount, 'Este identificador já foi importado.', 409);
  await registrarEvento(conexao, null, usuario, 'Resultado sintético importado', { resultId: id, patientId: paciente.id });
  return resultado;
}

// Só vincula o resultado depois que o profissional confirmar
// Tem que ser do mesmo paciente e não conclui a etapa sozinho
async function confirmarReuso(conexao, usuario, jornadaId, etapaId, dados) {
  permitir(usuario, 'profissional');
  const jornada = await carregarJornada(conexao, jornadaId, true);
  conferirVersao(jornada, dados.versao);
  exigirJornadaAberta(jornada);
  const etapa = jornada.etapas.find((item) => item.id === etapaId);
  exigir(etapa, 'Etapa não encontrada.', 404);
  const consulta = await conexao.query('SELECT * FROM resultados WHERE id = $1', [dados.resultadoId]);
  const resultado = consulta.rows[0];
  exigir(resultado && resultado.paciente_id === jornada.paciente_id, 'O resultado deve ser do mesmo paciente da jornada.');
  exigir(dados.confirmado === true, 'Confirme a avaliação dos dados do resultado.');
  const motivo = texto(dados.motivo, 'justificativa da associação');
  const vinculo = { resultId: resultado.id, patientId: jornada.paciente_id, journeyId: jornadaId, stageId: etapaId, type: resultado.dados.type, date: resultado.dados.date, origin: resultado.dados.origin, reason: motivo, actor: usuario.nome, at: new Date().toISOString() };
  const inserido = await conexao.query('INSERT INTO reusos VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING etapa_id', [etapaId, resultado.id, vinculo]);
  exigir(inserido.rowCount, 'Este resultado já foi associado à etapa.', 409);
  return salvarEtapas(conexao, jornada, usuario, `Reúso confirmado · ${resultado.id}`, { type: 'result-reuse', stageId: etapaId, resultId: resultado.id, reason: motivo });
}

module.exports = { importarResultado, confirmarReuso };
