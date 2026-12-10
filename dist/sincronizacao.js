// Parte que busca, salva e mantém atualizados os dados da tela
'use strict';

let atualizandoDados = false;
let salvandoAlteracao = false;

// Estrutura vazia pra quando ainda não tem nada carregado
function estadoVazio() {
  return { patient: { id: '', name: '', shortName: '', cns: '', unit: '' }, journeys: [], events: [], referrals: [] };
}

let ultimaLeitura = 0;
let lendoEstado = 0;

// Puxa do servidor o recorte certo pro perfil logado (gestor, secretariado ou paciente/profissional)
// Usa ultimaLeitura e sessaoDaLeitura pra descartar resposta atrasada se o usuário trocar de paciente ou conta
async function carregarEstado(pacienteId) {
  const sessaoDaLeitura = session;
  const leitura = ++ultimaLeitura;
  let dados;
  lendoEstado += 1;
  try {
    if (sessaoDaLeitura?.role === 'manager') {
      dados = { ...estadoVazio(), indicadores: await requisitarApi('/indicadores') };
    } else if (sessaoDaLeitura?.role === 'secretariat') {
      const { encaminhamentos } = await requisitarApi('/encaminhamentos');
      dados = { ...estadoVazio(), referrals: encaminhamentos };
    } else {
      const parametro = pacienteId || state.patient.id;
      dados = await requisitarApi('/estado' + (parametro ? '?paciente=' + encodeURIComponent(parametro) : ''));
      dados.referrals ||= [];
    }
    if (sessaoDaLeitura?.role !== 'manager') dados.notifications = await requisitarApi('/avisos');
  } catch (erro) {
    if (leitura !== ultimaLeitura || session !== sessaoDaLeitura) return false;
    throw erro;
  } finally {
    lendoEstado -= 1;
  }
  if (leitura !== ultimaLeitura || session !== sessaoDaLeitura) return false;
  state = dados;
  return true;
}

// Manda a alteração pro back, recarrega o snapshot e redesenha a tela
// Se der 409 (conflito de versão), fecha os modais e já puxa a versão mais nova do banco
async function salvarAlteracao(caminho, metodo, dados) {
  if (salvandoAlteracao) throw new Error('Aguarde a gravação em andamento.');
  salvandoAlteracao = true;
  try {
    const resposta = await requisitarApi(caminho, metodo, dados);
    await carregarEstado();
    renderAll();
    return resposta;
  } catch (erro) {
    if (erro.codigo === 409) {
      await carregarEstado();
      closeModal(); closeSituationModal();
      closeReferralModal();
      document.querySelector('#reuse-dialog').close();
      renderAll();
    }
    if (erro.codigo === 401) { session = null; state = estadoVazio(); showLogin(); }
    throw erro;
  } finally {
    salvandoAlteracao = false;
  }
}

// Confere ao abrir a página se já tem sessão válida no cookie e carrega a tela do perfil
async function iniciarAplicacao() {
  showLogin();
  try {
    session = (await requisitarApi('/sessao')).usuario;
    await carregarEstado();
    applySession();
  } catch (erro) {
    session = null;
    if (erro.codigo !== 401) {
      document.querySelector('#auth-error').textContent = erro.message;
      document.querySelector('#auth-error').hidden = false;
    }
  }
}

// Sincroniza no polling, ao voltar pra aba ou no botão Atualizar — pausa se o usuário tá com modal ou form aberto
async function atualizarDados(manual = false) {
  const editando = document.querySelector('.modal-backdrop.open, dialog[open], #professional-create.active, #notification-panel:not([hidden])');
  if (!session || atualizandoDados || lendoEstado || salvandoAlteracao || editando || document.hidden) return;
  atualizandoDados = true;
  try {
    if (!await carregarEstado()) return false;
    renderAll();
    return true;
  } catch (erro) {
    if (erro.codigo === 401) { session = null; state = estadoVazio(); showLogin(); }
    else if (manual) throw erro;
    return false;
  }
  finally { atualizandoDados = false; }
}
