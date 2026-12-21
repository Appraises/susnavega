// Testes de integração da API com perfis e dados sintéticos no PostgreSQL real
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { setTimeout: esperar } = require('node:timers/promises');
const { URLSearchParams } = require('node:url');
const { criarConexao, prepararBanco } = require('../servidor/banco.js');
const { criarAplicacao } = require('../servidor/servidor.js');
const modelo = require('../dist/model.js');

let banco, administrador, servidor, endereco;
let profissional, outroProfissional, paciente, outroPaciente, secretariado, outroSecretariado, gestor;
const logsServidor = [];
const esquema = 'teste_' + randomUUID().replaceAll('-', '');

// Cria um cliente HTTP que guarda o cookie de sessão entre uma chamada e outra
function criarCliente() {
  let cookie = '';
  return async function chamar(caminho, metodo = 'GET', dados, cabecalhos = {}) {
    const resposta = await fetch(endereco + caminho, {
      method: metodo,
      headers: { Cookie: cookie, ...(dados === undefined ? {} : { 'Content-Type': 'application/json' }), ...cabecalhos },
      body: dados === undefined ? undefined : JSON.stringify(dados)
    });
    if (resposta.headers.has('set-cookie')) cookie = resposta.headers.get('set-cookie').split(';')[0];
    const conteudo = await resposta.json();
    return { codigo: resposta.status, conteudo, cabecalhos: resposta.headers };
  };
}

// Faz login com um perfil de demo e checa as flags do cookie que voltou
async function acessar(email) {
  const cliente = criarCliente();
  const resposta = await cliente('/api/entrar', 'POST', { email: email + '@fluxsus.demo', senha: '123456' });
  assert.equal(resposta.codigo, 200);
  assert.match(resposta.cabecalhos.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  return cliente;
}

// Puxa o estado do paciente e já valida que a API respondeu 200
async function estado(cliente = profissional, pacienteId = 'PAC-001') {
  const resposta = await cliente('/api/estado?paciente=' + pacienteId);
  assert.equal(resposta.codigo, 200);
  return resposta.conteudo;
}

// Cria uma jornada de teste e busca ela de volta pra conferir o que salvou
async function criar(etapas = [{ nome: 'Avaliação', responsavel: 'Equipe hospitalar', preRequisitos: [] }], pacienteId = 'PAC-001') {
  const resposta = await profissional('/api/jornadas', 'POST', { pacienteId, titulo: 'Jornada de teste', objetivo: 'Verificar o fluxo integrado', tipo: 'Consulta', unidade: 'Hospital Universitário', inicio: '2026-11-21', etapas });
  assert.equal(resposta.codigo, 201, JSON.stringify(resposta.conteudo));
  return (await estado(profissional, pacienteId)).journeys.find((jornada) => jornada.id === resposta.conteudo.id);
}

// Monta o payload padrão pra atualizar uma etapa nos testes
function dadosEtapa(jornada, situacao = 'Concluído', adicionais = {}) {
  return { versao: jornada.versao, situacao, responsavel: 'Equipe hospitalar', data: '', observacao: '', ...adicionais };
}

// Filtra os avisos de um perfil que pertencem a uma jornada específica
async function avisosDaJornada(cliente, jornadaId) {
  const resposta = await cliente('/api/avisos');
  assert.equal(resposta.codigo, 200);
  return resposta.conteudo.filter((aviso) => aviso.journeyId === jornadaId);
}

// Cria um schema isolado no banco _test, sobe o Express em porta aleatória e autentica os 7 perfis
before(async () => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Configure TEST_DATABASE_URL para um banco dedicado a testes.');
  assert.match(new URL(url).pathname, /_test$/);
  administrador = criarConexao(url);
  await administrador.query(`CREATE SCHEMA ${esquema}`);
  banco = criarConexao(url, { options: `-c search_path=${esquema}` });
  await prepararBanco(banco);
  await banco.query("INSERT INTO usuarios SELECT 'US-SEC-TEST','secretariado2@fluxsus.demo','Secretariado de teste','secretariado',NULL,sal,senha_hash FROM usuarios WHERE id='US-003'");
  await banco.query("INSERT INTO usuarios SELECT 'US-PRO-TEST','profissional2@fluxsus.demo','Profissional de teste','profissional',NULL,sal,senha_hash FROM usuarios WHERE id='US-002'");
  servidor = criarAplicacao(banco, { registrarLog: (registro) => logsServidor.push(registro) }).listen(0, '127.0.0.1');
  await new Promise((resolver) => servidor.once('listening', resolver));
  endereco = 'http://127.0.0.1:' + servidor.address().port;
  profissional = await acessar('profissional'); outroProfissional = await acessar('profissional2');
  paciente = await acessar('paciente');
  outroPaciente = await acessar('pedro');
  secretariado = await acessar('secretariado'); outroSecretariado = await acessar('secretariado2');
  gestor = await acessar('gestor');
});

// Fecha o servidor, encerra o pool e apaga o schema temporário dos testes
after(async () => {
  if (servidor) await new Promise((resolver) => servidor.close(resolver));
  if (banco) await banco.end();
  if (administrador) {
    await administrador.query(`DROP SCHEMA ${esquema} CASCADE`);
    await administrador.end();
  }
});

// Testa login, bloqueio sem sessão e logout
test('RF007: exige sessão, recusa senha inválida e encerra a sessão', async () => {
  const anonimo = criarCliente();
  assert.equal((await anonimo('/api/estado')).codigo, 401);
  assert.equal((await anonimo('/api/entrar', 'POST', { email: 'paciente@fluxsus.demo', senha: 'errada' })).codigo, 401);
  const temporario = await acessar('paciente');
  assert.equal((await temporario('/api/sair', 'POST', {})).codigo, 200);
  assert.equal((await temporario('/api/estado')).codigo, 401);
});

// Garante que só o cookie com o nome certo do FLUXSUS autentica
test('sessão: somente o cookie de autenticação do FLUXSUS é aceito', async () => {
  const resposta = await fetch(endereco + '/api/entrar', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'paciente@fluxsus.demo', senha: '123456' })
  });
  assert.equal(resposta.status, 200);
  const cookie = resposta.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^fluxsus_jornada_sessao=/);
  const outroCookie = cookie.replace('fluxsus_jornada_sessao=', 'fluxsus_sessao=');
  assert.equal((await fetch(endereco + '/api/estado', { headers: { Cookie: outroCookie } })).status, 401);
});

// Isolamento do paciente: não vê outro cadastro, não busca nem cria jornada
test('RN04: paciente não consulta outro paciente, busca cadastro ou cria jornada', async () => {
  assert.equal((await paciente('/api/estado?paciente=PAC-002')).codigo, 403);
  assert.equal((await outroPaciente('/api/estado?paciente=PAC-001')).codigo, 403);
  assert.equal((await paciente('/api/jornadas', 'POST', {})).codigo, 403);
  assert.equal((await paciente('/api/pacientes?busca=Pedro')).codigo, 403);
});

// Confere se a jornada salva pelo profissional chega igualzinha pro paciente
test('RF004/RNF005: profissional cria jornada planejada e outro cliente lê exatamente os dados salvos', async () => {
  const jornada = await criar();
  assert.equal(jornada.situacao, 'Planejada');
  assert.equal(jornada.stages[0].status, 'Aguardando');
  assert.equal(jornada.stageAvailability[jornada.stages[0].id].available, false);
  assert.equal(jornada.nextStep.kind, 'planned');
  assert.equal(jornada.nextStep.stageId, undefined);
  const vistaPaciente = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.deepEqual(vistaPaciente, jornada);
  assert.equal((await estado(outroPaciente, 'PAC-002')).journeys.length, 0);
});

