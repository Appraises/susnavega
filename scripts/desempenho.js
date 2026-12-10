// Ensaio automatizado de desempenho (CT01 / RNF003): 1000 pacientes e trava de p95 <= 3000ms
'use strict';

const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { criarConexao, prepararBanco } = require('../servidor/banco.js');
const { criarAplicacao } = require('../servidor/servidor.js');

const TOTAL_PACIENTES = 1000;
const TOTAL_CONSULTAS = 30;
const LIMITE_P95_MS = 3000;

// Calcula o percentil (ex: p50, p95) em cima das amostras ordenadas
function percentil(valores, p) {
  const ordenados = [...valores].sort((a, b) => a - b);
  const indice = Math.min(ordenados.length - 1, Math.max(0, Math.ceil((p / 100) * ordenados.length) - 1));
  return ordenados[indice];
}

// Resume os tempos coletados em min, p50, p95, max e média
function resumir(tempos) {
  const soma = tempos.reduce((acc, item) => acc + item, 0);
  const ordenados = [...tempos].sort((a, b) => a - b);
  return {
    amostras: tempos.length,
    minMs: Number(ordenados[0].toFixed(2)),
    p50Ms: Number(percentil(tempos, 50).toFixed(2)),
    p95Ms: Number(percentil(tempos, 95).toFixed(2)),
    maxMs: Number(ordenados[ordenados.length - 1].toFixed(2)),
    mediaMs: Number((soma / tempos.length).toFixed(2)),
    brutosMs: tempos.map((item) => Number(item.toFixed(2)))
  };
}

// Insere em lotes de 200 os 1000 pacientes sintéticos, jornadas, etapas e eventos no banco de teste
async function popularMassaSintetica(banco) {
  const agora = new Date().toISOString();
  const pacientes = [];
  const jornadas = [];
  const etapas = [];
  const historicos = [];

  for (let i = 1; i <= TOTAL_PACIENTES; i += 1) {
    const sufixo = String(i).padStart(4, '0');
    const pacienteId = `PAC-CARGA-${sufixo}`;
    const nome = `Paciente Sintetico ${sufixo}`;
    const cns = `700000${sufixo}`;
    const dadosPaciente = { id: pacienteId, name: nome, shortName: nome, cns, birthDate: '1988-05-15', unit: 'Hospital Universitário' };
    pacientes.push([pacienteId, nome, cns, JSON.stringify(dadosPaciente)]);

    const jornadaId = `JOR-CARGA-${sufixo}`;
    jornadas.push([jornadaId, pacienteId, `Jornada Sintética ${sufixo}`, 'Acompanhamento', 'Hospital Universitário', '2026-11-01', 'Carga CT01', 'Ativa', 1, agora]);

    const etapa1Id = `ETP-${sufixo}-1`;
    const etapa2Id = `ETP-${sufixo}-2`;
    const dadosEtapa1 = { id: etapa1Id, title: 'Triagem inicial', status: 'Concluído', date: '2026-11-02', owner: 'Equipe hospitalar', location: 'Hospital Universitário', summary: 'Triagem sintética.', pending: [], prerequisites: [] };
    const dadosEtapa2 = { id: etapa2Id, title: 'Consulta de retorno', status: 'Agendado', date: '2026-12-10', owner: 'Especialista', location: 'Hospital Universitário', summary: 'Retorno sintético.', pending: [], prerequisites: [etapa1Id] };
    etapas.push([etapa1Id, jornadaId, 0, JSON.stringify(dadosEtapa1)]);
    etapas.push([etapa2Id, jornadaId, 1, JSON.stringify(dadosEtapa2)]);

    const evento = { id: `EVT-${sufixo}`, journeyId: jornadaId, title: 'Jornada criada', actor: 'Dra. Carla Reis', actorId: 'US-002', at: agora };
    historicos.push([evento.id, jornadaId, JSON.stringify(evento)]);
  }

  const conexao = await banco.connect();
  try {
    await conexao.query('BEGIN');
    for (let inicio = 0; inicio < pacientes.length; inicio += 200) {
      const lotePacientes = pacientes.slice(inicio, inicio + 200);
      const placeholders = lotePacientes.map((_, idx) => `($${idx * 4 + 1},$${idx * 4 + 2},$${idx * 4 + 3},$${idx * 4 + 4}::jsonb)`).join(',');
      await conexao.query(`INSERT INTO pacientes (id,nome,cns,dados) VALUES ${placeholders}`, lotePacientes.flat());

      const loteJornadas = jornadas.slice(inicio, inicio + 200);
      const phJornadas = loteJornadas.map((_, idx) => `($${idx * 10 + 1},$${idx * 10 + 2},$${idx * 10 + 3},$${idx * 10 + 4},$${idx * 10 + 5},$${idx * 10 + 6},$${idx * 10 + 7},$${idx * 10 + 8},$${idx * 10 + 9},$${idx * 10 + 10})`).join(',');
      await conexao.query(`INSERT INTO jornadas (id,paciente_id,titulo,tipo,unidade,inicio,objetivo,situacao,versao,atualizada_em) VALUES ${phJornadas}`, loteJornadas.flat());

      const loteEtapas = etapas.slice(inicio * 2, (inicio + 200) * 2);
      const phEtapas = loteEtapas.map((_, idx) => `($${idx * 4 + 1},$${idx * 4 + 2},$${idx * 4 + 3},$${idx * 4 + 4}::jsonb)`).join(',');
      await conexao.query(`INSERT INTO etapas (id,jornada_id,ordem,dados) VALUES ${phEtapas}`, loteEtapas.flat());

      const loteHistorico = historicos.slice(inicio, inicio + 200);
      const phHistorico = loteHistorico.map((_, idx) => `($${idx * 3 + 1},$${idx * 3 + 2},$${idx * 3 + 3}::jsonb)`).join(',');
      await conexao.query(`INSERT INTO historico (id,jornada_id,dados) VALUES ${phHistorico}`, loteHistorico.flat());
    }
    await conexao.query('COMMIT');
    await conexao.query('ANALYZE pacientes, jornadas, etapas, historico');
  } catch (erro) {
    await conexao.query('ROLLBACK');
    throw erro;
  } finally {
    conexao.release();
  }
}

