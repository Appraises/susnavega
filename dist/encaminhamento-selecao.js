// Autocomplete paginado de paciente -> jornada -> etapa no modal de novo encaminhamento do Secretariado
'use strict';

const selecaoEncaminhamento = (() => {
  const seletor = document.getElementById('referral-patient-picker');
  const busca = document.getElementById('referral-patient');
  const sugestoes = document.getElementById('referral-patient-suggestions');
  const lista = document.getElementById('referral-patient-results');
  const jornada = document.getElementById('referral-journey');
  const etapa = document.getElementById('referral-stage');
  const situacao = document.getElementById('referral-selection-status');
  const paginacao = document.getElementById('referral-selection-pagination');
  const anterior = document.getElementById('referral-patient-previous');
  const proxima = document.getElementById('referral-patient-next');
  const enviar = document.getElementById('referral-submit');
  let pacienteSelecionado = null;
  let pacientesEncontrados = [];
  let opcaoAtiva = -1;
  let versaoJornada = null;
  let paginaAtual = 1;
  let leitura = 0;
  let temporizador;

  // Popula um select com a opção placeholder e desabilita se não veio nenhum item
  function preencher(campo, mensagem, registros = [], rotulo = 'nome') {
    campo.replaceChildren(new Option(mensagem, ''), ...registros.map((item) => new Option(item[rotulo], item.id)));
    campo.disabled = !registros.length;
  }

  // Reseta o select de etapas e trava o botão de enviar até escolher uma etapa válida
  function limparEtapas(mensagem = 'Selecione uma jornada primeiro') {
    preencher(etapa, mensagem);
    versaoJornada = null;
    enviar.disabled = true;
  }

  // Abre ou fecha a lista de sugestões de pacientes mantendo os atributos ARIA em dia
  function mostrarSugestoes(exibir) {
    sugestoes.hidden = !exibir;
    busca.setAttribute('aria-expanded', String(exibir));
    if (!exibir) {
      lista.children[opcaoAtiva]?.setAttribute('aria-selected', 'false');
      opcaoAtiva = -1;
      busca.removeAttribute('aria-activedescendant');
    }
  }

  // Limpa a seleção anterior sempre que o Secretariado começa uma busca nova
  function prepararBusca() {
    pacienteSelecionado = null;
    pacientesEncontrados = [];
    mostrarSugestoes(false);
    lista.replaceChildren();
    preencher(jornada, 'Selecione um paciente primeiro');
    limparEtapas();
    paginacao.hidden = true;
    situacao.textContent = '';
  }

  // Busca pacientes por nome ou prefixo do CPF com paginação e descarta resposta atrasada
  async function buscarPacientes(pagina = 1) {
    const consulta = ++leitura;
    const termo = busca.value.trim();
    prepararBusca();
    if (!termo) return;
    situacao.textContent = 'Buscando pacientes…';
    try {
      const resultado = await requisitarApi('/encaminhamentos/pacientes/busca', 'POST', { busca: termo, pagina });
      if (consulta !== leitura) return;
      paginaAtual = resultado.pagina;
      pacientesEncontrados = resultado.pacientes;
      lista.replaceChildren(...pacientesEncontrados.map(({ nome }, indice) => {
        const opcao = document.createElement('li');
        opcao.id = `referral-patient-result-${indice}`;
        opcao.dataset.pacientePosicao = indice;
        opcao.setAttribute('role', 'option');
        opcao.setAttribute('aria-selected', 'false');
        opcao.textContent = nome;
        return opcao;
      }));
      anterior.hidden = paginaAtual === 1;
      proxima.hidden = !resultado.temProxima;
      paginacao.hidden = anterior.hidden && proxima.hidden;
      mostrarSugestoes(seletor.contains(document.activeElement) && (pacientesEncontrados.length > 0 || !paginacao.hidden));
      situacao.textContent = pacientesEncontrados.length ? '' : 'Nenhum paciente encontrado. Confira o nome ou CPF.';
    } catch (erro) {
      if (consulta !== leitura) return;
      situacao.textContent = erro.message;
    }
  }

  function caminhoPaciente() {
    return `/encaminhamentos/pacientes/${encodeURIComponent(pacienteSelecionado.id)}/jornadas`;
  }

  // Ao escolher o paciente na lista, busca na API só as jornadas abertas com etapa encaminhável
  async function escolherPaciente(indice) {
    const paciente = pacientesEncontrados[indice];
    if (!paciente) return;
    const consulta = ++leitura;
    pacienteSelecionado = paciente;
    busca.value = paciente.nome;
    mostrarSugestoes(false);
    busca.focus();
    preencher(jornada, 'Buscando jornadas…');
    limparEtapas();
    situacao.textContent = 'Buscando as jornadas do paciente…';
    try {
      const { jornadas } = await requisitarApi(caminhoPaciente());
      if (consulta !== leitura) return;
      preencher(jornada, jornadas.length ? 'Selecione uma jornada' : 'Nenhuma jornada disponível', jornadas, 'titulo');
      situacao.textContent = jornadas.length ? 'Selecione uma jornada para ver suas etapas.' : 'Este paciente não tem jornadas com etapas disponíveis para encaminhamento.';
    } catch (erro) {
      if (consulta !== leitura) return;
      preencher(jornada, 'Jornadas indisponíveis');
      situacao.textContent = erro.message;
    }
  }

  jornada.addEventListener('change', async () => {
    const consulta = ++leitura;
    const escolhida = Boolean(jornada.value);
    limparEtapas(escolhida ? 'Buscando etapas…' : 'Selecione uma jornada primeiro');
    situacao.textContent = escolhida ? 'Buscando as etapas da jornada…' : 'Selecione uma jornada para ver suas etapas.';
    if (!escolhida) return;
    try {
      const { etapas, versaoJornada: versao } = await requisitarApi(`${caminhoPaciente()}/${encodeURIComponent(jornada.value)}/etapas`);
      if (consulta !== leitura) return;
      preencher(etapa, etapas.length ? 'Selecione uma etapa' : 'Nenhuma etapa disponível', etapas);
      versaoJornada = versao;
      situacao.textContent = etapas.length ? 'Selecione a etapa que receberá o encaminhamento.' : 'Esta jornada não tem etapas disponíveis para encaminhamento.';
    } catch (erro) {
      if (consulta !== leitura) return;
      preencher(etapa, 'Etapas indisponíveis');
      situacao.textContent = erro.message;
    }
  });

  etapa.addEventListener('change', () => {
    enviar.disabled = !etapa.value || !versaoJornada;
    situacao.textContent = etapa.value ? '' : 'Selecione a etapa que receberá o encaminhamento.';
  });
  busca.addEventListener('input', () => {
    leitura += 1;
    clearTimeout(temporizador);
    prepararBusca();
    if (busca.value.trim()) temporizador = setTimeout(() => buscarPacientes(), 250);
  });
  function reabrirSugestoes() {
    if (!pacienteSelecionado && (pacientesEncontrados.length || !paginacao.hidden)) mostrarSugestoes(true);
  }
  busca.addEventListener('focus', reabrirSugestoes);
  busca.addEventListener('click', reabrirSugestoes);
  busca.addEventListener('keydown', (evento) => {
    if (evento.isComposing) return;
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      if (pacienteSelecionado || !pacientesEncontrados.length) return;
      evento.preventDefault();
      mostrarSugestoes(true);
      lista.children[opcaoAtiva]?.setAttribute('aria-selected', 'false');
      const ultimo = pacientesEncontrados.length - 1;
      opcaoAtiva = evento.key === 'ArrowDown' ? Math.min(opcaoAtiva + 1, ultimo) : (opcaoAtiva < 0 ? ultimo : Math.max(opcaoAtiva - 1, 0));
      const opcao = lista.children[opcaoAtiva];
      opcao.setAttribute('aria-selected', 'true');
      busca.setAttribute('aria-activedescendant', opcao.id);
      opcao.scrollIntoView({ block: 'nearest' });
    } else if (evento.key === 'Enter') {
      evento.preventDefault();
      if (pacienteSelecionado) return;
      if (!sugestoes.hidden && (opcaoAtiva >= 0 || pacientesEncontrados.length === 1)) {
        escolherPaciente(Math.max(opcaoAtiva, 0));
      } else if (sugestoes.hidden && busca.value.trim()) {
        clearTimeout(temporizador);
        buscarPacientes();
      }
    }
  });
  lista.addEventListener('mousedown', (evento) => evento.preventDefault());
  lista.addEventListener('click', (evento) => {
    const opcao = evento.target.closest('[data-paciente-posicao]');
    if (opcao) escolherPaciente(Number(opcao.dataset.pacientePosicao));
  });
  seletor.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Escape' || sugestoes.hidden) return;
    evento.preventDefault();
    evento.stopPropagation();
    busca.focus();
    mostrarSugestoes(false);
  });
  seletor.addEventListener('focusout', (evento) => {
    if (!seletor.contains(evento.relatedTarget)) mostrarSugestoes(false);
  });
  anterior.addEventListener('click', () => {
    busca.focus();
    buscarPacientes(paginaAtual - 1);
  });
  proxima.addEventListener('click', () => {
    busca.focus();
    buscarPacientes(paginaAtual + 1);
  });

  return {
    iniciar() {
      prepararBusca();
      busca.focus();
    },
    cancelar() {
      leitura += 1;
      clearTimeout(temporizador);
      busca.value = '';
      prepararBusca();
    },
    obter() {
      if (!pacienteSelecionado || !jornada.value || !etapa.value || !versaoJornada) return null;
      return { jornadaId: jornada.value, etapaId: etapa.value, versao: versaoJornada };
    }
  };
})();