test('locais: gestão mantém o nome e o link e a jornada vinculada acompanha a atualização', async () => {
  const caminho = '/api/locais';
  const dados = { nome: 'Anexo para exames', link: 'https://mapas.example/anexo' };
  assert.equal((await criarCliente()(caminho)).codigo, 401);
  assert.equal((await paciente(caminho)).codigo, 403);
  assert.equal((await secretariado(caminho, 'POST', dados)).codigo, 403);
  assert.equal((await profissional(caminho, 'POST', dados)).codigo, 403);
  const legado = (await gestor(caminho)).conteudo.locais.find(({ nome }) => nome === 'Hospital Universitário');
  assert.ok(legado?.id);
  assert.equal((await estado()).journeys.find(({ id }) => id === 'JN-2048').unit, legado.nome);

  for (const link of ['javascript:alert(1)', '//example.org/mapa', 'https://usuario:senha@example.org/mapa']) {
    assert.equal((await gestor(caminho, 'POST', { ...dados, link })).codigo, 422);
  }
  const local = await gestor(caminho, 'POST', dados);
  assert.equal(local.codigo, 201);
  assert.deepEqual(local.conteudo, { id: local.conteudo.id, ...dados });
  assert.equal((await gestor(caminho, 'POST', { ...dados, nome: ' ANEXO PARA EXAMES ' })).codigo, 409);
  assert.ok((await profissional(caminho)).conteudo.locais.some(({ id }) => id === local.conteudo.id));

  const dadosJornada = {
    pacienteId: 'PAC-001', titulo: 'Jornada no anexo', objetivo: 'Verificar o local da consulta',
    tipo: 'Consulta', inicio: '2026-11-21', localId: local.conteudo.id,
    etapas: [{ nome: 'Avaliação', responsavel: 'Equipe hospitalar' }]
  };
  assert.equal((await profissional('/api/jornadas', 'POST', { ...dadosJornada, localId: 'LOC-ausente' })).codigo, 422);
  const criada = await profissional('/api/jornadas', 'POST', dadosJornada);
  assert.equal(criada.codigo, 201);
  const alterados = { nome: 'Anexo de Diagnóstico', link: 'https://mapas.example/diagnostico' };
  const registro = `${caminho}/${local.conteudo.id}`;
  assert.equal((await profissional(registro, 'PUT', alterados)).codigo, 403);
  assert.equal((await gestor(`${caminho}/LOC-ausente`, 'PUT', alterados)).codigo, 404);
  const atualizado = await gestor(registro, 'PUT', alterados);
  assert.equal(atualizado.codigo, 200);
  assert.deepEqual(atualizado.conteudo, { id: local.conteudo.id, ...alterados });
  const jornada = (await estado(paciente)).journeys.find(({ id }) => id === criada.conteudo.id);
  assert.equal(jornada.unit, alterados.nome);
  assert.equal(jornada.unitLink, alterados.link);
  assert.equal(jornada.stages[0].location, alterados.nome);
  assert.equal(jornada.stages[0].locationLink, alterados.link);
  assert.equal((await gestor('/api/estado')).codigo, 403);
});

// Tenta criar ciclo nos pré-requisitos e checa que nada inválido entra no banco
test('RN01: rejeita ciclos e dependências inválidas sem criar jornada nem histórico', async () => {
  const antes = await banco.query('SELECT COUNT(*) FROM jornadas');
  const resposta = await profissional('/api/jornadas', 'POST', { pacienteId: 'PAC-001', titulo: 'Ciclo', objetivo: 'Verificar ciclos', tipo: 'Teste', unidade: 'Hospital Universitário', inicio: '2026-11-21', etapas: [
    { nome: 'A', responsavel: 'Equipe', preRequisitos: [1] }, { nome: 'B', responsavel: 'Equipe', preRequisitos: [0] }
  ] });
  assert.equal(resposta.codigo, 422);
  assert.equal((await banco.query('SELECT COUNT(*) FROM jornadas')).rows[0].count, antes.rows[0].count);
});

// Se a atualização der erro, a transação tem que desfazer tudo (rollback) sem deixar resto
test('RNF005: atualização inválida desfaz pendência, histórico e versão na mesma transação', async () => {
  const jornada = await criar();
  const antes = await banco.query('SELECT COUNT(*) FROM historico');
  const resposta = await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`, 'PUT', dadosEtapa(jornada, 'Concluído', { pendencia: { motivo: 'Falta documento', acao: 'Conferir', responsavel: 'Paciente' } }));
  assert.equal(resposta.codigo, 422);
  const depois = (await estado()).journeys.find((item) => item.id === jornada.id);
  assert.equal(depois.versao, jornada.versao);
  assert.deepEqual(depois.stages[0].pending, []);
  assert.equal((await banco.query('SELECT COUNT(*) FROM historico')).rows[0].count, antes.rows[0].count);
});

// Simula duas pessoas salvando a mesma versão juntas: uma passa (200) e a outra toma 409
test('RNF005: duas edições simultâneas geram um sucesso e um conflito HTTP 409', async () => {
  const jornada = await criar();
  const caminho = `/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`;
  const respostas = await Promise.all([profissional(caminho, 'PUT', dadosEtapa(jornada, 'Em andamento')), profissional(caminho, 'PUT', dadosEtapa(jornada, 'Agendado'))]);
  assert.deepEqual(respostas.map((resposta) => resposta.codigo).sort(), [200, 409]);
  assert.equal((await banco.query('SELECT COUNT(*) FROM historico WHERE jornada_id=$1', [jornada.id])).rows[0].count, '2');
});

test('etapas legadas sem pré-requisitos explícitos avançam em sequência', async () => {
  let jornada = await criar([
    { nome: 'Triagem antiga', responsavel: 'Equipe' },
    { nome: 'Consulta antiga', responsavel: 'Equipe' },
    { nome: 'Orientação independente', responsavel: 'Equipe', preRequisitos: [] }
  ]);
  const [triagem, consulta, orientacao] = jornada.stages;
  await banco.query("UPDATE etapas SET dados = dados - 'dependsOn' WHERE id IN ($1, $2)", [triagem.id, consulta.id]);
  const atualizar = (id) => profissional(`/api/jornadas/${jornada.id}/etapas/${id}`, 'PUT', dadosEtapa(jornada));
  assert.equal((await atualizar(consulta.id)).codigo, 422);
  assert.equal((await atualizar(orientacao.id)).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  assert.deepEqual(jornada.stageAvailability[consulta.id].missing, [triagem.id]);
  assert.equal((await atualizar(triagem.id)).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  assert.equal(jornada.stageAvailability[consulta.id].available, true);
  assert.equal((await atualizar(consulta.id)).codigo, 200);
});

// Paralelismo: bloqueio no ramo A deixa o ramo B livre, mas trava a consulta que depende dos dois
test('RN01/RF002: bloqueio em A preserva B disponível; consulta depende dos dois', async () => {
  let jornada = await criar([
    { nome: 'A', responsavel: 'Equipe', preRequisitos: [] },
    { nome: 'B', responsavel: 'Equipe', preRequisitos: [] },
    { nome: 'Consulta', responsavel: 'Equipe', preRequisitos: [0, 1] }
  ]);
  const etapaA = `/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`;
  assert.equal((await profissional(etapaA, 'PUT', dadosEtapa(jornada, 'Em andamento'))).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  const resposta = await profissional(etapaA, 'PUT', dadosEtapa(jornada, 'Pendente', { pendencia: { motivo: 'Documento ilegível', acao: 'Reenviar', responsavel: 'Secretariado', bloqueante: true } }));
  assert.equal(resposta.codigo, 200);
  jornada = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.deepEqual(modelo.availableStages(jornada).map((etapa) => etapa.title), ['B']);
  assert.equal(modelo.nextStep(jornada).title, 'B');
  assert.equal((await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[2].id}`, 'PUT', dadosEtapa(jornada))).codigo, 422);
});

