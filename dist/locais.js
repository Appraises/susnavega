'use strict';

const listaDeLocaisGestao = document.getElementById('locations-list');
const statusDeLocaisGestao = document.getElementById('locations-status');
const formularioLocal = document.getElementById('location-form');
const dialogoLocal = document.getElementById('manager-location-dialog');
const adicionarLocal = document.getElementById('add-location');
const erroLocal = document.getElementById('location-error');
let locaisDaGestao = [];
let sessaoDoCatalogo = null;
let leituraDoCatalogo = null;
let catalogoCarregado = false;
let salvandoLocal = false;
let localEditadoId = null;

function linkPublicoLocal(valor) {
  if (!/^https?:\/\//i.test(valor)) return '';
  try {
    const endereco = new URL(valor);
    if (['https:', 'http:'].includes(endereco.protocol) && endereco.hostname && !endereco.username && !endereco.password) return endereco.href;
  } catch {
    return '';
  }
  return '';
}

function anunciarLocais(mensagem, erro = false) {
  statusDeLocaisGestao.textContent = mensagem;
  statusDeLocaisGestao.classList.toggle('is-error', erro);
}

function renderizarLocaisGestao() {
  const foco = document.activeElement?.dataset.editarLocal;
  const itens = [...locaisDaGestao].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((local) => {
    const item = document.createElement('li');
    const nome = document.createElement('strong');
    nome.textContent = local.nome;
    item.append(nome);
    const endereco = linkPublicoLocal(local.link);
    if (endereco) {
      const link = document.createElement('a');
      link.className = 'locations-link';
      link.href = endereco;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Abrir localização';
      link.setAttribute('aria-label', `Abrir localização de ${local.nome}`);
      item.append(link);
    }
    const editar = document.createElement('button');
    editar.className = 'ghost-button';
    editar.type = 'button';
    editar.dataset.editarLocal = local.id;
    editar.textContent = 'Editar';
    editar.setAttribute('aria-label', `Editar ${local.nome}`);
    item.append(editar);
    return item;
  });
  listaDeLocaisGestao.replaceChildren(...itens);
  if (foco) listaDeLocaisGestao.querySelector(`[data-editar-local="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
}

async function carregarLocaisGestao() {
  if (session?.role !== 'manager' || salvandoLocal) return;
  const perfil = session;
  if (sessaoDoCatalogo !== perfil) {
    sessaoDoCatalogo = perfil;
    locaisDaGestao = [];
    leituraDoCatalogo = null;
    catalogoCarregado = false;
    renderizarLocaisGestao();
  }
  if (leituraDoCatalogo) return;
  const consulta = requisitarApi('/locais');
  leituraDoCatalogo = consulta;
  if (!catalogoCarregado) anunciarLocais('Carregando locais…');
  try {
    const { locais } = await consulta;
    if (session !== perfil || leituraDoCatalogo !== consulta) return;
    if (!catalogoCarregado || JSON.stringify(locais) !== JSON.stringify(locaisDaGestao)) {
      locaisDaGestao = locais;
      renderizarLocaisGestao();
    }
    catalogoCarregado = true;
    anunciarLocais(locais.length ? '' : 'Nenhum local cadastrado.');
  } catch (erro) {
    if (session === perfil && leituraDoCatalogo === consulta) anunciarLocais(erro.message, true);
  } finally {
    if (leituraDoCatalogo === consulta) leituraDoCatalogo = null;
  }
}

function abrirFormularioLocal(local) {
  if (session?.role !== 'manager' || salvandoLocal) return;
  localEditadoId = local?.id ?? null;
  document.getElementById('location-dialog-title').textContent = local ? 'Editar local' : 'Adicionar local';
  const nome = document.getElementById('location-name');
  nome.value = local?.nome || '';
  document.getElementById('location-link').value = local?.link || '';
  erroLocal.hidden = true;
  dialogoLocal.showModal();
  nome.focus();
}

adicionarLocal.addEventListener('click', () => abrirFormularioLocal(null));
listaDeLocaisGestao.addEventListener('click', (evento) => {
  const botao = evento.target.closest('[data-editar-local]');
  if (!botao) return;
  const local = locaisDaGestao.find((item) => String(item.id) === botao.dataset.editarLocal);
  if (local) abrirFormularioLocal(local);
});
document.getElementById('cancel-location').addEventListener('click', () => {
  if (!salvandoLocal) dialogoLocal.close();
});
dialogoLocal.addEventListener('cancel', (evento) => {
  if (salvandoLocal) evento.preventDefault();
});
formularioLocal.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (session?.role !== 'manager' || salvandoLocal) return;
  const perfil = session;
  const id = localEditadoId;
  const dados = Object.fromEntries(new FormData(formularioLocal));
  dados.nome = dados.nome.trim();
  dados.link = dados.link.trim();
  if (!dados.nome || (dados.link && !linkPublicoLocal(dados.link))) {
    erroLocal.textContent = dados.nome ? 'Informe um endereço HTTP ou HTTPS válido.' : 'Informe o nome do local.';
    erroLocal.hidden = false;
    return;
  }
  salvandoLocal = true;
  leituraDoCatalogo = null;
  const botao = formularioLocal.querySelector('[type="submit"]');
  botao.disabled = true;
  formularioLocal.setAttribute('aria-busy', 'true');
  erroLocal.hidden = true;
  try {
    const local = await requisitarApi(id === null ? '/locais' : `/locais/${encodeURIComponent(id)}`, id === null ? 'POST' : 'PUT', dados);
    if (session !== perfil) return;
    locaisDaGestao = locaisDaGestao.filter((item) => item.id !== local.id).concat(local);
    renderizarLocaisGestao();
    anunciarLocais(id === null ? 'Local cadastrado.' : 'Local atualizado.');
    dialogoLocal.close();
    listaDeLocaisGestao.querySelector(`[data-editar-local="${CSS.escape(String(local.id))}"]`)?.focus({ preventScroll: true });
  } catch (erro) {
    if (session !== perfil) return;
    erroLocal.textContent = erro.message;
    erroLocal.hidden = false;
  } finally {
    salvandoLocal = false;
    botao.disabled = false;
    formularioLocal.removeAttribute('aria-busy');
  }
});

async function preencherLocaisDaJornada() {
  if (session?.role !== 'professional') return;
  const perfil = session;
  try {
    const { locais } = await requisitarApi('/locais');
    if (session !== perfil || !document.getElementById('professional-create').classList.contains('active') || !locais.length) return;
    const campo = document.getElementById('journey-unit');
    const anterior = campo.selectedOptions[0];
    const escolha = locais.find((local) => anterior?.dataset.localId === String(local.id))
      || locais.find((local) => anterior?.value === local.nome);
    campo.replaceChildren(...locais.map((local) => {
      const opcao = new Option(local.nome, local.nome, false, local === escolha);
      opcao.dataset.localId = local.id;
      return opcao;
    }));
    renderCreateSummary();
  } catch {
    // As opções que já estavam no formulário continuam disponíveis.
  }
}
