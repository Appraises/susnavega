// Configura a API Express e liga cada rota às regras de negócio
'use strict';

const express = require('express');
const { join } = require('node:path');
const { criarConexao, prepararBanco, transacao } = require('./banco.js');
const { entrar, sair, identificarUsuario, cookieSessao, usuarioParaTela } = require('./autenticacao.js');
const { exigir, permitir } = require('./validacao.js');
const { listarAvisos, marcarAvisoComoLido } = require('./avisos.js');
const { importarResultado, confirmarReuso } = require('./resultados.js');
const { consultarEstado, buscarPacientes, consultarIndicadores, consultarDetalhesIndicador } = require('./consultas.js');
const { criarJornada, atualizarEtapa, alterarSituacao } = require('./jornadas.js');
const { listarLocais, salvarLocal } = require('./locais.js');
const {
  listarEncaminhamentos, listarOpcoes, buscarPacientesEncaminhamento, listarJornadasEncaminhamento,
  listarEtapasEncaminhamento, salvarEncaminhamento
} = require('./encaminhamentos.js');

// Monta os middlewares de segurança, rotas, arquivos estáticos e erros
function criarAplicacao(banco, opcoes = {}) {
  const aplicacao = express();
  const tentativas = new Map();
  const registrarLog = opcoes.registrarLog || ((registro) => {
    const linha = JSON.stringify(registro);
    if (registro.nivel === 'erro') console.error(linha);
    else console.warn(linha);
  });
  aplicacao.disable('x-powered-by');
  // Atrás do proxy HTTPS da hospedagem (Render/Railway), o protocolo real chega em X-Forwarded-Proto
  if (opcoes.confiarProxy) aplicacao.set('trust proxy', 1);
  aplicacao.use((requisicao, resposta, proximo) => {
    resposta.set('X-Content-Type-Options', 'nosniff');
    resposta.set('Referrer-Policy', 'same-origin');
    resposta.set('X-Frame-Options', 'DENY');
    if (requisicao.path.startsWith('/api/')) resposta.set('Cache-Control', 'no-store');
    proximo();
  });
  // Healthcheck rápido pra ver se o servidor tá conseguindo falar com o banco
  aplicacao.get('/api/saude', async (requisicao, resposta) => {
    await banco.query('SELECT 1');
    resposta.json({ situacao: 'disponivel', banco: 'PostgreSQL' });
  });
  // Barra mutações sem JSON ou que vierem de outra origem (anti-CSRF)
  aplicacao.use('/api', (requisicao, resposta, proximo) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(requisicao.method)) {
      exigir(requisicao.is('application/json'), 'Envie os dados como JSON.', 415);
      const origem = requisicao.get('origin');
      exigir(!origem || origem === `${requisicao.protocol}://${requisicao.get('host')}`, 'Origem da requisição não permitida.', 403);
      exigir(requisicao.get('sec-fetch-site') !== 'cross-site', 'Origem da requisição não permitida.', 403);
    }
    proximo();
  });
  aplicacao.use(express.json({ limit: '100kb' }));
  // Conta tentativas erradas de login por IP e trava por 15 min se passar de 15 falhas
  // Se acertar a senha, zera a contagem e devolve o cookie de sessão
  aplicacao.post('/api/entrar', async (requisicao, resposta) => {
    const chave = requisicao.ip;
    const agora = Date.now();
    for (const [endereco, tentativa] of tentativas) if (tentativa.ate < agora) tentativas.delete(endereco);
    const tentativa = tentativas.get(chave) || { quantidade: 0, ate: agora + 15 * 60 * 1000 };
    exigir(tentativa.quantidade < 15, 'Muitas tentativas. Aguarde 15 minutos.', 429);
    tentativa.quantidade += 1;
    tentativas.set(chave, tentativa);
    const acesso = await entrar(banco, requisicao.body || {});
    tentativas.delete(chave);
    resposta.set('Set-Cookie', cookieSessao(acesso.token, opcoes.cookieSeguro));
    resposta.json({ usuario: usuarioParaTela(acesso.usuario) });
  });
  // Daqui pra baixo precisa estar autenticado: puxa o usuário pelo cookie
  aplicacao.use('/api', async (requisicao, resposta, proximo) => {
    requisicao.usuario = await identificarUsuario(banco, requisicao);
    proximo();
  });
  // Rotas de sessão, busca de pacientes e leitura do estado
  aplicacao.get('/api/sessao', (requisicao, resposta) => resposta.json({ usuario: usuarioParaTela(requisicao.usuario) }));
  aplicacao.post('/api/sair', async (requisicao, resposta) => {
    await sair(banco, requisicao);
    resposta.set('Set-Cookie', cookieSessao('', opcoes.cookieSeguro)).json({ mensagem: 'Sessão encerrada.' });
  });
  aplicacao.get('/api/pacientes', async (requisicao, resposta) => resposta.json(await buscarPacientes(banco, requisicao.usuario, requisicao.query.busca, requisicao.query.pagina)));
  aplicacao.get('/api/estado', async (requisicao, resposta) => {
    const estado = await transacao(banco, async (conexao) => {
      await conexao.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return consultarEstado(conexao, requisicao.usuario, requisicao.query.paciente);
    });
    resposta.json(estado);
  });
  // Rotas do Secretariado pros encaminhamentos internos
  aplicacao.get('/api/encaminhamentos/opcoes', async (requisicao, resposta) => {
    resposta.json({ opcoes: await listarOpcoes(banco, requisicao.usuario) });
  });
  aplicacao.post('/api/encaminhamentos/pacientes/busca', async (requisicao, resposta) => {
    const { busca, pagina } = requisicao.body || {};
    resposta.json(await buscarPacientesEncaminhamento(banco, requisicao.usuario, busca, pagina));
  });
  aplicacao.get('/api/encaminhamentos/pacientes/:pacienteId/jornadas', async (requisicao, resposta) => {
    resposta.json(await listarJornadasEncaminhamento(banco, requisicao.usuario, requisicao.params.pacienteId));
  });
  aplicacao.get('/api/encaminhamentos/pacientes/:pacienteId/jornadas/:jornadaId/etapas', async (requisicao, resposta) => {
    const { pacienteId, jornadaId } = requisicao.params;
    resposta.json(await listarEtapasEncaminhamento(banco, requisicao.usuario, pacienteId, jornadaId));
  });
  aplicacao.get('/api/encaminhamentos', async (requisicao, resposta) => {
    resposta.json({ encaminhamentos: await listarEncaminhamentos(banco, requisicao.usuario) });
  });
  aplicacao.post('/api/encaminhamentos', async (requisicao, resposta) => {
    const resultado = await transacao(banco, (conexao) => salvarEncaminhamento(conexao, requisicao.usuario, requisicao.body || {}));
    resposta.status(201).json(resultado);
  });
  aplicacao.put('/api/encaminhamentos/:id', async (requisicao, resposta) => {
    const resultado = await transacao(banco, (conexao) => salvarEncaminhamento(conexao, requisicao.usuario, requisicao.body || {}, requisicao.params.id));
    resposta.json(resultado);
  });
  // Ações do profissional em cima de jornadas (todas dentro de transação)
  aplicacao.post('/api/jornadas', async (requisicao, resposta) => {
    const id = await transacao(banco, (conexao) => criarJornada(conexao, requisicao.usuario, requisicao.body || {}));
    resposta.status(201).json({ id });
  });
  aplicacao.put('/api/jornadas/:jornada/etapas/:etapa', async (requisicao, resposta) => {
    const id = await transacao(banco, (conexao) => atualizarEtapa(conexao, requisicao.usuario, requisicao.params.jornada, requisicao.params.etapa, requisicao.body || {}));
    resposta.json({ id });
  });
  aplicacao.post('/api/jornadas/:jornada/situacao', async (requisicao, resposta) => {
    const id = await transacao(banco, (conexao) => alterarSituacao(conexao, requisicao.usuario, requisicao.params.jornada, requisicao.body || {}));
    resposta.json({ id });
  });
  // Listagem e marcação de leitura dos avisos do usuário logado
  aplicacao.get('/api/avisos', async (requisicao, resposta) => {
    permitir(requisicao.usuario, 'paciente', 'profissional', 'secretariado');
    resposta.json(await listarAvisos(banco, requisicao.usuario));
  });
  aplicacao.post('/api/avisos/:id/ler', async (requisicao, resposta) => {
    permitir(requisicao.usuario, 'paciente', 'profissional', 'secretariado');
    const aviso = await marcarAvisoComoLido(banco, requisicao.usuario, requisicao.params.id);
    exigir(aviso, 'Aviso não encontrado.', 404);
    resposta.json({ lidoEm: aviso.lida_em });
  });
  // Importação de resultados sintéticos (FHIR) e confirmação de reúso
  aplicacao.post('/api/resultados', async (requisicao, resposta) => {
    const resultado = await transacao(banco, (conexao) => importarResultado(conexao, requisicao.usuario, requisicao.body || {}));
    resposta.status(201).json(resultado);
  });
  aplicacao.post('/api/jornadas/:jornada/etapas/:etapa/reuso', async (requisicao, resposta) => {
    const { jornada, etapa } = requisicao.params;
    const id = await transacao(banco, (conexao) => confirmarReuso(conexao, requisicao.usuario, jornada, etapa, requisicao.body || {}));
    resposta.status(201).json({ id });
  });
  // Indicadores agregados exclusivos do perfil Gestão
  aplicacao.get('/api/indicadores', async (requisicao, resposta) => {
    const dados = await transacao(banco, async (conexao) => {
      await conexao.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return consultarIndicadores(conexao, requisicao.usuario);
    });
    resposta.json(dados);
  });
  aplicacao.get('/api/indicadores/detalhes', async (requisicao, resposta) => {
    const { grupo, situacao } = requisicao.query;
    resposta.json(await consultarDetalhesIndicador(banco, requisicao.usuario, grupo, situacao));
  });
  aplicacao.get('/api/locais', async (requisicao, resposta) => {
    resposta.json({ locais: await listarLocais(banco, requisicao.usuario) });
  });
  aplicacao.post('/api/locais', async (requisicao, resposta) => {
    resposta.status(201).json(await salvarLocal(banco, requisicao.usuario, requisicao.body || {}));
  });
  aplicacao.put('/api/locais/:id', async (requisicao, resposta) => {
    resposta.json(await salvarLocal(banco, requisicao.usuario, requisicao.body || {}, requisicao.params.id));
  });
  // Fallback 404 pra qualquer rota /api que não existe
  aplicacao.use('/api', (requisicao, resposta) => resposta.status(404).json({ mensagem: 'Operação não encontrada.' }));
  // Entrega os arquivos estáticos do front que ficam em dist/
  aplicacao.use(express.static(join(__dirname, '../dist'), { dotfiles: 'deny', index: 'index.html' }));
  // Converte erros em resposta HTTP e registra log estruturado pra 403, 429 e 500
  aplicacao.use((erro, requisicao, resposta, proximo) => {
    const codigo = erro.codigo || (erro.type === 'entity.too.large' ? 413 : erro.type === 'entity.parse.failed' ? 400 : 500);
    if (codigo === 403 || codigo === 429 || codigo === 500) {
      registrarLog({
        nivel: codigo === 500 ? 'erro' : 'aviso',
        evento: codigo === 500 ? 'erro_interno' : codigo === 429 ? 'limite_tentativas' : 'acesso_negado',
        status: codigo,
        metodo: requisicao.method,
        caminho: requisicao.path,
        usuarioId: requisicao.usuario?.id || null,
        perfil: requisicao.usuario?.perfil || null,
        motivo: erro.message,
        em: new Date().toISOString()
      });
    }
    resposta.status(codigo).json({ mensagem: codigo === 500 ? 'Não foi possível concluir a operação.' : erro.message });
  });
  return aplicacao;
}

// Prepara o banco e sobe o servidor na porta e endereço configurados
async function iniciarServidor() {
  const banco = criarConexao();
  await prepararBanco(banco);
  const aplicacao = criarAplicacao(banco, {
    cookieSeguro: process.env.COOKIE_SEGURO === 'true',
    confiarProxy: process.env.CONFIAR_PROXY === 'true'
  });
  const porta = Number(process.env.PORTA || process.env.PORT || 4175);
  const endereco = process.env.ENDERECO || '127.0.0.1';
  const servidor = aplicacao.listen(porta, endereco, () => console.log(`FLUXSUS disponível em http://${endereco}:${porta}`));
  servidor.on('error', async (erro) => { console.error('Não foi possível abrir a porta:', erro.message); await banco.end(); process.exitCode = 1; });
  for (const sinal of ['SIGINT', 'SIGTERM']) process.once(sinal, () => servidor.close(async () => { await banco.end(); }));
}

// Só sobe o servidor se esse arquivo for rodado direto (nos testes a gente só importa criarAplicacao)
if (require.main === module) iniciarServidor().catch((erro) => { console.error('Falha ao iniciar:', erro.message); process.exitCode = 1; });
module.exports = { criarAplicacao };
