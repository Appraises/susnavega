// Regras pra criar jornada, atualizar etapa e trocar a situação dela
'use strict';

const { randomUUID } = require('node:crypto');
const { notificar } = require('./avisos.js');
const { exigir, texto, dataValida, permitir } = require('./validacao.js');
const { unidadeDaJornada } = require('./locais.js');
const modelo = require('../dist/model.js');

const SITUACOES_ETAPA = ['Aguardando', 'Agendado', 'Em andamento', 'Concluído', 'Pendente', 'Devolvido'];

// Puxa a jornada com as etapas e opcionalmente trava a linha no banco (FOR UPDATE)
async function carregarJornada(conexao, id, bloquear = false) {
  const consulta = await conexao.query(`SELECT * FROM jornadas WHERE id = $1${bloquear ? ' FOR UPDATE' : ''}`, [id]);
  exigir(consulta.rowCount, 'Jornada não encontrada.', 404);
  const registro = consulta.rows[0];
  const etapas = await conexao.query('SELECT dados FROM etapas WHERE jornada_id = $1 ORDER BY ordem', [id]);
  return { ...registro, etapas: etapas.rows.map((linha) => linha.dados) };
}

// Barra edição feita em cima de uma versão antiga da jornada (409)
function conferirVersao(jornada, versao) {
  exigir(Number.isInteger(versao), 'Informe a versão da jornada.');
  exigir(jornada.versao === versao, 'Outra pessoa atualizou esta jornada. Confira os dados atualizados antes de salvar novamente.', 409);
}

// Não deixa alterar nada se a jornada tá suspensa ou concluída
function exigirJornadaAberta(jornada) {
  exigir(!['Suspensa', 'Concluída'].includes(jornada.situacao), 'Reabra a jornada antes de alterar seus registros.', 409);
}

// Filtra só as pendências que ainda estão abertas
function pendenciasAbertas(etapa) {
  return (etapa.pending || []).filter((pendencia) => pendencia.status === 'Aberta');
}

function exigirAusenciaDeImpedimento(etapas) {
  const etapa = etapas[0];
  if (!etapa) return;
  const orientacao = modelo.blockingPendings(etapa).some((pendencia) => String(pendencia.id || '').startsWith('REF-'))
    ? 'O Secretariado precisa tratar a pendência do encaminhamento.'
    : 'Resolva a pendência ou desmarque o impedimento e confirme que reconhece os riscos antes de avançar.';
  exigir(false, `Pendência impeditiva na etapa “${etapa.title}”. ${orientacao}`);
}

// Confere se cada pré-requisito aponta pra uma etapa válida da jornada
// Se achar ciclo, recusa na hora porque a jornada nunca teria fim
function validarDependencias(etapas) {
  const visitando = new Set();
  const visitadas = new Set();
  function visitar(etapa) {
    exigir(!visitando.has(etapa.id), 'As dependências não podem formar ciclos.');
    if (visitadas.has(etapa.id)) return;
    visitando.add(etapa.id);
    for (const id of etapa.dependsOn) {
      const anterior = etapas.find((item) => item.id === id);
      exigir(anterior && anterior.id !== etapa.id, 'Os pré-requisitos devem ser outras etapas da mesma jornada.');
      visitar(anterior);
    }
    visitando.delete(etapa.id);
    visitadas.add(etapa.id);
  }
  etapas.forEach(visitar);
}

// Grava no histórico quem fez, quando fez e o detalhe da mudança
async function registrarEvento(conexao, jornada, usuario, titulo, detalhes = {}) {
  const evento = { id: randomUUID(), journeyId: jornada?.id || null, title: titulo, actor: usuario.nome, actorId: usuario.id, at: new Date().toISOString(), ...detalhes };
  await conexao.query('INSERT INTO historico VALUES ($1,$2,$3)', [evento.id, evento.journeyId, evento]);
  return evento;
}

// Salva etapas, sobe a versão, grava histórico e gera avisos se tiver
async function salvarEtapas(conexao, jornada, usuario, titulo, detalhes = {}, aviso = null) {
  for (const etapa of jornada.etapas) {
    await conexao.query('UPDATE etapas SET dados = $1 WHERE id = $2 AND jornada_id = $3', [etapa, etapa.id, jornada.id]);
  }
  await conexao.query('UPDATE jornadas SET situacao = $1, versao = versao + 1, atualizada_em = $2 WHERE id = $3', [jornada.situacao, new Date().toISOString(), jornada.id]);
  const evento = await registrarEvento(conexao, jornada, usuario, titulo, detalhes);
  if (aviso) await notificar(conexao, jornada, evento, aviso);
  return jornada.id;
}