test('pendência impeditiva trava as etapas dependentes e exige reconhecimento registrado para retirar o bloqueio', async () => {
  let jornada = await criar([
    { nome: 'Triagem', responsavel: 'Equipe', preRequisitos: [] },
    { nome: 'Exame', responsavel: 'Equipe', preRequisitos: [0] },
    { nome: 'Retorno', responsavel: 'Equipe', preRequisitos: [1] },
    { nome: 'Orientação em paralelo', responsavel: 'Equipe', preRequisitos: [] }
  ]);
  const [triagem, exame, retorno, orientacao] = jornada.stages;
  const atualizar = (stage, status, adicionais) =>
    profissional(`/api/jornadas/${jornada.id}/etapas/${stage.id}`, 'PUT', dadosEtapa(jornada, status, adicionais));
  const pendencia = { motivo: 'Falta de documento', acao: 'Apresentar documento', responsavel: 'Paciente', bloqueante: true };
  assert.equal((await atualizar(triagem, 'Pendente', { pendencia })).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  const versaoComBloqueio = jornada.versao;
  const pendenciaId = jornada.stages[0].pending[0].id;
  assert.deepEqual(jornada.stageAvailability[retorno.id].blockingStageIds, [triagem.id]);
  assert.deepEqual(jornada.stageAvailability[orientacao.id].blockingStageIds, []);

  for (const [stage, status] of [[triagem, 'Concluído'], [exame, 'Agendado'], [retorno, 'Em andamento']]) {
    const recusa = await atualizar(stage, status);
    assert.equal(recusa.codigo, 422);
    assert.match(recusa.conteudo.mensagem, /Pendência impeditiva na etapa “Triagem”/);
  }
  const retirarBloqueio = { pendenciaId, pendencia: { ...pendencia, bloqueante: false } };
  const recusa = await atualizar(triagem, 'Concluído', retirarBloqueio);
  assert.equal(recusa.codigo, 422);
  assert.match(recusa.conteudo.mensagem, /reconhece os riscos/);
  jornada = await jornadaAtual(jornada.id);
  assert.equal(jornada.versao, versaoComBloqueio);
  assert.equal(jornada.stages[0].pending[0].blocking, true);

  assert.equal((await atualizar(orientacao, 'Concluído')).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  const concluirJornada = await profissional(`/api/jornadas/${jornada.id}/situacao`, 'POST', { versao: jornada.versao, acao: 'concluir' });
  assert.equal(concluirJornada.codigo, 422);
  assert.match(concluirJornada.conteudo.mensagem, /Pendência impeditiva na etapa “Triagem”/);
  assert.equal((await atualizar(triagem, 'Concluído', { ...retirarBloqueio, reconheceuRisco: true })).codigo, 200);
  const visao = await estado(paciente);
  jornada = visao.journeys.find((item) => item.id === jornada.id);
  assert.equal(jornada.stages[0].status, 'Concluído');
  assert.equal(jornada.stages[0].pending[0].status, 'Aberta');
  assert.equal(jornada.stages[0].pending[0].blocking, false);
  assert.equal(jornada.stageAvailability[exame.id].available, true);
  assert.equal(jornada.stageAvailability[retorno.id].available, false);
  const evento = visao.events.find((item) => item.journeyId === jornada.id && item.title === 'Pendência atualizada');
  assert.equal(evento.reconheceuRisco, true);
  assert.equal(evento.actorId, 'US-002');
  assert.ok(Date.parse(evento.at));
});

// Testa suspensão (com motivo pro paciente), conclusão e reabertura preservando as etapas
test('RF012: só profissional altera situação; conclusão exige etapas prontas; reabrir preserva progresso', async () => {
  let jornada = await criar();
  const caminho = `/api/jornadas/${jornada.id}/situacao`;
  assert.equal((await paciente(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir', motivo: 'Teste' })).codigo, 403);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'concluir', motivo: 'Teste' })).codigo, 409);
  assert.equal((await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`, 'PUT', dadosEtapa(jornada, 'Em andamento'))).codigo, 200);
  jornada = (await estado()).journeys.find((item) => item.id === jornada.id);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: 'Aguardar avaliação' })).codigo, 200);
  jornada = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.equal(jornada.situationReason, 'Aguardar avaliação');
  assert.equal((await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`, 'PUT', dadosEtapa(jornada))).codigo, 409);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir', motivo: 'Retomar' })).codigo, 200);
  jornada = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.equal(jornada.situationReason, null);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: 'Aguardar nova data' })).codigo, 200);
  jornada = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.equal(jornada.situationReason, 'Aguardar nova data');
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir', motivo: 'Nova data definida' })).codigo, 200);
  jornada = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.equal((await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`, 'PUT', dadosEtapa(jornada))).codigo, 200);
  jornada = (await estado()).journeys.find((item) => item.id === jornada.id);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'concluir', motivo: 'Etapas finalizadas' })).codigo, 200);
  jornada = (await estado()).journeys.find((item) => item.id === jornada.id);
  const etapas = structuredClone(jornada.stages);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir', motivo: 'Reavaliar acompanhamento' })).codigo, 200);
  jornada = (await estado(paciente)).journeys.find((item) => item.id === jornada.id);
  assert.equal(jornada.situacao, 'Ativa'); assert.deepEqual(jornada.stages, etapas);
  assert.equal(modelo.progress(jornada).percent, 100);
});

// Barra mutação vinda de outra origem (anti-CSRF) e tentativa de ler arquivo do servidor
test('segurança: recusa mutação de outra origem e não serve arquivos do servidor', async () => {
  const resposta = await profissional('/api/jornadas', 'POST', {}, { Origin: 'https://outro-site.example' });
  assert.equal(resposta.codigo, 403);
  const arquivo = await fetch(endereco + '/servidor/esquema.sql');
  assert.equal(arquivo.status, 404);
});

// Valida busca de paciente por nome, CNS e id
test('RF008: busca o paciente por nome, CNS e identificador', async () => {
  for (const busca of ['Maria', 'PAC-001', (await estado()).patient.cns]) {
    const resposta = await profissional('/api/pacientes?busca=' + encodeURIComponent(busca));
    assert.equal(resposta.codigo, 200);
    assert.ok(resposta.conteudo.some((cadastro) => cadastro.id === 'PAC-001'));
  }
  assert.deepEqual((await profissional('/api/pacientes?busca=NAO-EXISTE-TESTE')).conteudo, []);
});

// Confere se o paciente enxerga pendência, resolução e próximo passo salvos pela equipe
test('RF010/RF011: paciente vê motivo, ação, responsável, resolução e próximo passo salvos pela equipe', async () => {
  let jornada = await criar([
    { nome: 'Exame inicial', responsavel: 'Equipe hospitalar' },
    { nome: 'Consulta de retorno', responsavel: 'Especialista' }
  ]);
  const caminho = `/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`;
  const pendencia = { motivo: 'Documento ilegível', acao: 'Apresentar uma cópia legível', responsavel: 'Paciente', prazo: '2026-12-01', bloqueante: true };
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Pendente', { pendencia }))).codigo, 200);
  let visao = await estado(paciente);
  jornada = visao.journeys.find((item) => item.id === jornada.id);
  const registro = jornada.stages[0].pending[0];
  assert.equal(registro.reason, pendencia.motivo);
  assert.equal(registro.action, pendencia.acao);
  assert.equal(registro.owner, pendencia.responsavel);
  assert.equal(registro.dueDate, pendencia.prazo);
  assert.equal(modelo.nextStep(jornada).kind, 'pending');
  assert.deepEqual(jornada, (await estado()).journeys.find((item) => item.id === jornada.id));
  const evento = visao.events.find((item) => item.journeyId === jornada.id && item.title === 'Pendência registrada');
  assert.equal(evento.actorId, 'US-002');
  assert.ok(Date.parse(evento.at));
  assert.equal(evento.after.pending[0].reason, pendencia.motivo);
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Concluído', { resolverPendencia: true }))).codigo, 200);
  visao = await estado(paciente);
  jornada = visao.journeys.find((item) => item.id === jornada.id);
  assert.equal(jornada.stages[0].pending[0].status, 'Resolvida');
  assert.ok(jornada.stages[0].pending[0].resolvedAt);
  assert.equal(modelo.progress(jornada).percent, 50);
  assert.equal(modelo.nextStep(jornada).title, 'Consulta de retorno');
});

// Confere entrega de aviso de pendência e preservação da primeira leitura
test('avisos: pendência chega ao paciente, respeita destinatário e mantém a primeira leitura', async () => {
  const jornada = await criar();
  const etapa = jornada.stages[0];
  const pendencia = { motivo: 'Falta documento', acao: 'Enviar documento legível', responsavel: 'Paciente' };
  const resposta = await profissional(`/api/jornadas/${jornada.id}/etapas/${etapa.id}`, 'PUT', dadosEtapa(jornada, 'Pendente', { pendencia }));
  assert.equal(resposta.codigo, 200);

  const [aviso] = await avisosDaJornada(paciente, jornada.id);
  assert.ok(aviso);
  assert.equal(aviso.title, 'Pendência registrada');
  assert.equal(aviso.stageId, etapa.id);
  assert.equal(aviso.reason, pendencia.motivo);
  assert.equal(aviso.action, pendencia.acao);
  assert.equal(aviso.readAt, null);
  assert.deepEqual(await avisosDaJornada(outroPaciente, jornada.id), []);
  assert.deepEqual(await avisosDaJornada(secretariado, jornada.id), []);
  assert.deepEqual(await avisosDaJornada(outroSecretariado, jornada.id), []);
  assert.deepEqual(await avisosDaJornada(profissional, jornada.id), []);
  assert.equal((await outroPaciente(`/api/avisos/${aviso.id}/ler`, 'POST', {})).codigo, 404);
  assert.equal((await profissional(`/api/avisos/${aviso.id}/ler`, 'POST', {})).codigo, 404);

  const primeiraLeitura = await paciente(`/api/avisos/${aviso.id}/ler`, 'POST', {});
  assert.equal(primeiraLeitura.codigo, 200);
  assert.ok(Date.parse(primeiraLeitura.conteudo.lidoEm));
  await esperar(20);
  const segundaLeitura = await paciente(`/api/avisos/${aviso.id}/ler`, 'POST', {});
  assert.equal(segundaLeitura.codigo, 200);
  assert.equal(segundaLeitura.conteudo.lidoEm, primeiraLeitura.conteudo.lidoEm);
  assert.equal((await avisosDaJornada(paciente, jornada.id))[0].readAt, primeiraLeitura.conteudo.lidoEm);
});

// Confere que o aviso de encaminhamento vai pro paciente, profissional e colegas do Secretariado
test('avisos: encaminhamento chega ao paciente, profissional e outro membro do Secretariado', async () => {
  const jornada = await criar();
  const etapa = jornada.stages[0];
  const resposta = await secretariado('/api/encaminhamentos', 'POST', {
    jornadaId: jornada.id, etapaId: etapa.id, versao: jornada.versao,
    destino: 'Ambulatório', data: '2026-12-01', situacao: 'Solicitado'
  });
  assert.equal(resposta.codigo, 201, JSON.stringify(resposta.conteudo));

  for (const cliente of [paciente, profissional, outroSecretariado]) {
    const [aviso] = await avisosDaJornada(cliente, jornada.id);
    assert.ok(aviso);
    assert.equal(aviso.title, 'Encaminhamento solicitado');
    assert.equal(aviso.referralId, resposta.conteudo.id);
    assert.equal(aviso.stageId, etapa.id);
    assert.equal(aviso.readAt, null);
  }
  assert.deepEqual(await avisosDaJornada(secretariado, jornada.id), []);
  assert.deepEqual(await avisosDaJornada(outroPaciente, jornada.id), []);
  const [avisoPaciente] = await avisosDaJornada(paciente, jornada.id);
  assert.equal((await outroPaciente(`/api/avisos/${avisoPaciente.id}/ler`, 'POST', {})).codigo, 404);
});

// Confere que só o Secretariado acessa /api/encaminhamentos* (profissional leva 403)
test('RF013: encaminhamentos ficam restritos ao Secretariado', async () => {
  for (const [caminho, metodo] of [
    ['/api/encaminhamentos', 'GET'], ['/api/encaminhamentos', 'POST'],
    ['/api/encaminhamentos/opcoes', 'GET']
  ]) assert.equal((await profissional(caminho, metodo, metodo === 'GET' ? undefined : {})).codigo, 403);
  const tabelas = await banco.query('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename', [esquema]);
  assert.deepEqual(tabelas.rows.map((linha) => linha.tablename), ['encaminhamentos', 'etapas', 'historico', 'jornadas', 'locais', 'notificacoes', 'pacientes', 'resultados', 'reusos', 'sessoes', 'usuarios']);
});

// Busca rápida do Secretariado por nome ou prefixo do CPF sem vazar documentos
test('RF013: Secretariado encontra pacientes por nome ou início do CPF sem receber documentos', async () => {
  const caminho = '/api/encaminhamentos/pacientes/busca';
  const buscar = (busca, pagina = 1) => secretariado(caminho, 'POST', { busca, pagina });
  const maria = [{ id: 'PAC-001', nome: 'Maria da Conceição Costa' }];
  const cpfs = await banco.query("SELECT id, cpf FROM pacientes WHERE id IN ('PAC-001', 'PAC-002') ORDER BY id");
  assert.deepEqual(cpfs.rows.map(({ cpf }) => cpf), ['00000000001', '00000000002']);

  for (const cliente of [profissional, paciente, gestor]) {
    assert.equal((await cliente(caminho, 'POST', { busca: 'Maria' })).codigo, 403);
    assert.equal((await cliente('/api/encaminhamentos/pacientes/PAC-001/jornadas')).codigo, 403);
    assert.equal((await cliente('/api/encaminhamentos/pacientes/PAC-001/jornadas/JN-2048/etapas')).codigo, 403);
  }
  for (const termo of ['CONCEICAO', '00000000001', '000.000.000-01']) {
    const resposta = await buscar(termo);
    assert.equal(resposta.codigo, 200);
    assert.deepEqual(resposta.conteudo, { pacientes: maria, pagina: 1, temProxima: false });
  }
  const doisPacientes = [...maria, { id: 'PAC-002', nome: 'Pedro Oliveira' }];
  for (const termo of ['0', '00', '000', '000.000.000', '000.000.000-0']) {
    const resposta = await buscar(termo);
    assert.equal(resposta.codigo, 200);
    assert.deepEqual(resposta.conteudo, { pacientes: doisPacientes, pagina: 1, temProxima: false });
  }
  for (const termo of ['9', '000.000.000-012', '0000004821']) {
    assert.deepEqual((await buscar(termo)).conteudo.pacientes, []);
  }
  assert.equal((await buscar('Maria', 0)).codigo, 422);
  assert.deepEqual((await buscar('')).conteudo.pacientes, maria);
  assert.deepEqual((await buscar('Pedro')).conteudo.pacientes, [{ id: 'PAC-002', nome: 'Pedro Oliveira' }]);

  await banco.query(`
    INSERT INTO pacientes (id, nome, cns, dados)
    SELECT 'PAG-ENC-' || i, 'Lote encaminhamento ' || i, '999999999' || i, '{}'::jsonb
    FROM generate_series(1, 9) AS i
  `);
  const primeira = (await buscar('LOTE ENCAMINHAMENTO')).conteudo;
  const segunda = (await buscar('lote encaminhamento', 2)).conteudo;
  assert.equal(primeira.pacientes.length, 8);
  assert.equal(primeira.temProxima, true);
  assert.equal(segunda.pacientes.length, 1);
  assert.equal(segunda.temProxima, false);
  assert.equal(new Set(primeira.pacientes.concat(segunda.pacientes).map(({ id }) => id)).size, 9);
});

test('RF013: seleção de encaminhamento respeita paciente, jornada, etapa e versão atuais', async () => {
  const jornada = await criar([
    { nome: 'Etapa concluída', responsavel: 'Equipe hospitalar', preRequisitos: [] },
    { nome: 'Etapa disponível', responsavel: 'Equipe hospitalar', preRequisitos: [] }
  ]);
  const [etapaConcluida, etapaDisponivel] = jornada.stages;
  const atualizar = `/api/jornadas/${jornada.id}/etapas/${etapaConcluida.id}`;
  assert.equal((await profissional(atualizar, 'PUT', dadosEtapa(jornada))).codigo, 200);

  const jornadasMaria = '/api/encaminhamentos/pacientes/PAC-001/jornadas';
  const jornadasPedro = '/api/encaminhamentos/pacientes/PAC-002/jornadas';
  const etapasMaria = `${jornadasMaria}/${jornada.id}/etapas`;
  const selecionar = await secretariado(jornadasMaria);
  assert.equal(selecionar.codigo, 200);
  assert.deepEqual(selecionar.conteudo.jornadas.find(({ id }) => id === jornada.id), { id: jornada.id, titulo: jornada.title });
  assert.deepEqual((await secretariado(jornadasPedro)).conteudo, { jornadas: [] });
  const selecaoIncompativel = await secretariado(`${jornadasPedro}/${jornada.id}/etapas`);
  assert.deepEqual(selecaoIncompativel.conteudo, { etapas: [], versaoJornada: null });
  const resultado = await secretariado(etapasMaria);
  assert.equal(resultado.codigo, 200);
  assert.deepEqual(resultado.conteudo, {
    etapas: [{ id: etapaDisponivel.id, nome: 'Etapa disponível' }], versaoJornada: jornada.versao + 1
  });

  const situacao = `/api/jornadas/${jornada.id}/situacao`;
  const suspender = { versao: resultado.conteudo.versaoJornada, acao: 'suspender', motivo: 'Aguardar nova avaliação' };
  assert.equal((await profissional(situacao, 'POST', suspender)).codigo, 200);
  assert.equal((await secretariado(jornadasMaria)).conteudo.jornadas.some(({ id }) => id === jornada.id), false);
  assert.deepEqual((await secretariado(etapasMaria)).conteudo, { etapas: [], versaoJornada: null });
});

// Força uma sessão vencida no banco e confirma que a API recusa com 401
test('RF007: sessão expirada não permite consultar dados', async () => {
  const resposta = await fetch(endereco + '/api/entrar', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'paciente@fluxsus.demo', senha: '123456' })
  });
  assert.equal(resposta.status, 200);
  const cookie = resposta.headers.get('set-cookie').split(';')[0];
  const resumo = createHash('sha256').update(cookie.split('=')[1]).digest('hex');
  await banco.query('UPDATE sessoes SET expira_em=$1 WHERE token_hash=$2', [Date.now() - 1, resumo]);
  assert.equal((await fetch(endereco + '/api/estado', { headers: { Cookie: cookie } })).status, 401);
});

// Garante que o perfil de Gestão só vê /api/indicadores e toma 403 no resto
test('RN04: gestor acessa apenas indicadores agregados', async () => {
  const gestor = await acessar('gestor');
  assert.equal((await gestor('/api/indicadores')).codigo, 200);
  assert.equal((await profissional('/api/indicadores')).codigo, 403);
  assert.equal((await gestor('/api/estado')).codigo, 403);
  assert.equal((await gestor('/api/jornadas', 'POST', {})).codigo, 403);
});

// Reinicia a API e o pool pra confirmar que jornada e sessão seguem salvas no Postgres
test('persistência: jornadas e sessões continuam disponíveis após reiniciar a API e suas conexões', async () => {
  const jornada = await criar();
  await new Promise((resolver) => servidor.close(resolver));
  await banco.end();
  banco = criarConexao(process.env.TEST_DATABASE_URL, { options: `-c search_path=${esquema}` });
  servidor = criarAplicacao(banco, { registrarLog: (registro) => logsServidor.push(registro) }).listen(0, '127.0.0.1');
  await new Promise((resolver) => servidor.once('listening', resolver));
  endereco = 'http://127.0.0.1:' + servidor.address().port;
  const recuperada = (await estado()).journeys.find((item) => item.id === jornada.id);
  assert.deepEqual(recuperada, jornada);
});

// Dispara 20 logins errados em paralelo: 15 retornam 401 e os últimos 5 batem no rate limit (429)
test('RF007: limita tentativas de login concorrentes e aceita acesso válido após falhas', async () => {
  const logsIsolados = [];
  const servidorIsolado = criarAplicacao(banco, { registrarLog: (registro) => logsIsolados.push(registro) }).listen(0, '127.0.0.1');
  await new Promise((resolver) => servidorIsolado.once('listening', resolver));
  const enderecoIsolado = `http://127.0.0.1:${servidorIsolado.address().port}`;

  async function entrarComSenha(senha) {
    const resposta = await fetch(`${enderecoIsolado}/api/entrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'paciente@fluxsus.demo', senha })
    });
    await resposta.arrayBuffer();
    return resposta.status;
  }

  try {
    assert.equal(await entrarComSenha('senha-incorreta'), 401);
    assert.equal(await entrarComSenha('senha-incorreta'), 401);
    assert.equal(await entrarComSenha('123456'), 200);

    const respostas = await Promise.all(Array.from({ length: 20 }, () => entrarComSenha('senha-incorreta')));
    assert.equal(respostas.filter((codigo) => codigo === 401).length, 15);
    assert.equal(respostas.filter((codigo) => codigo === 429).length, 5);
    assert.equal(logsIsolados.filter((item) => item.evento === 'limite_tentativas' && item.status === 429).length, 5);
  } finally {
    await new Promise((resolver) => servidorIsolado.close(resolver));
  }
});

// Valida paginação de 10 em 10 sem repetir registro e recusa de página inválida
test('RF008: busca paginada retorna até 10 registros por página sem repetição e recusa página inválida', async () => {
  const inseridos = [];
  try {
    for (let indice = 1; indice <= 12; indice += 1) {
      const numero = String(indice).padStart(2, '0');
      const id = `PAC-PAG-${numero}`;
      const nome = `Paciente Paginacao ${numero}`;
      const cns = `90000000${numero}`;
      const dados = { id, name: nome, shortName: nome, cns, birthDate: '1990-01-01', unit: 'Hospital Universitário' };
      await banco.query('INSERT INTO pacientes VALUES ($1,$2,$3,$4)', [id, nome, cns, dados]);
      inseridos.push(id);
    }

    const pagina1 = await profissional('/api/pacientes?busca=Paciente%20Paginacao&pagina=1');
    assert.equal(pagina1.codigo, 200);
    assert.equal(pagina1.conteudo.pagina, 1);
    assert.equal(pagina1.conteudo.pacientes.length, 10);
    assert.equal(pagina1.conteudo.temProxima, true);

    const pagina2 = await profissional('/api/pacientes?busca=Paciente%20Paginacao&pagina=2');
    assert.equal(pagina2.codigo, 200);
    assert.equal(pagina2.conteudo.pagina, 2);
    assert.equal(pagina2.conteudo.pacientes.length, 2);
    assert.equal(pagina2.conteudo.temProxima, false);

    const idsPagina1 = new Set(pagina1.conteudo.pacientes.map((item) => item.id));
    for (const item of pagina2.conteudo.pacientes) assert.equal(idsPagina1.has(item.id), false);

    assert.equal((await profissional('/api/pacientes?busca=Maria&pagina=0')).codigo, 422);
    assert.equal((await profissional('/api/pacientes?busca=Maria&pagina=abc')).codigo, 422);
  } finally {
    if (inseridos.length) await banco.query('DELETE FROM pacientes WHERE id = ANY($1)', [inseridos]);
  }
});

function criarBundleFhir(pacienteId, observacaoId, observacaoExtra = {}) {
  return {
    resourceType: 'Bundle',
    type: 'collection',
    entry: [
      { resource: { resourceType: 'Patient', id: pacienteId } },
      {
        resource: {
          resourceType: 'Observation',
          id: observacaoId,
          status: 'final',
          subject: { reference: `Patient/${pacienteId}` },
          code: { text: 'Hemograma sintético' },
          effectiveDateTime: '2026-11-28',
          valueString: 'Resultado sintético para teste automatizado.',
          ...observacaoExtra
        }
      }
    ]
  };
}

// Aceita Bundle FHIR sintético válido sem vincular etapa e barra duplicata ou data que não existe
test('RF006/RN02: importa Bundle FHIR R4 sintético sem vincular etapa e valida payload, duplicidade e acesso', async () => {
  const obsId = `OBS-${randomUUID().slice(0, 8)}`;
  const bundle = criarBundleFhir('PAC-001', obsId);

  for (const cliente of [paciente, secretariado, gestor]) {
    assert.equal((await cliente('/api/resultados', 'POST', { pacienteId: 'PAC-001', bundle })).codigo, 403);
  }
  assert.equal((await profissional('/api/resultados', 'POST', { pacienteId: 'PAC-002', bundle })).codigo, 422);
  assert.equal((await profissional('/api/resultados', 'POST', {
    pacienteId: 'PAC-001',
    bundle: criarBundleFhir('PAC-001', `OBS-PRE-${randomUUID().slice(0, 6)}`, { status: 'preliminary' })
  })).codigo, 422);

  const importado = await profissional('/api/resultados', 'POST', { pacienteId: 'PAC-001', bundle });
  assert.equal(importado.codigo, 201, JSON.stringify(importado.conteudo));
  assert.equal(importado.conteudo.id, obsId);
  assert.equal(importado.conteudo.patientId, 'PAC-001');
  assert.equal(importado.conteudo.origin, 'Bundle FHIR sintético importado');

  const duplicado = await profissional('/api/resultados', 'POST', { pacienteId: 'PAC-001', bundle });
  assert.equal(duplicado.codigo, 409);

  const reusos = await banco.query('SELECT COUNT(*) FROM reusos WHERE resultado_id=$1', [obsId]);
  assert.equal(reusos.rows[0].count, '0');

  const visaoProfissional = await estado(profissional, 'PAC-001');
  assert.ok(visaoProfissional.results.some((item) => item.id === obsId));
  const visaoPaciente = await estado(paciente, 'PAC-001');
  assert.equal('results' in visaoPaciente, false);
});

// Exige confirmação explícita de reúso, justificativa, mesmo paciente e não conclui etapa sozinho
test('RF006/RN02: confirmação explícita de reúso exige justificativa, mesmo paciente, versão atual e isola dados brutos', async () => {
  const jornada = await criar([{ nome: 'Avaliação laboratorial', responsavel: 'Laboratório', preRequisitos: [] }], 'PAC-001');
  const etapa = jornada.stages[0];
  const obsMaria = `OBS-M-${randomUUID().slice(0, 8)}`;
  const obsPedro = `OBS-P-${randomUUID().slice(0, 8)}`;

  assert.equal((await profissional('/api/resultados', 'POST', { pacienteId: 'PAC-001', bundle: criarBundleFhir('PAC-001', obsMaria) })).codigo, 201);
  assert.equal((await profissional('/api/resultados', 'POST', { pacienteId: 'PAC-002', bundle: criarBundleFhir('PAC-002', obsPedro) })).codigo, 201);

  const caminho = `/api/jornadas/${jornada.id}/etapas/${etapa.id}/reuso`;
  const payloadValido = { versao: jornada.versao, resultadoId: obsMaria, confirmado: true, motivo: 'Resultado recente compatível com a etapa.' };

  for (const cliente of [paciente, secretariado, gestor]) {
    assert.equal((await cliente(caminho, 'POST', payloadValido)).codigo, 403);
  }
  assert.equal((await profissional(caminho, 'POST', { ...payloadValido, confirmado: false })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { ...payloadValido, motivo: '   ' })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { ...payloadValido, resultadoId: obsPedro })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { ...payloadValido, versao: jornada.versao + 10 })).codigo, 409);

  const confirmado = await profissional(caminho, 'POST', payloadValido);
  assert.equal(confirmado.codigo, 201, JSON.stringify(confirmado.conteudo));

  const visaoProfissional = await estado(profissional, 'PAC-001');
  const jornadaProfissional = visaoProfissional.journeys.find((item) => item.id === jornada.id);
  assert.equal(jornadaProfissional.versao, jornada.versao + 1);
  assert.equal(jornadaProfissional.stages[0].status, 'Aguardando');
  assert.equal(jornadaProfissional.stages[0].reusedResults.length, 1);
  assert.equal(jornadaProfissional.stages[0].reusedResults[0].resultId, obsMaria);
  assert.equal(jornadaProfissional.stages[0].reusedResults[0].reason, payloadValido.motivo);
  assert.ok(visaoProfissional.events.some((item) => item.journeyId === jornada.id && item.type === 'result-reuse'));

  const visaoPaciente = await estado(paciente, 'PAC-001');
  const jornadaPaciente = visaoPaciente.journeys.find((item) => item.id === jornada.id);
  assert.equal('reusedResults' in jornadaPaciente.stages[0], false);
  assert.equal('results' in visaoPaciente, false);
  assert.equal(visaoPaciente.events.some((item) => item.journeyId === jornada.id && item.type === 'result-reuse'), false);

  const repetido = await profissional(caminho, 'POST', { ...payloadValido, versao: jornadaProfissional.versao });
  assert.equal(repetido.codigo, 409);
});

// Confere que o painel de Gestão soma só indicadores agregados, sem expor dado individual
test('STK06/RN04: indicadores da Gestão agregam sem dados clínicos individuais e bloqueiam demais rotas', async () => {
  const resposta = await gestor('/api/indicadores');
  assert.equal(resposta.codigo, 200);
  const { pacientes, ...indicadores } = resposta.conteudo;
  assert.equal(typeof pacientes, 'number');
  assert.deepEqual(Object.keys(indicadores).sort(), ['encaminhamentos', 'gargalos', 'jornadas', 'pendencias', 'pendenciasVencidas']);
  for (const lista of Object.values(indicadores)) {
    assert.ok(Array.isArray(lista));
    for (const item of lista) {
      assert.deepEqual(Object.keys(item).sort(), ['quantidade', 'situacao']);
      assert.equal(typeof item.situacao, 'string');
      assert.equal(typeof item.quantidade, 'number');
    }
  }
  const textoSerializado = JSON.stringify(resposta.conteudo);
  assert.equal(textoSerializado.includes('Maria Costa'), false);
  assert.equal(textoSerializado.includes('PAC-001'), false);

  assert.equal((await paciente('/api/indicadores')).codigo, 403);
  assert.equal((await secretariado('/api/indicadores')).codigo, 403);
  assert.equal((await gestor('/api/avisos')).codigo, 403);
  assert.equal((await gestor('/api/encaminhamentos')).codigo, 403);
  assert.equal((await gestor('/api/pacientes?busca=Maria')).codigo, 403);
});

// Painel interativo da Gestão: conta pacientes cadastrados e destaca só pendências vencidas sem expor nomes
test('Gestão conta pacientes cadastrados e destaca somente pendências com prazo vencido', async () => {
  const antes = (await gestor('/api/indicadores')).conteudo;
  const cadastro = await banco.query('SELECT COUNT(*)::int AS quantidade FROM pacientes');
  assert.equal(antes.pacientes, cadastro.rows[0].quantidade);

  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const prazos = ['2000-01-01', hoje, ''];
  let jornada = await criar(prazos.map((_, indice) => ({ nome: `Etapa ${indice + 1}`, responsavel: 'Laboratório', preRequisitos: [] })));
  for (const [indice, prazo] of prazos.entries()) {
    const pendencia = { motivo: 'Documento ausente', acao: 'Enviar documento', responsavel: 'Paciente', prazo, bloqueante: indice === 0 };
    const dados = dadosEtapa(jornada, 'Pendente', { pendencia, responsavel: 'Laboratório' });
    const resposta = await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[indice].id}`, 'PUT', dados);
    assert.equal(resposta.codigo, 200);
    jornada = (await estado()).journeys.find((item) => item.id === jornada.id);
  }

  const depois = (await gestor('/api/indicadores')).conteudo;
  const quantidadeDe = (linhas, situacao) => linhas.find((linha) => linha.situacao === situacao)?.quantidade || 0;
  assert.equal(depois.pacientes, antes.pacientes);
  assert.equal(quantidadeDe(depois.pendencias, 'Paciente'), quantidadeDe(antes.pendencias, 'Paciente') + 3);
  assert.equal(quantidadeDe(depois.pendenciasVencidas, 'Paciente'), quantidadeDe(antes.pendenciasVencidas, 'Paciente') + 1);
  assert.equal(quantidadeDe(depois.gargalos, 'Laboratório'), quantidadeDe(antes.gargalos, 'Laboratório') + 1);
});

test('Gestão detalha o grupo selecionado sem expor trechos de registros individuais', async () => {
  const caminho = '/api/indicadores/detalhes';
  const laboratorio = caminho + '?grupo=gargalos&situacao=' + encodeURIComponent('Laboratório');
  assert.equal((await criarCliente()(laboratorio)).codigo, 401);
  for (const cliente of [paciente, profissional, secretariado]) {
    assert.equal((await cliente(laboratorio)).codigo, 403);
  }
  assert.equal((await gestor(caminho + '?grupo=constructor&situacao=Paciente')).codigo, 422);
  assert.equal((await gestor(caminho + '?grupo=pendencias&situacao=Paciente&situacao=Paciente')).codigo, 422);
  assert.equal((await gestor(caminho + '?grupo=gargalos&situacao=Nome+restrito')).codigo, 422);

  const grupos = [
    ['gargalos', 'Laboratório'],
    ['pendencias', 'Paciente'],
    ['encaminhamentos', 'Solicitado'],
    ['jornadas', 'Planejada']
  ];
  const consultar = async () => Promise.all(grupos.map(async ([grupo, situacao]) => {
    const resposta = await gestor(caminho + '?' + new URLSearchParams({ grupo, situacao }));
    assert.equal(resposta.codigo, 200, JSON.stringify(resposta.conteudo));
    assert.equal(resposta.conteudo.secoes.length, 2);
    for (const secao of resposta.conteudo.secoes) {
      assert.deepEqual(Object.keys(secao).sort(), ['linhas', 'titulo', 'unidade']);
      for (const linha of secao.linhas) {
        assert.deepEqual(Object.keys(linha).sort(), ['quantidade', 'situacao']);
        assert.ok(Number.isInteger(linha.quantidade) && linha.quantidade > 0);
      }
    }
    return resposta.conteudo.secoes;
  }));

  const antes = await consultar();
  let jornada = await criar([
    { nome: 'Etapa com restrição', responsavel: 'Laboratório', preRequisitos: [] },
    { nome: 'Etapa com contato', responsavel: 'Nome restrito', preRequisitos: [] }
  ]);
  const pendencias = [
    { responsavel: 'Paciente', prazo: '2000-01-01', bloqueante: true },
    { responsavel: 'Secretariado', prazo: '', bloqueante: true },
    { responsavel: 'Paciente', prazo: '', bloqueante: false }
  ];
  for (const pendencia of pendencias) {
    const dados = dadosEtapa(jornada, 'Pendente', {
      responsavel: 'Laboratório',
      pendencia: { ...pendencia, motivo: 'Motivo restrito', acao: 'Providenciar a informação' }
    });
    assert.equal((await profissional(`/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`, 'PUT', dados)).codigo, 200);
    jornada = (await estado()).journeys.find((item) => item.id === jornada.id);
  }
  const encaminhamento = await secretariado('/api/encaminhamentos', 'POST', {
    jornadaId: jornada.id, etapaId: jornada.stages[1].id, versao: jornada.versao,
    destino: 'Destino restrito', data: '2026-12-10', situacao: 'Solicitado'
  });
  assert.equal(encaminhamento.codigo, 201, JSON.stringify(encaminhamento.conteudo));

  const depois = await consultar();
  const contar = (grupos, grupo, secao, rotulo) => grupos[grupo][secao].linhas
    .find((linha) => linha.situacao === rotulo)?.quantidade || 0;
  for (const [grupo, secao, rotulo, acrescimo] of [
    [0, 0, 'Paciente', 1], [0, 0, 'Secretariado', 1], [0, 1, 'Vencidas', 1], [0, 1, 'Sem prazo', 1],
    [1, 0, 'Laboratório', 2], [1, 1, 'Vencidas', 1], [1, 1, 'Sem prazo', 1],
    [2, 0, 'Outros setores', 1], [2, 1, 'Até 2 dias', 1],
    [3, 0, 'Outros tipos', 1], [3, 1, 'Pendente', 1]
  ]) {
    assert.equal(contar(depois, grupo, secao, rotulo), contar(antes, grupo, secao, rotulo) + acrescimo, rotulo);
  }
  assert.doesNotMatch(JSON.stringify(depois), /PAC-001|Maria Costa|Nome restrito|Motivo restrito|Destino restrito/);
});

// Checa se acessos negados (403) geram log JSON estruturado sem vazar cookie, senha ou id sensível
test('CQ-01: tentativas negadas (HTTP 403) geram log estruturado sem expor cookies ou parâmetros sensíveis', async () => {
  logsServidor.length = 0;
  assert.equal((await paciente('/api/estado?paciente=PAC-002')).codigo, 403);
  assert.equal((await profissional('/api/jornadas', 'POST', {}, { Origin: 'https://outro-site.example' })).codigo, 403);

  assert.equal(logsServidor.length, 2);
  const [acessoCruzado, origemCruzada] = logsServidor;
  assert.equal(acessoCruzado.nivel, 'aviso');
  assert.equal(acessoCruzado.evento, 'acesso_negado');
  assert.equal(acessoCruzado.status, 403);
  assert.equal(acessoCruzado.metodo, 'GET');
  assert.equal(acessoCruzado.caminho, '/api/estado');
  assert.equal(acessoCruzado.usuarioId, 'US-001');
  assert.equal(acessoCruzado.perfil, 'paciente');
  assert.ok(Date.parse(acessoCruzado.em));

  assert.equal(origemCruzada.evento, 'acesso_negado');
  assert.equal(origemCruzada.status, 403);
  assert.equal(origemCruzada.caminho, '/api/jornadas');

  const serializado = JSON.stringify(logsServidor);
  assert.equal(serializado.includes('fluxsus_jornada_sessao'), false);
  assert.equal(serializado.includes('123456'), false);
  assert.equal(serializado.includes('PAC-002'), false);
});

// Valida CONFIAR_PROXY=true atrás de HTTPS (Render/Railway) e garante que local não aceita cabeçalho falso
test('hospedagem: atrás de proxy HTTPS aceita a própria origem e continua recusando outras', async () => {
  const atrasDoProxy = criarAplicacao(banco, { confiarProxy: true, cookieSeguro: true }).listen(0, '127.0.0.1');
  await new Promise((resolver) => atrasDoProxy.once('listening', resolver));
  const base = 'http://127.0.0.1:' + atrasDoProxy.address().port;
  const host = new URL(base).host;
  const entrar = (origem, protocolo) => fetch(base + '/api/entrar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origem, 'X-Forwarded-Proto': protocolo },
    body: JSON.stringify({ email: 'profissional@fluxsus.demo', senha: '123456' })
  });
  try {
    const propria = await entrar(`https://${host}`, 'https');
    assert.equal(propria.status, 200);
    assert.match(propria.headers.get('set-cookie'), /Secure/);
    assert.equal((await entrar('https://outro-site.example', 'https')).status, 403);
    // Sem a opção ligada, o servidor local não confia no cabeçalho do proxy
    const local = await fetch(endereco + '/api/entrar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `https://${new URL(endereco).host}`, 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify({ email: 'profissional@fluxsus.demo', senha: '123456' })
    });
    assert.equal(local.status, 403);
  } finally {
    await new Promise((resolver) => atrasDoProxy.close(resolver));
  }
});
async function jornadaAtual(id, cliente = profissional) {
  return (await estado(cliente)).journeys.find((item) => item.id === id);
}

