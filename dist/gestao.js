// Painel interativo da Gestão: KPIs, gráficos (prédios isométricos, barras, rosca, colunas) e modal de detalhes
'use strict';

const painelGestao = document.getElementById('manager-indicators');
const detalheGestao = document.getElementById('manager-detail-dialog');
const conteudoDetalheGestao = document.getElementById('manager-detail-content');
const numeroGestao = new Intl.NumberFormat('pt-BR');
const proporcaoGestao = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
const coresEncaminhamento = {
  Solicitado: '#23598b', 'Aguardando agendamento': '#977018', Agendado: '#167471',
  Realizado: '#497b3e', Devolvido: '#a64621'
};
const iconesSetoresGestao = new Map([
  ['Equipe hospitalar', 'hospital'], ['Equipe APS', 'kit'], ['Laboratório', 'flask'],
  ['Especialista', 'badge'], ['Secretariado', 'clipboard'], ['Profissional de Saúde', 'cross'],
  ['Setor de exames', 'sheet'], ['Cardiologia', 'heart'], ['Oftalmologia', 'eye']
]);
let consultaDetalheGestao = 0;
let pressionouForaDoDetalhe = false;

// Soma a quantidade total de um grupo de indicadores
function totalGestao(linhas) {
  return linhas.reduce((soma, { quantidade }) => soma + quantidade, 0);
}

// Monta os atributos data-* e aria pra abrir o diálogo de detalhes ao clicar no gráfico
function atributosDetalheGestao({ grupo, unidade }, { situacao, quantidade }) {
  const resumo = `${numeroGestao.format(quantidade)} ${unidade[quantidade === 1 ? 0 : 1]}`;
  return `type="button" aria-haspopup="dialog" data-manager-group="${grupo}" data-manager-category="${escaparHtml(situacao)}" data-manager-summary="${resumo}"`;
}

// Desenha o gráfico de prédios isométricos pros gargalos (etapas bloqueadas por setor)
function prediosGestao(grafico, linhas) {
  const intervaloMinimo = Math.max(1, linhas[0].quantidade / 4);
  const ordem = 10 ** Math.floor(Math.log10(intervaloMinimo));
  const intervalo = [1, 2, 5, 10].map((fator) => fator * ordem).find((valor) => valor >= intervaloMinimo);
  const marcas = Math.ceil(linhas[0].quantidade / intervalo);
  const teto = marcas * intervalo;
  const pixelsPorEtapa = 96 / teto;
  const guias = Array.from({ length: marcas + 1 }, (_, i) => {
    const valor = i * intervalo;
    return `<span class="manager-sector-guide" data-valor="${valor}" style="--altura-guia:${valor * pixelsPorEtapa}px"><span>${numeroGestao.format(valor)}</span></span>`;
  }).join('');
  const predios = linhas.map((linha) => {
    const { situacao, quantidade } = linha;
    const altura = quantidade * pixelsPorEtapa;
    const icone = iconesSetoresGestao.get(situacao) || 'grid';
    const andares = Array.from({ length: Math.ceil(quantidade / intervalo) }, (_, i) => Math.min(intervalo, quantidade - i * intervalo) * pixelsPorEtapa);
    const fachada = (lado) => `<span class="manager-sector-wall manager-sector-wall-${lado}">${andares.map((alturaAndar) =>
      `<span class="manager-sector-floor" style="height:${alturaAndar}px">${'<span class="manager-sector-window"></span>'.repeat(4)}</span>`
    ).join('')}</span>`;
    return `<li><button class="manager-sector-button" ${atributosDetalheGestao(grafico, linha)}>
      <span class="manager-sector-scene" aria-hidden="true">
        <span class="manager-sector-ground"></span>
        <span class="manager-sector-building" style="--altura-predio:${altura}px">
          ${fachada('left')}${fachada('right')}
          <span class="manager-sector-roof"></span>
          <span class="manager-sector-icon" data-icon="${icone}"><span></span></span>
        </span>
      </span>
      <span class="manager-sector-name">${escaparHtml(situacao)}</span>
      <span class="manager-sector-count"><strong>${numeroGestao.format(quantidade)}</strong> ${grafico.unidade[quantidade === 1 ? 0 : 1]}</span>
    </button></li>`;
  }).join('');
  return `<div class="manager-sector-plot" style="--digitos-eixo:${numeroGestao.format(teto).length}">
    <div class="manager-sector-guides" aria-hidden="true">${guias}</div>
    <div class="manager-sector-scroll"><ul class="manager-sector-grid" role="list">${predios}</ul></div>
  </div>`;
}