// Mede 30 buscas paginadas (alternando nome e CNS) + 30 consultas completas de histórico
async function medirConsultas(endereco, cookie, indices) {
  const temposBusca = [];
  const temposHistorico = [];

  for (const numero of indices) {
    const sufixo = String(numero).padStart(4, '0');
    const termo = numero % 2 === 0 ? `700000${sufixo}` : `Sintetico ${sufixo}`;

    const inicioBusca = performance.now();
    const respBusca = await fetch(`${endereco}/api/pacientes?busca=${encodeURIComponent(termo)}&pagina=1`, { headers: { Cookie: cookie } });
    const dadosBusca = await respBusca.json();
    temposBusca.push(performance.now() - inicioBusca);
    if (respBusca.status !== 200 || !dadosBusca.pacientes?.length) {
      throw new Error(`Falha na busca sintética (${termo}): HTTP ${respBusca.status}`);
    }

    const inicioEstado = performance.now();
    const respEstado = await fetch(`${endereco}/api/estado?paciente=PAC-CARGA-${sufixo}`, { headers: { Cookie: cookie } });
    const dadosEstado = await respEstado.json();
    temposHistorico.push(performance.now() - inicioEstado);
    if (respEstado.status !== 200 || !dadosEstado.journeys?.length) {
      throw new Error(`Falha na consulta de histórico (PAC-CARGA-${sufixo}): HTTP ${respEstado.status}`);
    }
  }

  return { busca: resumir(temposBusca), historico: resumir(temposHistorico) };
}

// Cria um schema isolado no banco _test, sobe a API, mede rodada fria e aquecida e limpa tudo no final
async function executar() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Configure TEST_DATABASE_URL apontando para um banco terminado em _test.');
  if (!/_test$/.test(new URL(url).pathname)) throw new Error('TEST_DATABASE_URL deve apontar para um banco terminado em _test.');

  const esquema = 'desempenho_' + randomUUID().replaceAll('-', '');
  const administrador = criarConexao(url);
  let banco, servidor;

  try {
    await administrador.query(`CREATE SCHEMA ${esquema}`);
    banco = criarConexao(url, { options: `-c search_path=${esquema}` });
    await prepararBanco(banco);

    const inicioCarga = performance.now();
    await popularMassaSintetica(banco);
    const cargaMs = Number((performance.now() - inicioCarga).toFixed(2));

    servidor = criarAplicacao(banco).listen(0, '127.0.0.1');
    await new Promise((resolver) => servidor.once('listening', resolver));
    const endereco = `http://127.0.0.1:${servidor.address().port}`;

    const login = await fetch(`${endereco}/api/entrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'profissional@fluxsus.demo', senha: '123456' })
    });
    if (login.status !== 200) throw new Error(`Falha no login de benchmark: HTTP ${login.status}`);
    const cookie = login.headers.get('set-cookie').split(';')[0];

    const passo = Math.floor(TOTAL_PACIENTES / TOTAL_CONSULTAS);
    const indicesFrio = Array.from({ length: TOTAL_CONSULTAS }, (_, i) => Math.min(TOTAL_PACIENTES, i * passo + 1));
    const indicesAquecido = Array.from({ length: TOTAL_CONSULTAS }, (_, i) => Math.min(TOTAL_PACIENTES, i * passo + 1));

    const rodadaFria = await medirConsultas(endereco, cookie, indicesFrio);
    const rodadaAquecida = await medirConsultas(endereco, cookie, indicesAquecido);

    const aprovado = rodadaFria.busca.p95Ms <= LIMITE_P95_MS
      && rodadaFria.historico.p95Ms <= LIMITE_P95_MS
      && rodadaAquecida.busca.p95Ms <= LIMITE_P95_MS
      && rodadaAquecida.historico.p95Ms <= LIMITE_P95_MS;

    const relatorio = {
      protocolo: 'CT01 / RNF003',
      executadoEm: new Date().toISOString(),
      pacientesSinteticos: TOTAL_PACIENTES,
      consultasPorRodada: TOTAL_CONSULTAS,
      tempoCargaMs: cargaMs,
      limiteP95Ms: LIMITE_P95_MS,
      aprovado,
      semCachePrevio: rodadaFria,
      comCacheAquecido: rodadaAquecida
    };

    console.log(JSON.stringify(relatorio, null, 2));
    if (!aprovado) process.exitCode = 1;
  } finally {
    if (servidor) await new Promise((resolver) => servidor.close(resolver));
    if (banco) await banco.end();
    await administrador.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await administrador.end();
  }
}

executar().catch((erro) => {
  console.error('Falha no ensaio de desempenho CT01:', erro.message);
  process.exitCode = 1;
});
