'use strict';

const { randomUUID } = require('node:crypto');
const { exigir, permitir, texto } = require('./validacao.js');

function linkDoLocal(valor) {
  const link = texto(valor, 'link do local', false);
  if (!link) return '';
  const url = URL.parse(link);
  exigir(/^https?:\/\//i.test(link) && url && ['https:', 'http:'].includes(url.protocol)
    && url.hostname && !url.username && !url.password, 'Informe um link válido começando com https:// ou http://.');
  return url.href;
}

async function listarLocais(conexao, usuario) {
  permitir(usuario, 'gestor', 'profissional');
  const consulta = await conexao.query('SELECT id, nome, link FROM locais ORDER BY lower(nome), id');
  return consulta.rows;
}

async function salvarLocal(conexao, usuario, dados, id = null) {
  permitir(usuario, 'gestor');
  const nome = texto(dados.nome, 'nome do local', true, 150);
  const link = linkDoLocal(dados.link);
  try {
    const resultado = id
      ? await conexao.query('UPDATE locais SET nome=$1, link=$2 WHERE id=$3 RETURNING id, nome, link', [nome, link, id])
      : await conexao.query('INSERT INTO locais (nome,link,id) VALUES ($1,$2,$3) RETURNING id, nome, link', [nome, link, `LOC-${randomUUID()}`]);
    exigir(resultado.rowCount, 'Local não encontrado.', 404);
    return resultado.rows[0];
  } catch (erro) {
    if (erro.code === '23505' && erro.constraint === 'locais_nome') {
      exigir(false, 'Já existe um local com esse nome.', 409);
    }
    throw erro;
  }
}

async function unidadeDaJornada(conexao, dados) {
  if (dados.localId !== undefined && dados.localId !== null && dados.localId !== '') {
    const id = texto(dados.localId, 'local', true, 100);
    const consulta = await conexao.query('SELECT id, nome FROM locais WHERE id=$1', [id]);
    exigir(consulta.rowCount, 'Selecione um local cadastrado.', 422);
    return consulta.rows[0];
  }
  const nome = texto(dados.unidade, 'unidade', true, 150);
  const consulta = await conexao.query('SELECT id, nome FROM locais WHERE lower(nome)=lower($1)', [nome]);
  return consulta.rows[0] || { id: null, nome };
}

async function vincularLocaisExistentes(conexao) {
  await conexao.query(`
    WITH nomes AS (
      SELECT btrim(unidade) AS nome FROM jornadas WHERE local_id IS NULL
      UNION
      SELECT btrim(dados->>'location') FROM etapas WHERE local_id IS NULL
    ), distintos AS (
      SELECT DISTINCT ON (lower(nome)) nome FROM nomes WHERE nome <> '' ORDER BY lower(nome), nome
    )
    INSERT INTO locais (id, nome)
    SELECT 'LOC-' || md5(lower(nome)), nome FROM distintos ON CONFLICT DO NOTHING;

    UPDATE jornadas j SET local_id = l.id FROM locais l
    WHERE j.local_id IS NULL AND lower(btrim(j.unidade)) = lower(l.nome);

    UPDATE etapas e SET local_id = l.id FROM locais l
    WHERE e.local_id IS NULL AND lower(btrim(e.dados->>'location')) = lower(l.nome);
  `);
}

module.exports = { listarLocais, salvarLocal, unidadeDaJornada, vincularLocaisExistentes };
