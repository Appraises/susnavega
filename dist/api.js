// Com cookie HttpOnly o navegador manda a sessão direto, sem expor o token pro JS da tela
'use strict';

// Manda o request pra API com cookie same-origin, lê o JSON e transforma erros HTTP em mensagem pra tela
async function requisitarApi(caminho, metodo = 'GET', dados) {
  let resposta;
  try {
    resposta = await fetch(`/api${caminho}`, {
      method: metodo,
      credentials: 'same-origin',
      headers: dados === undefined ? {} : { 'Content-Type': 'application/json' },
      body: dados === undefined ? undefined : JSON.stringify(dados)
    });
  } catch {
    throw new Error('Não foi possível acessar o servidor. Confira a conexão e tente novamente.');
  }
  const conteudo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    const erro = new Error(conteudo.mensagem || 'Não foi possível concluir a operação.');
    erro.codigo = resposta.status;
    throw erro;
  }
  return conteudo;
}