// Valida o payload e cria a jornada já com as etapas iniciais e seus pré-requisitos
async function criarJornada(conexao, usuario, dados) {
  permitir(usuario, 'profissional');
  const paciente = await conexao.query('SELECT id FROM pacientes WHERE id = $1', [dados.pacienteId]);
  exigir(paciente.rowCount, 'Paciente não encontrado.', 404);
  const titulo = texto(dados.titulo, 'nome da jornada', true, 150);
  const tipo = texto(dados.tipo, 'tipo', true, 100);
  const local = await unidadeDaJornada(conexao, dados);
  const unidade = local.nome;
  const inicio = dataValida(dados.inicio);
  const objetivo = texto(dados.objetivo, 'objetivo');
  exigir(Array.isArray(dados.etapas) && dados.etapas.length >= 1 && dados.etapas.length <= 6, 'Defina de 1 a 6 etapas.');
  const id = `JN-${randomUUID().slice(0, 8).toUpperCase()}`;
  for (const entrada of dados.etapas) {
    exigir(entrada && typeof entrada === 'object', 'Informe os dados de cada etapa.');
    exigir(entrada.preRequisitos === undefined || Array.isArray(entrada.preRequisitos), 'Os pré-requisitos devem ser uma lista.');
  }
  const etapas = dados.etapas.map((entrada, ordem) => ({
    id: `${id}-S${ordem + 1}`, title: texto(entrada.nome, 'nome da etapa', true, 150),
    owner: texto(entrada.responsavel, 'responsável', true, 150), status: 'Aguardando', date: '',
    location: unidade, summary: '', observation: '', pending: [],
    dependsOn: (entrada.preRequisitos ?? (ordem ? [ordem - 1] : [])).map((indice) => {
      exigir(Number.isInteger(indice) && indice >= 0 && indice < dados.etapas.length, 'Pré-requisito inválido.');
      return `${id}-S${indice + 1}`;
    })
  }));
  validarDependencias(etapas);
  await conexao.query(
    'INSERT INTO jornadas (id,paciente_id,titulo,tipo,unidade,inicio,objetivo,situacao,atualizada_em,local_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [id, dados.pacienteId, titulo, tipo, unidade, inicio, objetivo, 'Planejada', new Date().toISOString(), local.id]
  );
  for (const [ordem, etapa] of etapas.entries()) {
    await conexao.query('INSERT INTO etapas (id,jornada_id,ordem,dados,local_id) VALUES ($1,$2,$3,$4,$5)', [etapa.id, id, ordem, etapa, local.id]);
  }
  await registrarEvento(conexao, { id }, usuario, 'Jornada criada', { to: 'Planejada' });
  return id;
}

