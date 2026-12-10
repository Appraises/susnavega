// Cuida do login, sessão e dados do perfil que vão pra tela
'use strict';

const { randomBytes, createHash, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { exigir, texto, permitir } = require('./validacao.js');
const calcularSenha = promisify(scrypt);
const DURACAO_SESSAO = 8 * 60 * 60;
const PREFIXO_COOKIE = 'fluxsus_jornada_sessao=';

// Salva no banco só o hash do token, nunca o valor puro do cookie
function resumirToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

// Senha nunca fica em texto puro: a gente compara o hash com salt
// Depois gera um token aleatório e guarda só o hash dele no banco
async function entrar(banco, dados) {
  const email = texto(dados.email, 'usuário', true, 150).toLowerCase();
  const senha = texto(dados.senha, 'senha', true, 200);
  const consulta = await banco.query('SELECT * FROM usuarios WHERE email = $1', [email]);
  const usuario = consulta.rows[0];
  const resumo = await calcularSenha(senha, usuario?.sal || 'usuario-inexistente', 64);
  exigir(usuario && timingSafeEqual(resumo, Buffer.from(usuario.senha_hash, 'hex')), 'Confira o usuário e a senha.', 401);
  permitir(usuario, 'paciente', 'profissional', 'secretariado', 'gestor');
  const token = randomBytes(32).toString('hex');
  await banco.query('DELETE FROM sessoes WHERE expira_em <= $1', [Date.now()]);
  await banco.query('INSERT INTO sessoes VALUES ($1,$2,$3)', [resumirToken(token), usuario.id, Date.now() + DURACAO_SESSAO * 1000]);
  return { token, usuario };
}

// Puxa o cookie de sessão que veio no cabeçalho do navegador
function lerToken(requisicao) {
  return (requisicao.headers.cookie || '').split(';').map((parte) => parte.trim()).find((parte) => parte.startsWith(PREFIXO_COOKIE))?.slice(PREFIXO_COOKIE.length) || '';
}

// Checa se o cookie bate com uma sessão ativa e retorna o usuário
async function identificarUsuario(banco, requisicao) {
  const token = lerToken(requisicao);
  const consulta = token && await banco.query('SELECT u.* FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = $1 AND s.expira_em > $2', [resumirToken(token), Date.now()]);
  const usuario = consulta?.rows?.[0];
  exigir(usuario, 'Entre para acessar o sistema.', 401);
  return usuario;
}

// Apaga a sessão ligada a esse cookie no logout
async function sair(banco, requisicao) {
  await banco.query('DELETE FROM sessoes WHERE token_hash = $1', [resumirToken(lerToken(requisicao))]);
}

// Monta o Set-Cookie com as flags de segurança e validade da sessão
function cookieSessao(token, seguro = false) {
  return `${PREFIXO_COOKIE}${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? DURACAO_SESSAO : 0}${seguro ? '; Secure' : ''}`;
}

// Traduz o perfil do banco pro formato que o front espera
function usuarioParaTela(usuario) {
  const perfis = { paciente: 'patient', profissional: 'professional', secretariado: 'secretariat', gestor: 'manager' };
  const rotulos = { paciente: 'Paciente', profissional: 'Profissional de Saúde', secretariado: 'Secretariado', gestor: 'Gestão hospitalar' };
  return { id: usuario.id, role: perfis[usuario.perfil], name: usuario.nome, label: rotulos[usuario.perfil], initials: usuario.nome.split(' ').filter(Boolean).slice(0, 2).map((parte) => parte[0]).join('') };
}

module.exports = { entrar, identificarUsuario, sair, cookieSessao, usuarioParaTela };