// Bateria completa do CT05: todas as transições válidas e recusas previstas de situação da jornada
test('CT05/RF012: caminhos válidos, justificativa, recusas previstas e histórico da situação', async () => {
  let jornada = await criar();
  const caminho = `/api/jornadas/${jornada.id}/situacao`;
  const etapa = `/api/jornadas/${jornada.id}/etapas/${jornada.stages[0].id}`;
  assert.equal((await profissional(etapa, 'PUT', dadosEtapa(jornada, 'Em andamento'))).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  const eventosSituacao = async () => (await estado()).events
    .filter((evento) => evento.journeyId === jornada.id && evento.type === 'journey-situation');

  // Recusas: perfil sem permissão, ação inválida, motivo ausente e transições fora da DEC07
  for (const cliente of [paciente, secretariado, gestor]) {
    assert.equal((await cliente(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: 'Teste' })).codigo, 403);
  }
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'arquivar', motivo: 'Teste' })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender' })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: '   ' })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir', motivo: 'Teste' })).codigo, 409);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'concluir' })).codigo, 422);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao - 1, acao: 'suspender', motivo: 'Versão antiga' })).codigo, 409);
  let atual = await jornadaAtual(jornada.id);
  assert.equal(atual.situacao, 'Ativa');
  assert.equal(atual.versao, jornada.versao);
  assert.deepEqual(await eventosSituacao(), []);

  // Ativa → Suspensa exige motivo; Suspensa recusa nova suspensão e conclusão
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: 'Aguardar exame externo' })).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  assert.equal(jornada.situacao, 'Suspensa');
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: 'Outra vez' })).codigo, 409);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'concluir' })).codigo, 409);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir' })).codigo, 422);

  // Suspensa → Ativa exige motivo; conclusão dispensa motivo e aceita pendência não impeditiva
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'reabrir', motivo: 'Exame recebido' })).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  const pendencia = { motivo: 'Orientação de retorno', acao: 'Agendar retorno na APS', responsavel: 'Paciente', bloqueante: false };
  assert.equal((await profissional(etapa, 'PUT', dadosEtapa(jornada, 'Concluído', { pendencia }))).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'concluir' })).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  assert.equal(jornada.situacao, 'Concluída');
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'concluir' })).codigo, 409);
  assert.equal((await profissional(caminho, 'POST', { versao: jornada.versao, acao: 'suspender', motivo: 'Teste' })).codigo, 409);

  // Histórico: uma entrada por transição aceita, com origem, destino, motivo, autor e horário
  const historico = (await eventosSituacao()).sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(historico.map((evento) => [evento.from, evento.to, evento.reason]), [
    ['Ativa', 'Suspensa', 'Aguardar exame externo'],
    ['Suspensa', 'Ativa', 'Exame recebido'],
    ['Ativa', 'Concluída', '']
  ]);
  for (const evento of historico) {
    assert.equal(evento.actorId, 'US-002');
    assert.ok(Date.parse(evento.at));
  }
  assert.deepEqual((await estado(paciente)).events.filter((evento) => evento.journeyId === jornada.id && evento.type === 'journey-situation').length, 3);
});