// Desenha as barras horizontais de pendências abertas destacando a fatia vencida em laranja
function barrasGestao(grafico, linhas) {
  const maximo = linhas[0].quantidade;
  const barras = linhas.map((linha) => {
    const { situacao, quantidade } = linha;
    const vencidas = grafico.vencidas.get(situacao) || 0;
    return `<li><button class="manager-bar-button" ${atributosDetalheGestao(grafico, linha)}>
      <span class="manager-chart-row">
        <span>${escaparHtml(situacao)}</span>
        <span class="manager-chart-value"><strong>${numeroGestao.format(quantidade)} ${grafico.unidade[quantidade === 1 ? 0 : 1]}</strong>${vencidas ? ` <small>· ${numeroGestao.format(vencidas)} ${vencidas === 1 ? 'vencida' : 'vencidas'}</small>` : ''}</span>
      </span>
      <span class="manager-chart-track" aria-hidden="true">
        <span class="manager-chart-bar" style="width:${(quantidade - vencidas) / maximo * 100}%"></span>
        ${vencidas ? `<span class="manager-chart-overdue" style="width:${vencidas / maximo * 100}%"></span>` : ''}
      </span>
    </button></li>`;
  }).join('');
  return `<ul class="manager-chart-list" role="list">${barras}</ul>`;
}

// Desenha o gráfico de rosca pros encaminhamentos por situação com legenda clicável
function roscaGestao(grafico, linhas) {
  const total = totalGestao(linhas);
  let acumulado = 0;
  const fatias = linhas.map((linha) => {
    const inicio = acumulado / total * 360;
    acumulado += linha.quantidade;
    return { linha, inicio, fim: acumulado / total * 360, cor: coresEncaminhamento[linha.situacao] || '#526575' };
  });
  const gradiente = fatias.map(({ inicio, fim, cor }) => `${cor} ${inicio}deg ${fim}deg`).join(',');
  const fundo = fatias.length === 1 ? fatias[0].cor : `conic-gradient(${gradiente})`;
  return `<div class="manager-donut-layout">
    <div class="manager-donut" aria-hidden="true" style="background:${fundo}">
      <span class="manager-donut-center"><strong>${numeroGestao.format(total)}</strong><small>Total</small></span>
    </div>
    <ul class="manager-donut-legend" role="list">
      ${fatias.map(({ linha, fim, cor }) => `<li><button class="manager-legend-button" ${atributosDetalheGestao(grafico, linha)} data-manager-slice-end="${fim}">
        <span class="manager-legend-dot" aria-hidden="true" style="background:${cor}"></span>
        <span>${escaparHtml(linha.situacao)}</span>
        <strong>${numeroGestao.format(linha.quantidade)}</strong>
        <small>${proporcaoGestao.format(linha.quantidade / total)}</small>
      </button></li>`).join('')}
    </ul>
  </div>`;
}

// Desenha o gráfico de colunas pras jornadas por situação
function colunasGestao(grafico, linhas) {
  const maximo = linhas[0].quantidade;
  const intervalos = Math.min(4, maximo);
  const passo = Math.ceil(maximo / intervalos);
  const escala = intervalos * passo;
  return `<div class="manager-column-plot">
    <div class="manager-column-grid" aria-hidden="true">
      ${Array.from({ length: intervalos + 1 }, (_, i) => `<span class="manager-column-tick" style="bottom:${i / intervalos * 100}%">${numeroGestao.format(i * passo)}</span>`).join('')}
    </div>
    <ul class="manager-column-list" role="list">
      ${linhas.map((linha) => `<li><button class="manager-column-button" ${atributosDetalheGestao(grafico, linha)}>
        <span class="manager-column-track"><span class="manager-column-bar" style="height:${linha.quantidade / escala * 100}%"><strong>${numeroGestao.format(linha.quantidade)}</strong></span></span>
        <span class="manager-column-label">${escaparHtml(linha.situacao)}</span>
      </button></li>`).join('')}
    </ul>
  </div>`;
}