// Atualiza etapa e resolve/edita/cria pendência; antes de avançar checa pré-requisitos e bloqueios
async function atualizarEtapa(conexao, usuario, jornadaId, etapaId, dados) {
  permitir(usuario, 'profissional');
  const jornada = await carregarJornada(conexao, jornadaId, true);
  conferirVersao(jornada, dados.versao);
  exigirJornadaAberta(jornada);
  const etapa = jornada.etapas.find((item) => item.id === etapaId);
  exigir(etapa, 'Etapa não encontrada.', 404);
  const anterior = structuredClone(etapa);
  exigir(SITUACOES_ETAPA.includes(dados.situacao), 'Situação de etapa inválida.');
  exigir(etapa.status !== 'Concluído' || dados.situacao === 'Concluído', 'Uma etapa concluída deve preservar seu estado.');
  const responsavel = texto(dados.responsavel, 'responsável', true, 150);
  const data = dataValida(dados.data, false);
  const observacao = texto(dados.observacao, 'observação', false);
  let aviso = null;
  let tituloEvento = 'Etapa atualizada';
  let reconheceuRisco = false;
  exigir(!(dados.resolverPendencia && (dados.pendencia || dados.pendenciaId)), 'Resolva ou atualize a pendência em uma operação por vez.');
  if (dados.resolverPendencia) {
    const pendenciasResolvidas = pendenciasAbertas(etapa);
    for (const pendencia of pendenciasResolvidas) {
      exigir(!String(pendencia.id || '').startsWith('REF-'), 'A pendência do encaminhamento deve ser resolvida pelo Secretariado.', 403);
      pendencia.status = 'Resolvida';
      pendencia.resolvedAt = new Date().toISOString();
    }
    if (pendenciasResolvidas.length) {
      const pendencia = pendenciasResolvidas[0];
      tituloEvento = 'Pendência resolvida';
      aviso = {
        ...pendencia, stageId: etapa.id, stageOwner: etapa.owner,
        title: tituloEvento,
        reason: pendenciasResolvidas.map((item) => item.reason).join(' · '),
        action: pendenciasResolvidas.map((item) => item.action).join(' · '),
        owner: [...new Set(pendenciasResolvidas.map((item) => item.owner))].join(', ')
      };
    }
  }
  if (dados.pendenciaId) {
    const pendencia = etapa.pending.find((item) => item.id === dados.pendenciaId && item.status === 'Aberta');
    exigir(pendencia, 'Pendência aberta não encontrada.', 404);
    exigir(!String(pendencia.id).startsWith('REF-'), 'Pendências administrativas de encaminhamento devem ser atualizadas pelo Secretariado.', 409);
    const entrada = dados.pendencia;
    exigir(entrada && typeof entrada === 'object', 'Informe os dados da pendência.');
    const responsavelAnterior = pendencia.owner;
    const responsavelPendencia = texto(entrada.responsavel, 'responsável pela pendência');
    exigir(['Paciente', 'Profissional de Saúde', 'Equipe hospitalar', 'Equipe APS', 'Secretariado'].includes(responsavelPendencia), 'Responsável pela pendência inválido.');
    if (pendencia.blocking !== false && entrada.bloqueante === false) {
      exigir(dados.reconheceuRisco === true, `Confirme que reconhece os riscos de retirar o impedimento na etapa “${etapa.title}”.`);
      reconheceuRisco = true;
    }
    Object.assign(pendencia, {
      reason: texto(entrada.motivo, 'motivo'), action: texto(entrada.acao, 'ação necessária'),
      owner: responsavelPendencia, dueDate: dataValida(entrada.prazo, false), blocking: entrada.bloqueante !== false,
      updatedAt: new Date().toISOString()
    });
    tituloEvento = 'Pendência atualizada';
    aviso = { ...pendencia, stageId: etapa.id, stageOwner: responsavel, previousOwner: responsavelAnterior, title: tituloEvento };
  } else if (dados.pendencia) {
    const entrada = dados.pendencia;
    const pendencia = {
      id: randomUUID(), status: 'Aberta', reason: texto(entrada.motivo, 'motivo'),
      action: texto(entrada.acao, 'ação necessária'), owner: texto(entrada.responsavel, 'responsável pela pendência', true, 150),
      dueDate: dataValida(entrada.prazo, false), blocking: entrada.bloqueante !== false, createdAt: new Date().toISOString()
    };
    exigir(['Paciente', 'Profissional de Saúde', 'Equipe hospitalar', 'Equipe APS', 'Secretariado'].includes(pendencia.owner), 'Responsável pela pendência inválido.');
    etapa.pending.push(pendencia);
    tituloEvento = 'Pendência registrada';
    aviso = { ...pendencia, stageId: etapa.id, stageOwner: responsavel, title: tituloEvento };
  }
  if (modelo.requiresStageClearance(etapa, dados.situacao)) {
    exigirAusenciaDeImpedimento(modelo.stageBlockers({ stages: jornada.etapas }, etapa));
  }
  if (['Em andamento', 'Concluído'].includes(dados.situacao)) {
    const requisitos = modelo.stagePrerequisiteIds(jornada.etapas, etapa);
    exigir(requisitos.every((id) => jornada.etapas.find((item) => item.id === id)?.status === 'Concluído'), 'Conclua os pré-requisitos desta etapa.');
  }
  if (['Pendente', 'Devolvido'].includes(dados.situacao)) exigir(pendenciasAbertas(etapa).length, 'Informe motivo, ação e responsável pela pendência.');
  Object.assign(etapa, { status: dados.situacao, owner: responsavel, date: data, observation: observacao, updatedAt: new Date().toISOString() });
  if (jornada.situacao === 'Planejada' && ['Em andamento', 'Concluído'].includes(etapa.status)) jornada.situacao = 'Ativa';
  if (dados.resolverPendencia) tituloEvento = 'Pendência resolvida';
  const detalhes = { stageId: etapa.id, before: anterior, after: etapa };
  if (reconheceuRisco) detalhes.reconheceuRisco = true;
  return salvarEtapas(conexao, jornada, usuario, tituloEvento, detalhes, aviso);
}

// Só aceita transições válidas pra situação atual; pra concluir exige tudo pronto e sem pendência bloqueante
async function alterarSituacao(conexao, usuario, id, dados) {
  permitir(usuario, 'profissional');
  const jornada = await carregarJornada(conexao, id, true);
  conferirVersao(jornada, dados.versao);
  const anterior = jornada.situacao;
  const exigeMotivo = ['suspender', 'reabrir'].includes(dados.acao);
  const motivo = texto(dados.motivo, 'motivo', exigeMotivo, 500);
  if (dados.acao === 'suspender') {
    exigir(anterior === 'Ativa', 'Somente uma jornada ativa pode ser suspensa.', 409);
    jornada.situacao = 'Suspensa';
  } else if (dados.acao === 'reabrir') {
    exigir(['Suspensa', 'Concluída'].includes(anterior), 'Esta jornada não pode ser reaberta.', 409);
    jornada.situacao = 'Ativa';
  } else if (dados.acao === 'concluir') {
    exigir(anterior === 'Ativa', 'A jornada precisa estar ativa para ser concluída.', 409);
    exigirAusenciaDeImpedimento(jornada.etapas.filter((etapa) => modelo.blockingPendings(etapa).length));
    exigir(jornada.etapas.every((etapa) => etapa.status === 'Concluído'), 'Conclua todas as etapas antes de concluir a jornada.');
    jornada.situacao = 'Concluída';
  } else exigir(false, 'Ação inválida.');
  // Quando reabre, muda só a situação da jornada e preserva tudo das etapas
  return salvarEtapas(conexao, jornada, usuario, `${anterior} → ${jornada.situacao}`, { type: 'journey-situation', from: anterior, to: jornada.situacao, reason: motivo });
}

module.exports = { carregarJornada, conferirVersao, exigirJornadaAberta, validarDependencias, pendenciasAbertas, registrarEvento, salvarEtapas, criarJornada, atualizarEtapa, alterarSituacao };