// Bateria completa do CT06: data própria da solicitação, devolução, reenvio e reflexo nos outros perfis
test('CT06/RF013: data da solicitação própria, estados, motivo e resultado nas visões de paciente e profissional', async () => {
  let jornada = await criar();
  const etapa = jornada.stages[0];
  const base = { jornadaId: jornada.id, etapaId: etapa.id, destino: 'Cardiologia', situacao: 'Solicitado' };
  assert.equal((await secretariado('/api/encaminhamentos', 'POST', { ...base, versao: jornada.versao, data: '2026-12-10', dataSolicitacao: '2026-02-30' })).codigo, 422);
  assert.equal((await secretariado('/api/encaminhamentos', 'POST', { ...base, versao: jornada.versao, data: '2026-12-10', dataSolicitacao: '28/11/2026' })).codigo, 422);
  const criado = await secretariado('/api/encaminhamentos', 'POST', { ...base, versao: jornada.versao, data: '2026-12-10', dataSolicitacao: '2026-11-28' });
  assert.equal(criado.codigo, 201, JSON.stringify(criado.conteudo));
  const protocolo = criado.conteudo.id;

  const conferirVisoes = async (esperado) => {
    const lista = (await secretariado('/api/encaminhamentos')).conteudo.encaminhamentos;
    const visoes = [lista.find((item) => item.id === protocolo)];
    for (const cliente of [paciente, profissional]) visoes.push((await estado(cliente)).referrals.find((item) => item.id === protocolo));
    for (const registro of visoes) {
      assert.ok(registro);
      assert.equal(registro.requestDate, '2026-11-28');
      assert.equal(registro.date, '2026-12-10');
      assert.equal(registro.destination, 'Cardiologia');
      assert.equal(registro.stageId, etapa.id);
      assert.equal(registro.journey, jornada.id);
      assert.equal(registro.updatedBy, 'João Lima');
      for (const [chave, valor] of Object.entries(esperado)) assert.equal(registro[chave], valor, chave);
    }
  };
  await conferirVisoes({ status: 'Solicitado', reason: '' });
  assert.equal((await estado(outroPaciente, 'PAC-002')).referrals.some((item) => item.id === protocolo), false);

  // A data da solicitação não muda conforme o encaminhamento evolui
  jornada = await jornadaAtual(jornada.id);
  assert.equal((await secretariado(`/api/encaminhamentos/${protocolo}`, 'PUT', { versao: jornada.versao, situacao: 'Aguardando agendamento', dataSolicitacao: '2026-12-01' })).codigo, 200);
  await conferirVisoes({ status: 'Aguardando agendamento', reason: '' });
  jornada = await jornadaAtual(jornada.id);
  assert.equal((await secretariado(`/api/encaminhamentos/${protocolo}`, 'PUT', { versao: jornada.versao, situacao: 'Realizado' })).codigo, 409);
  assert.equal((await secretariado(`/api/encaminhamentos/${protocolo}`, 'PUT', { versao: jornada.versao, situacao: 'Devolvido' })).codigo, 422);
  assert.equal((await secretariado(`/api/encaminhamentos/${protocolo}`, 'PUT', { versao: jornada.versao, situacao: 'Devolvido', motivo: 'Guia sem assinatura' })).codigo, 200);
  await conferirVisoes({ status: 'Devolvido', reason: 'Guia sem assinatura', owner: 'Secretariado' });
  // CT07: devolução avisa paciente e equipe com jornada, etapa, motivo, ação, responsável, autor e horário
  for (const cliente of [paciente, profissional, outroSecretariado]) {
    const avisos = (await avisosDaJornada(cliente, jornada.id)).filter((aviso) => aviso.title === 'Encaminhamento devolvido');
    assert.equal(avisos.length, 1);
    const [aviso] = avisos;
    assert.equal(aviso.referralId, protocolo);
    assert.equal(aviso.journeyTitle, 'Jornada de teste');
    assert.equal(aviso.stageTitle, etapa.title);
    assert.ok(aviso.patientName);
    assert.equal(aviso.reason, 'Guia sem assinatura');
    assert.ok(aviso.action);
    assert.equal(aviso.owner, 'Secretariado');
    assert.equal(aviso.actor, 'João Lima');
    assert.ok(Date.parse(aviso.at));
  }
  assert.deepEqual((await avisosDaJornada(secretariado, jornada.id)).filter((aviso) => aviso.title === 'Encaminhamento devolvido'), []);
  const evento = (await estado(paciente)).events.find((item) => item.type === 'referral' && item.protocol === protocolo && item.to === 'Devolvido');
  assert.equal(evento.requestDate, '2026-11-28');
  assert.equal(evento.from, 'Aguardando agendamento');

  // Se não mandar data da solicitação, assume o dia de hoje no cadastro
  jornada = await jornadaAtual(jornada.id);
  const semData = await secretariado('/api/encaminhamentos', 'POST', { ...base, destino: 'Nefrologia', versao: jornada.versao, data: '2026-12-20' });
  assert.equal(semData.codigo, 201, JSON.stringify(semData.conteudo));
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  assert.equal((await estado(paciente)).referrals.find((item) => item.id === semData.conteudo.id).requestDate, hoje);
});