// Renderiza os 4 KPIs do topo e os 4 gráficos interativos no painel da Gestão
function renderizarGestor() {
  if (!state.indicadores) return;
  const { pacientes, jornadas, encaminhamentos, pendencias, pendenciasVencidas, gargalos } = state.indicadores;
  const resumo = [
    ['Pacientes', pacientes, 'Total de cadastros'],
    ['Jornadas', totalGestao(jornadas), 'Todas as situações'],
    ['Pendências abertas', totalGestao(pendencias), `${numeroGestao.format(totalGestao(pendenciasVencidas))} com prazo vencido`],
    ['Etapas bloqueadas', totalGestao(gargalos), 'Por pendência impeditiva']
  ];
  const graficos = [
    { grupo: 'gargalos', titulo: 'Etapas bloqueadas por setor', descricao: 'A altura de cada prédio representa as etapas bloqueadas por pendências impeditivas.',
      registros: gargalos, vazio: 'Nenhuma etapa bloqueada por pendência.', unidade: ['etapa bloqueada', 'etapas bloqueadas'], desenhar: prediosGestao },
    { grupo: 'pendencias', titulo: 'Pendências abertas por responsável', descricao: 'A parte laranja da barra indica as pendências com prazo vencido.',
      registros: pendencias, vazio: 'Nenhuma pendência aberta.', unidade: ['pendência aberta', 'pendências abertas'], desenhar: barrasGestao,
      vencidas: new Map(pendenciasVencidas.map(({ situacao, quantidade }) => [situacao, quantidade])) },
    { grupo: 'encaminhamentos', titulo: 'Encaminhamentos por situação', descricao: 'O detalhe mostra os setores das etapas e o tempo desde a última atualização.',
      registros: encaminhamentos, vazio: 'Nenhum encaminhamento registrado.', unidade: ['encaminhamento', 'encaminhamentos'], desenhar: roscaGestao },
    { grupo: 'jornadas', titulo: 'Jornadas por situação', descricao: 'Explore os tipos de jornada e a situação das etapas dentro de cada grupo.',
      registros: jornadas, vazio: 'Nenhuma jornada cadastrada.', unidade: ['jornada', 'jornadas'], desenhar: colunasGestao }
  ];
  painelGestao.innerHTML = `
    <dl class="manager-kpis" aria-label="Totais do hospital">
      ${resumo.map(([rotulo, quantidade, detalhe]) => `<div class="manager-kpi">
        <dt>${rotulo}:</dt><dd><strong>${numeroGestao.format(quantidade)}</strong><small>${detalhe}</small></dd>
      </div>`).join('')}
    </dl>
    <section class="manager-breakdowns" aria-labelledby="manager-breakdowns-title">
      <h2 id="manager-breakdowns-title">Gargalos e andamento</h2>
      <p class="manager-chart-hint">Selecione um prédio, uma barra, uma fatia ou uma coluna para ver os detalhes.</p>
      <div class="manager-charts">${graficos.map((grafico) => {
        const linhas = grafico.registros.filter(({ quantidade }) => quantidade > 0).sort((a, b) => b.quantidade - a.quantidade);
        return `<article class="manager-chart manager-chart-${grafico.grupo}">
          <h3>${grafico.titulo}</h3><p>${grafico.descricao}</p>
          ${linhas.length ? grafico.desenhar(grafico, linhas) : `<p class="manager-chart-empty">${grafico.vazio}</p>`}
        </article>`;
      }).join('')}</div>
    </section>`;
}

// Busca o detalhamento agregado na API e abre o modal quando o gestor clica em alguma categoria
async function abrirDetalhesGestao(botao) {
  const { managerGroup: grupo, managerCategory: situacao, managerSummary: resumo } = botao.dataset;
  const consulta = ++consultaDetalheGestao;
  detalheGestao.querySelector('#manager-detail-title').textContent = situacao;
  detalheGestao.querySelector('#manager-detail-caption').textContent = resumo;
  conteudoDetalheGestao.innerHTML = '<p>Carregando detalhes…</p>';
  botao.focus({ preventScroll: true });
  detalheGestao.showModal();
  try {
    const parametros = new URLSearchParams({ grupo, situacao });
    const { secoes } = await requisitarApi(`/indicadores/detalhes?${parametros}`);
    if (consulta !== consultaDetalheGestao || !detalheGestao.open) return;
    conteudoDetalheGestao.innerHTML = secoes.map(({ titulo, unidade, linhas }) => `<section class="manager-detail-group">
      <h3>${escaparHtml(titulo)}</h3>
      ${linhas.length ? `<dl>${linhas.map(({ situacao: rotulo, quantidade }) => `<div>
        <dt>${escaparHtml(rotulo)}</dt><dd>${numeroGestao.format(quantidade)}</dd>
      </div>`).join('')}</dl><p>${escaparHtml(unidade)}</p>` : '<p>Nenhum registro nesta categoria.</p>'}
    </section>`).join('');
  } catch {
    if (consulta === consultaDetalheGestao && detalheGestao.open) {
      conteudoDetalheGestao.innerHTML = '<p>Não foi possível carregar os detalhes. Feche e selecione a categoria novamente.</p>';
    }
  }
}

// Fecha o modal de detalhes se o clique começou e terminou fora da caixa do diálogo
function foraDoDetalheGestao(evento) {
  if (evento.target !== detalheGestao) return false;
  const { left, top, right, bottom } = detalheGestao.getBoundingClientRect();
  return evento.clientX < left || evento.clientX > right || evento.clientY < top || evento.clientY > bottom;
}

detalheGestao.addEventListener('pointerdown', (evento) => {
  pressionouForaDoDetalhe = foraDoDetalheGestao(evento);
});
detalheGestao.addEventListener('click', (evento) => {
  if (pressionouForaDoDetalhe && foraDoDetalheGestao(evento)) detalheGestao.close();
  pressionouForaDoDetalhe = false;
});

painelGestao.addEventListener('click', (evento) => {
  const botao = evento.target.closest('[data-manager-category]');
  if (botao) {
    abrirDetalhesGestao(botao);
    return;
  }
  const rosca = evento.target.closest('.manager-donut');
  if (!rosca || evento.target.closest('.manager-donut-center')) return;
  const { left, top, width, height } = rosca.getBoundingClientRect();
  const x = evento.clientX - left - width / 2;
  const y = evento.clientY - top - height / 2;
  if (Math.hypot(x, y) > width / 2) return;
  const angulo = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
  const fatias = rosca.parentElement.querySelectorAll('[data-manager-slice-end]');
  const fatia = Array.from(fatias).find((item) => angulo < Number(item.dataset.managerSliceEnd));
  if (fatia) abrirDetalhesGestao(fatia);
});
