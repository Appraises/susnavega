'use strict';

const { exigir, texto, dataValida, permitir } = require('./validacao.js');
const { registrarEvento } = require('./jornadas.js');

async function importarResultado(conexao, usuario, dados) {
  permitir(usuario, 'profissional');
  const pacote = dados.bundle;
  exigir(pacote?.resourceType === 'Bundle' && pacote.type === 'collection' && Array.isArray(pacote.entry), 'Informe um Bundle collection com Patient e Observation.');
  exigir(pacote.entry.length === 2, 'Este recorte recebe exatamente um Patient e uma Observation.');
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

module.exports = { importarResultado };