// Bateria completa do CT07: avisos por destinatário, filtro pro Secretariado, sem duplicata e leitura individual
test('CT07/RF003: avisos por evento e destinatário, conteúdo completo, leitura e ausência de duplicatas', async () => {
  let jornada = await criar([{ nome: 'Exame de imagem', responsavel: 'Equipe hospitalar', preRequisitos: [] }]);
  const etapa = jornada.stages[0];
  const caminho = `/api/jornadas/${jornada.id}/etapas/${etapa.id}`;
  const nomePaciente = (await banco.query("SELECT nome FROM pacientes WHERE id='PAC-001'")).rows[0].nome;
  const avisosCom = async (cliente, titulo) => (await avisosDaJornada(cliente, jornada.id)).filter((aviso) => aviso.title === titulo);
  const conferirConteudo = (aviso, esperado) => {
    assert.equal(aviso.patientName, nomePaciente);
    assert.equal(aviso.journeyTitle, 'Jornada de teste');
    assert.equal(aviso.stageTitle, 'Exame de imagem');
    assert.equal(aviso.stageId, etapa.id);
    assert.equal(aviso.actor, 'Dra. Carla Reis');
    assert.ok(Date.parse(aviso.at));
    for (const [chave, valor] of Object.entries(esperado)) assert.equal(aviso[chave], valor, chave);
  };

  // Registro: paciente e equipe hospitalar recebem; autor, Secretariado e outro paciente não
  const pendencia = { motivo: 'Preparo não informado', acao: 'Confirmar jejum de 8 horas', responsavel: 'Paciente', prazo: '2026-12-15', bloqueante: true };
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Pendente', { pendencia }))).codigo, 200);
  for (const cliente of [paciente, outroProfissional]) {
    const avisos = await avisosCom(cliente, 'Pendência registrada');
    assert.equal(avisos.length, 1);
    conferirConteudo(avisos[0], { reason: pendencia.motivo, action: pendencia.acao, owner: 'Paciente', dueDate: '2026-12-15', readAt: null });
  }
  for (const cliente of [profissional, secretariado, outroSecretariado, outroPaciente]) assert.deepEqual(await avisosDaJornada(cliente, jornada.id), []);

  // Atualização: gera aviso novo; Secretariado entra na lista quando passa a ser responsável
  jornada = await jornadaAtual(jornada.id);
  const pendenciaId = jornada.stages[0].pending[0].id;
  const atualizada = { motivo: 'Guia de exame ausente', acao: 'Emitir a guia do exame', responsavel: 'Secretariado', prazo: '2026-12-12', bloqueante: true };
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Pendente', { pendenciaId: 'inexistente', pendencia: atualizada }))).codigo, 404);
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Pendente', { pendenciaId, pendencia: { ...atualizada, responsavel: 'Vizinho' } }))).codigo, 422);
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Pendente', { pendenciaId, pendencia: atualizada, resolverPendencia: true }))).codigo, 422);
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Pendente', { pendenciaId, pendencia: atualizada }))).codigo, 200);
  jornada = await jornadaAtual(jornada.id);
  assert.equal(jornada.stages[0].pending.length, 1);
  assert.equal(jornada.stages[0].pending[0].reason, atualizada.motivo);
  // Pro Secretariado o aviso vai sem o motivo clínico e com texto administrativo genérico
  const avisoAdministrativo = { reason: '', action: 'Conferir pendência atribuída ao Secretariado.' };
  const conteudoPara = (cliente, conteudo) => ([secretariado, outroSecretariado].includes(cliente) ? { ...conteudo, ...avisoAdministrativo } : conteudo);
  for (const cliente of [paciente, outroProfissional, secretariado, outroSecretariado]) {
    const avisos = await avisosCom(cliente, 'Pendência atualizada');
    assert.equal(avisos.length, 1);
    conferirConteudo(avisos[0], conteudoPara(cliente, { reason: atualizada.motivo, action: atualizada.acao, owner: 'Secretariado', dueDate: '2026-12-12' }));
  }
  assert.deepEqual(await avisosDaJornada(profissional, jornada.id), []);
  assert.deepEqual(await avisosDaJornada(outroPaciente, jornada.id), []);

  // Resolução: avisa o mesmo público e já grava o horário da resolução
  assert.equal((await profissional(caminho, 'PUT', dadosEtapa(jornada, 'Concluído', { resolverPendencia: true }))).codigo, 200);
  for (const cliente of [paciente, outroProfissional, secretariado, outroSecretariado]) {
    const avisos = await avisosCom(cliente, 'Pendência resolvida');
    assert.equal(avisos.length, 1);
    conferirConteudo(avisos[0], conteudoPara(cliente, { reason: atualizada.motivo, action: atualizada.acao, owner: 'Secretariado', status: 'Resolvida' }));
    assert.ok(Date.parse(avisos[0].resolvedAt));
  }

  // Sem duplicatas: fica só um aviso por evento e destinatário, mesmo chamando notificar de novo
  const doPaciente = await avisosDaJornada(paciente, jornada.id);
  assert.deepEqual(doPaciente.map((aviso) => aviso.title).sort(), ['Pendência atualizada', 'Pendência registrada', 'Pendência resolvida']);
  const { notificar } = require('../servidor/avisos.js');
  const ultimo = (await estado()).events.find((evento) => evento.journeyId === jornada.id && evento.title === 'Pendência resolvida');
  await notificar(banco, { id: jornada.id, paciente_id: 'PAC-001', titulo: jornada.titulo }, ultimo, { stageId: etapa.id, title: 'Pendência resolvida' });
  assert.equal((await avisosCom(paciente, 'Pendência resolvida')).length, 1);
  const contagem = await banco.query('SELECT usuario_id, evento_id, COUNT(*)::int AS n FROM notificacoes GROUP BY 1,2 HAVING COUNT(*) > 1');
  assert.deepEqual(contagem.rows, []);

  // Leitura individual: marcar como lido no paciente não mexe no aviso da equipe
  const [avisoPaciente] = await avisosCom(paciente, 'Pendência atualizada');
  assert.equal((await paciente(`/api/avisos/${avisoPaciente.id}/ler`, 'POST', {})).codigo, 200);
  assert.equal((await avisosCom(outroProfissional, 'Pendência atualizada'))[0].readAt, null);
  assert.equal((await secretariado(`/api/avisos/${avisoPaciente.id}/ler`, 'POST', {})).codigo, 404);
});

