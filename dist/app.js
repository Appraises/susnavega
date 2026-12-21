// Script principal da interface: renderização das telas, modais e eventos
'use strict';

// Liga a interface com as regras compartilhadas do model.js
const Model = window.FluxsusModel;
const screens = [...document.querySelectorAll('.screen')];
const menuButton = document.querySelector('.mobile-menu');
const notificationPanel = document.querySelector('#notification-panel');
const modal = document.getElementById('update-modal');
const situationModal = document.getElementById('situation-modal');
const referralModal = document.getElementById('referral-modal');
const createForm = document.getElementById('create-journey-form');
const editorEtapas = createForm.querySelector('.stage-builder');
const adicionarEtapa = editorEtapas.querySelector('.add-stage');
const confirmarRemocaoEtapa = document.getElementById('stage-remove-dialog');
let etapaParaRemover = null;
const updateForm = document.getElementById('update-form');
const situationForm = document.getElementById('situation-form');
const referralForm = document.getElementById('referral-form');
const pendingToggle = document.getElementById('has-pending');
const pendingFields = document.getElementById('pending-fields');
const resolveToggle = document.getElementById('resolve-pending');
const editPendingToggle = document.getElementById('edit-pending');
const stageStatus = document.getElementById('stage-status');
const pendingBlocking = document.getElementById('pending-blocking');
const pendingRisk = document.getElementById('pending-risk-ack');
const stageBlockingAlert = document.getElementById('stage-blocking-alert');
let toastTimer;
let focusBeforeModal;
let showCompleted = false;
const PATIENT_SCREENS = new Set(['patient-home', 'patient-journey']);
const PROFESSIONAL_SCREENS = new Set(['professional-search', 'professional-history', 'professional-create', 'professional-manage', 'professional-import']);
const MANAGER_SCREENS = new Set(['manager-dashboard', 'manager-locations']);
const SECRETARIAT_SCREENS = new Set(['secretariat-referrals']);
let session = null;
let state = estadoVazio();
let versaoEdicao = null;
let referralEditId = null;

let patientJourneyId = state.journeys[0]?.id;
let professionalJourneyId = patientJourneyId;
const patientStageIds = new Set();
const patientDetailViewport = matchMedia('(max-width: 760px)');
const stageUpdateDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const queuedJourneyLayouts = new WeakSet();
let professionalStageId = null;

// Busca uma jornada pelo id ou cai pra primeira da lista
function findJourney(id) { return state.journeys.find((journey) => journey.id === id); }
function selectedJourney(id) { return findJourney(id) || state.journeys[0]; }

// Reaproveita o cálculo de progresso que já tá no model.js
function progress(journey) {
  return Model.progress(journey);
}

// Mapeia o status da etapa pra classe visual certa
function statusClass(status) {
  if (status === 'Agendado') return 'scheduled';
  if (['Pendente', 'Devolvido', 'Bloqueada'].includes(status)) return 'pending-status';
  if (status === 'Suspensa') return 'paused-status';
  if (status === 'Aguardando conclusão') return 'ready-status';
  if (['Aguardando', 'Planejada'].includes(status)) return 'waiting';
  return 'active-status';
}

// Monta o badge de status que aparece nos cards
function statusPill(status) {
  return `<span class="status-pill ${statusClass(status)}"><i></i>${escaparHtml(status)}</span>`;
}

// Escolhe o ícone da especialidade da jornada
function journeySymbol(journey) {
  if (/cardio/i.test(journey.title)) return { glyph: '♥', css: 'cardio' };
  if (/oftal/i.test(journey.title)) return { glyph: '◉', css: 'eye' };
  return { glyph: '✚', css: 'generic' };
}

// Mostra um toast rápido na tela sem tirar o usuário daqui
function showToast(title, message) {
  const toast = document.querySelector('.toast');
  toast.querySelector('strong').textContent = title;
  toast.querySelector('small').textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
}

// Fecha o menu do celular depois que a pessoa navega
function closeMenu() {
  document.body.classList.remove('menu-open');
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.setAttribute('aria-label', 'Abrir menu');
}

// Volta pra tela de login e fecha os modais/painéis abertos
function showLogin() {
  closeNotifications();
  document.querySelector('#help-dialog').close();
  document.querySelector('#manager-location-dialog').close();
  confirmarRemocaoEtapa.close('cancelar');
  document.querySelector('#refresh-status').textContent = '';
  document.querySelector('#auth-screen').hidden = false;
  document.querySelector('.app-shell').hidden = true;
  closeMenu();
  document.querySelector('.toast').classList.remove('show');
  document.querySelector('.notification span').textContent = '0';
  notificationPanel.querySelector('.notification-list').replaceChildren();
}

// Ajusta o menu e o perfil de acordo com quem tá logado
function applySession() {
  if (!session) { showLogin(); return; }
  document.querySelector('#auth-screen').hidden = true;
  document.querySelector('.app-shell').hidden = false;
  const professional = session.role === 'professional';
  const secretariat = session.role === 'secretariat';
  const manager = session.role === 'manager';
  document.querySelector('.manager-nav').classList.toggle('hidden', !manager);
  document.querySelector('.notification-wrap').hidden = manager;
  document.querySelector('.patient-nav').classList.toggle('hidden', professional || secretariat || manager);
  document.querySelector('.professional-nav').classList.toggle('hidden', !professional);
  document.querySelector('.secretariat-nav').classList.toggle('hidden', !secretariat);
  document.querySelector('.profile-name').textContent = session.name;
  document.querySelector('.profile-meta').textContent = session.label;
  document.querySelector('.header-profile .avatar').textContent = session.initials;
  document.querySelector('.session-role').textContent = session.label;
  if (session.role === 'patient') restaurarTelaPaciente();
  else showScreen(manager ? 'manager-dashboard' : professional ? 'professional-search' : 'secretariat-referrals');
}

// Restaura qual jornada/etapa do paciente tava aberta pelo histórico do navegador
function restaurarTelaPaciente() {
  const tela = history.state?.telaPaciente;
  const jornada = tela?.pacienteId === state.patient.id ? findJourney(tela.jornadaId) : null;
  patientJourneyId = jornada?.id;
  patientStageIds.clear();
  const spine = document.getElementById('patient-journey-spine');
  spine.dataset.journeyId = jornada?.id || '';
  spine.dataset.openBranchId = jornada ? tela.grupoAbertoId || '' : '';
  if (jornada) {
    for (const id of tela.etapasAbertas || [tela.etapaId]) {
      if (jornada.stages.some((etapa) => etapa.id === id)) patientStageIds.add(id);
    }
  }
  showScreen(jornada ? 'patient-journey' : 'patient-home', { restaurando: true, encaminhamentoId: tela?.encaminhamentoId });
}

// Salva a navegação do paciente no history pra o botão Voltar do navegador funcionar direito
function registrarTelaPaciente(tela, { restaurando = false, encaminhamentoId = null } = {}) {
  const jornadaId = tela === 'patient-journey' ? patientJourneyId : null;
  const anterior = history.state?.telaPaciente;
  const proximo = {
    pacienteId: state.patient.id, jornadaId,
    etapasAbertas: jornadaId ? [...patientStageIds] : [],
    grupoAbertoId: jornadaId ? document.getElementById('patient-journey-spine').dataset.openBranchId || '' : '',
    encaminhamentoId: jornadaId ? encaminhamentoId : null
  };
  if (!restaurando && anterior?.pacienteId === proximo.pacienteId && anterior.jornadaId !== jornadaId) {
    history.pushState({ telaPaciente: proximo }, '');
  } else history.replaceState({ telaPaciente: proximo }, '');
}

window.addEventListener('popstate', () => {
  if (session?.role === 'patient') restaurarTelaPaciente();
});

// Troca de tela, confere se o perfil pode abrir ela e marca o item ativo no menu
function showScreen(id, opcoes = {}) {
  if (!state.journeys.length && id === 'patient-journey') {
    id = 'patient-home';
    showToast('Nenhuma jornada', 'A equipe ainda não registrou uma jornada para você.');
  }
  if (!state.journeys.length && id === 'professional-manage') {
    id = 'professional-history';
    showToast('Nenhuma jornada', 'Crie uma jornada para este paciente antes de gerenciar etapas.');
  }
  const allowed = session?.role === 'professional' ? PROFESSIONAL_SCREENS
    : session?.role === 'patient' ? PATIENT_SCREENS
      : session?.role === 'secretariat' ? SECRETARIAT_SCREENS
        : session?.role === 'manager' ? MANAGER_SCREENS : null;
  if (!allowed?.has(id) || !document.getElementById(id)) return;
  renderAll();
  if (id === 'professional-search') renderSearch();
  screens.forEach((screen) => screen.classList.toggle('active', screen.id === id));
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.screen === id));
  if (id === 'manager-locations') carregarLocaisGestao();
  if (id === 'professional-create') preencherLocaisDaJornada();
  closeMenu();
  if (session.role === 'patient') registrarTelaPaciente(id, opcoes);
  if (id === 'patient-journey' && rolarParaDetalhePaciente(opcoes.encaminhamentoId)) return;
  window.scrollTo({ top: 0, behavior: movimentoDaRolagem() });
}

function journeyCardStatus(journey, next) {
  if (next.kind === 'complete') {
    const count = Model.openPendings(journey).length;
    if (count) return count === 1 ? '1 pendência aberta' : `${count} pendências abertas`;
    return 'Concluída';
  }
  if (next.kind === 'pending') return next.owner === 'Paciente' ? 'Ação necessária' : `Aguardando ${next.owner}`;
  if (next.kind === 'stage') return `Próximo: ${next.title}`;
  if (next.kind === 'paused') return 'Jornada suspensa';
  if (next.kind === 'awaiting-completion') return 'Aguardando conclusão';
  return next.title;
}

// Renderiza a home do paciente com as jornadas e o cartão de destaque no topo
function renderPatientHome() {
  document.querySelector('#patient-home h1').textContent = 'Olá, ' + (session?.role === 'patient' ? session.name.split(' ')[0] : state.patient.shortName.split(' ')[0]);
  const active = state.journeys.filter((journey) => Model.journeyStatus(journey) !== 'Concluída');
  const complete = state.journeys.filter((journey) => Model.journeyStatus(journey) === 'Concluída');
  const visible = showCompleted ? complete : active;
  const section = document.querySelector('#patient-home');
  section.querySelector('.section-heading h2').textContent = showCompleted ? 'Jornadas concluídas' : 'Jornadas em andamento';
  section.querySelector('.count-pill').textContent = `${visible.length} ${visible.length === 1 ? 'jornada' : 'jornadas'}`;
  section.querySelector('.journey-grid').innerHTML = visible.length ? visible.map((journey) => {
    const info = progress(journey);
    const next = journey.nextStep || Model.nextStep(journey);
    const symbol = journeySymbol(journey);
    const cardStatus = journeyCardStatus(journey, next);
    return `<article class="journey-card featured" role="button" tabindex="0" data-screen="patient-journey" data-journey-id="${escaparHtml(journey.id)}" aria-label="Abrir ${escaparHtml(journey.title)}">
      <div class="card-top">${statusPill(Model.journeyStatus(journey))}<span class="card-code">${escaparHtml(journey.id)}</span></div>
      <div class="journey-symbol ${symbol.css}" aria-hidden="true">${symbol.glyph}</div>
      <h3>${escaparHtml(journey.title)}</h3><p>${escaparHtml(journey.unit)} · ${escaparHtml(journey.type)}</p>
      <div class="mini-progress"><span style="width:${info.percent}%"></span></div>
      <div class="card-progress-label"><span>${info.completed} de ${info.total} concluídas</span><strong>${escaparHtml(cardStatus)}</strong></div>
      <footer><span>Atualizada ${escaparHtml(dataResumida(journey.updatedAt))}</span><span class="card-link">Ver jornada →</span></footer>
    </article>`;
  }).join('') : '<p class="empty-state">Nenhuma jornada nesta categoria.</p>';

  const emAcompanhamento = active.filter((journey) => Model.journeyStatus(journey) !== 'Suspensa');
  const comPendencias = [...emAcompanhamento, ...complete].map((journey) => ({
    journey, pendings: Model.openPendings(journey)
  })).filter(({ pendings }) => pendings.length);
  const destaque = comPendencias.find(({ pendings }) => pendings.some((item) => item.owner === 'Paciente')) || comPendencias[0];
  const target = destaque?.journey || active[0];
  const attention = section.querySelector('.attention-card');
  const button = attention.querySelector('button');
  if (target) {
    const pendencia = destaque?.pendings.find((item) => item.owner === 'Paciente') || destaque?.pendings[0];
    const next = pendencia
      ? { ...pendencia, kind: 'pending', title: pendencia.action }
      : target.nextStep || Model.nextStep(target);
    const hasPending = next.kind === 'pending';
    const patientAction = hasPending && next.owner === 'Paciente';
    const etapa = target.stages.find((item) => item.id === next.stageId);
    attention.classList.toggle('is-calm', !hasPending);
    attention.querySelector('.attention-icon').textContent = hasPending ? '!' : '→';
    attention.querySelector('.eyebrow').textContent = patientAction ? 'PRECISA DA SUA ATENÇÃO' : hasPending ? 'PENDÊNCIA COM A EQUIPE' : ['planned', 'paused', 'awaiting-completion'].includes(next.kind) ? 'SITUAÇÃO DA JORNADA' : 'PRÓXIMO PASSO';
    attention.querySelector('strong').textContent = hasPending ? patientAction ? next.title : `${next.owner}: ${next.title}` : next.kind === 'stage' ? `Próximo: ${next.title}` : next.title;
    attention.querySelector('.attention-meta').textContent = hasPending
      ? `${target.title} · Motivo: ${next.reason} · Responsável: ${next.owner}${next.dueDate ? ` · Prazo: ${dataPorExtenso(next.dueDate)}` : ''}`
      : [target.title, etapa?.date && dataPorExtenso(etapa.date), etapa?.location].filter(Boolean).join(' · ');
    button.dataset.journeyId = target.id;
    button.dataset.stageId = next.stageId || '';
    button.textContent = hasPending ? 'Ver pendência →' : etapa ? 'Ver etapa →' : 'Ver jornada →';
    button.hidden = false;
  } else {
    attention.classList.add('is-calm');
    attention.querySelector('.attention-icon').textContent = '✓';
    attention.querySelector('.eyebrow').textContent = 'ACOMPANHAMENTO';
    attention.querySelector('strong').textContent = 'Nenhuma jornada em andamento.';
    attention.querySelector('.attention-meta').textContent = '';
    button.hidden = true;
  }

  const allPendings = state.journeys.reduce((count, journey) => count + Model.openPendings(journey).length, 0);
  section.querySelector('.insight-row strong').textContent = allPendings ? `${allPendings} ${allPendings === 1 ? 'pendência aberta' : 'pendências abertas'}` : 'Você está em dia';
  section.querySelector('.insight-row small').textContent = allPendings ? 'Confira motivo, ação e responsável em cada jornada.' : 'Nenhuma pendência registrada nas jornadas.';
  section.querySelector('.insight-icon').textContent = allPendings ? '!' : '✓';
  section.querySelector('.insight-icon').classList.toggle('has-pending', Boolean(allPendings));
  const concludedLink = section.querySelector('.insight-row a');
  concludedLink.hidden = !complete.length && !showCompleted;
  concludedLink.textContent = showCompleted ? 'Ver jornadas em andamento →' : 'Ver jornadas concluídas →';
}

function stagePrerequisites(journey, stage) {
  return Model.stagePrerequisiteIds(journey.stages, stage).map((id) => journey.stages.find((item) => item.id === id)).filter(Boolean);
}

function journeyWave(point, from, to, y, lift) {
  const width = to - from;
  const middle = from + width / 2;
  return ` C ${point(from + width * .18, y)} ${point(middle - width * .16, y + lift)} ${point(middle, y + lift)}
    C ${point(middle + width * .16, y + lift)} ${point(to - width * .18, y)} ${point(to, y)}`;
}

// Desenha a curva SVG que liga os nós da trilha.
function journeyCurve(from, to, vertical, route) {
  const start = vertical ? { x: from.y, y: from.x } : from;
  const end = vertical ? { x: to.y, y: to.x } : to;
  const point = (x, y) => vertical ? `${y} ${x}` : `${x} ${y}`;
  const distance = end.x - start.x;
  const origin = point(start.x, start.y);
  const target = point(end.x, end.y);
  if (route === 'gutter') {
    const gutter = 7;
    const bend = Math.min(66, distance * .24);
    return `M ${origin} C ${point(start.x + bend, start.y)} ${point(start.x + bend * .55, gutter)} ${point(start.x + bend, gutter)}
      ${journeyWave(point, start.x + bend, end.x - bend, gutter, 6)}
      C ${point(end.x - bend * .55, gutter)} ${point(end.x - bend, end.y)} ${target}`;
  }
  const curveStart = route === 'exit' ? start.x + distance * .62 : start.x;
  const lead = route === 'exit'
    ? journeyWave(point, start.x, curveStart, start.y, (start.y < end.y ? -1 : 1) * Math.min(10, distance * .05))
    : '';
  const handle = (end.x - curveStart) * .55;
  const wave = !lead && Math.abs(end.y - start.y) < 5 ? 12 : 0;
  return `M ${origin}${lead} C ${point(curveStart + handle, start.y + wave)} ${point(end.x - handle, end.y - wave)} ${target}`;
}

function journeyNodeCenter(node, bounds) {
  const dot = node.querySelector('.node-dot').getBoundingClientRect();
  return { x: dot.left + dot.width / 2 - bounds.left, y: dot.top + dot.height / 2 - bounds.top };
}

function journeyCompletionClass(stages) {
  const pending = stages.some((stage) => (stage.pending || []).some((item) => item.status === 'Aberta' && item.blocking === false));
  return pending ? 'done done-with-pending' : 'done';
}

function journeyPathClass(from) {
  const blocked = from.classList.contains('blocks-progress') || from.classList.contains('blocked-prerequisite');
  if (blocked) return 'path-blocked';
  if (!from.classList.contains('done')) return 'path-shadow';
  return from.classList.contains('done-with-pending') ? 'path-done path-done-pending' : 'path-done';
}

function paintJourneyPaths(svg, links, vertical, anchors = new Map()) {
  const bounds = svg.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const buttons = new Set(links.flatMap(({ from, to }) => [from, to]));
  const centers = new Map([...buttons].map((button) => [button, anchors.get(button) || journeyNodeCenter(button, bounds)]));
  svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
  for (const { from, to, path, skipsLevel } of links) {
    const route = skipsLevel && (path.dataset.boundary === 'exit' ? 'exit' : 'gutter');
    path.setAttribute('d', journeyCurve(centers.get(from), centers.get(to), vertical, route));
    path.setAttribute('class', journeyPathClass(from));
  }
}

function alignMobileJourneyBranch(panel, svg, main, connectors, vertical) {
  const map = svg.parentElement;
  const mainBounds = main.getBoundingClientRect();
  const svgBounds = svg.getBoundingClientRect();
  const panelBounds = panel.getBoundingClientRect();
  const anchors = new Map();
  for (const { kind, node, path, previous } of connectors) {
    const anchor = map.querySelector(`.journey-branch-${kind}`);
    const connector = svg.querySelector(`[data-mobile-connector="${kind}"]`);
    connector.removeAttribute('d');
    if (!anchor || !vertical || !node || !path) continue;

    const nodeCenter = journeyNodeCenter(node, mainBounds);
    const anchorCenter = {
      x: nodeCenter.x + mainBounds.left - svgBounds.left,
      y: journeyNodeCenter(anchor, svgBounds).y
    };
    anchors.set(anchor, anchorCenter);
    const entering = kind === 'entry';
    const edge = entering ? panelBounds.top : panelBounds.bottom;
    const mainEdge = edge - mainBounds.top;
    const branchEdge = edge - svgBounds.top;
    const pathClass = journeyPathClass(previous || anchor);
    const verticalLine = (x, fromY, toY) => `M ${x} ${fromY} V ${toY}`;
    path.setAttribute('d', entering ? verticalLine(nodeCenter.x, nodeCenter.y, mainEdge)
      : verticalLine(nodeCenter.x, mainEdge, nodeCenter.y));
    connector.setAttribute('d', entering ? verticalLine(anchorCenter.x, branchEdge, anchorCenter.y)
      : verticalLine(anchorCenter.x, anchorCenter.y, branchEdge));
    path.setAttribute('class', pathClass);
    connector.setAttribute('class', pathClass);
  }
  return anchors;
}

function drawJourneyPaths(spine) {
  if (!spine.clientWidth) return;
  const vertical = getComputedStyle(spine).getPropertyValue('--journey-vertical').trim() === '1';
  const main = spine.querySelector('.journey-spine-path');
  const stops = [...spine.querySelectorAll('.spine-node')];
  const entryPath = main.querySelector('[data-mobile-branch-entry]');
  entryPath?.removeAttribute('d');
  const segments = [...main.querySelectorAll('path:not([data-mobile-branch-entry])')];
  paintJourneyPaths(main, segments.map((path, index) => ({ path, from: stops[index], to: stops[index + 1] })), vertical);

  const panel = spine.querySelector('.journey-branch-body:not([hidden])');
  if (!panel) return;
  const map = panel.querySelector('.journey-branch-map');
  const svg = map.querySelector('.journey-branch-path');
  const group = panel.closest('.journey-spine-item').querySelector('.spine-node');
  const index = stops.indexOf(group);
  const anchors = alignMobileJourneyBranch(panel, svg, main, [
    { kind: 'entry', node: group, path: entryPath },
    { kind: 'exit', node: stops[index + 1], path: segments[index], previous: group },
  ], vertical);
  const stages = new Map([...map.querySelectorAll('[data-stage-id]')].map((button) => [button.dataset.stageId, button]));
  const links = [...svg.querySelectorAll('[data-from][data-to]')].map((path) => ({
    path, from: stages.get(path.dataset.from), to: stages.get(path.dataset.to), skipsLevel: path.hasAttribute('data-skips-level')
  }));
  for (const path of svg.querySelectorAll('[data-boundary]')) {
    const anchor = map.querySelector(`.journey-branch-${path.dataset.boundary}`);
    const stage = stages.get(path.dataset.stage);
    const [from, to] = path.dataset.boundary === 'entry' ? [anchor, stage] : [stage, anchor];
    links.push({ path, from, to, skipsLevel: path.hasAttribute('data-skips-level') });
  }
  paintJourneyPaths(svg, links, vertical, anchors);
}

function setOpenJourneyBranch(spine, id) {
  spine.dataset.openBranchId = id;
  spine.querySelectorAll('.journey-branch-toggle').forEach((button) => {
    const open = button.dataset.branchId === id;
    button.setAttribute('aria-expanded', String(open));
    button.nextElementSibling.hidden = !open;
  });
  scheduleJourneyLayout(spine);
}

function scheduleJourneyLayout(spine) {
  if (queuedJourneyLayouts.has(spine)) return;
  queuedJourneyLayouts.add(spine);
  requestAnimationFrame(() => {
    queuedJourneyLayouts.delete(spine);
    positionPatientDetails(spine);
    drawJourneyPaths(spine);
  });
}

function journeyBranchMap(journey, flow, position, stageButton, detailSlot) {
  const group = flow[position - 1];
  const { nodes, edges, levelCount, laneCount } = Model.journeyBranchLayout(group);
  const levels = Array.from({ length: levelCount }, () => []);
  nodes.forEach((node) => levels[node.level].push(node));
  const stageLevels = new Map(nodes.map(({ stage, level }) => [stage.id, level]));
  const previous = flow[position - 2]?.stage;
  const next = flow[position]?.stage;
  const entries = previous ? group.stages.filter((stage) => stagePrerequisites(journey, stage).includes(previous)) : [];
  const exits = next ? stagePrerequisites(journey, next).filter((stage) => stageLevels.has(stage.id)) : [];
  const boundary = (kind, stage, skip) => `<path data-boundary="${kind}" data-stage="${escaparHtml(stage.id)}"${skip ? ' data-skips-level' : ''}></path>`;
  const anchor = (kind, stage) => {
    const progressClass = stage.status === 'Concluído' && !Model.blockingPendings(stage).length
      ? journeyCompletionClass([stage]) : Model.stageBlockers(journey, stage).length ? 'blocks-progress' : '';
    return `<span class="journey-branch-anchor journey-branch-${kind} ${progressClass}" title="${escaparHtml(stage.title)}" aria-hidden="true"><span class="node-dot"></span></span>`;
  };
  return `<div class="journey-branch-viewport">
    <div class="journey-branch-map" style="--branch-levels:${levelCount};--branch-lanes:${laneCount}">
      <svg class="journey-path journey-branch-path" aria-hidden="true">${edges.map(({ from, to }) =>
        `<path data-from="${escaparHtml(from)}" data-to="${escaparHtml(to)}"${stageLevels.get(to) - stageLevels.get(from) > 1 ? ' data-skips-level' : ''}></path>`
      ).join('')}${entries.map((stage) => boundary('entry', stage, stageLevels.get(stage.id) > 0)).join('')}
      ${exits.map((stage) => boundary('exit', stage, stageLevels.get(stage.id) < levelCount - 1)).join('')}
      <path data-mobile-connector="entry"></path><path data-mobile-connector="exit"></path></svg>
      ${entries.length ? anchor('entry', previous) : ''}
      ${exits.length ? anchor('exit', next) : ''}
      ${levels.map((level, index) => `<ol class="journey-branch-level" aria-label="Nível ${index + 1}" role="list">
        ${level.sort((a, b) => a.lane - b.lane).map(({ stage, lane }, item) => {
          const lastOnly = level.length % 2 === 1 && item === level.length - 1;
          const column = laneCount === 1 ? 2 : laneCount === 2 ? lane * 2 + 1 : lastOnly ? 2 : item % 2 * 2 + 1;
          const row = Math.floor(item / 2) * 3 + 1;
          return `<li class="journey-branch-node" role="listitem" style="--branch-level:${index + 1};--branch-track:${lane * 2 + 1};--branch-mobile-column:${column};--branch-mobile-row:${row};--branch-mobile-detail-row:${row + item % 2 + 1}">
            ${stageButton(stage, `${position}.${group.stages.indexOf(stage) + 1}`, true)}${detailSlot}
          </li>`;
        }).join('')}
      </ol>`).join('')}
    </div>
  </div>`;
}

function renderJourneySpine(spine, journey, selectedId, patient = false) {
  const flow = Model.journeyFlow(journey);
  const sameJourney = spine.dataset.journeyId === journey.id;
  const stageChanged = !sameJourney || spine.dataset.selectedStageId !== (selectedId || '');
  const activeStageId = patient ? [...patientStageIds].at(-1) : selectedId;
  const selectedGroup = (patient || stageChanged) && flow.find((node) => node.type === 'group'
    && node.stages.some((stage) => stage.id === activeStageId));
  const rememberedGroup = sameJourney && flow.some((node) => node.type === 'group' && node.id === spine.dataset.openBranchId)
    ? spine.dataset.openBranchId : '';
  const openId = selectedGroup?.id || (patient && activeStageId ? '' : rememberedGroup);
  const detailSlot = patient ? '<div class="journey-mobile-detail-slot"></div>' : '';
  const focused = spine.contains(document.activeElement) && document.activeElement.matches('.timeline-node')
    ? document.activeElement : null;
  const planned = journey.situacao === 'Planejada';
  const currentStageId = patient && !planned ? (journey.nextStep || Model.nextStep(journey)).stageId : null;
  spine.dataset.journeyId = journey.id;
  spine.dataset.selectedStageId = selectedId || '';
  spine.style.setProperty('--spine-count', flow.length || 1);
  const previewDepth = Math.max(0, ...flow.map((node) => node.type === 'group' ? node.stages.length : 0));
  spine.style.setProperty('--max-preview-depth', previewDepth);
  spine.classList.toggle('has-branches', previewDepth > 0);

  const stageButton = (stage, position, inBranch = false) => {
    const ownBlockers = Model.blockingPendings(stage);
    const blockedHere = ownBlockers.length > 0;
    const availability = journey.stageAvailability?.[stage.id]?.blockingStageIds
      ? journey.stageAvailability[stage.id] : Model.stageAvailability(journey, stage);
    const blockedBefore = !blockedHere && availability.blocked && stage.status !== 'Concluído';
    const done = stage.status === 'Concluído' && !blockedHere;
    const current = stage.id === currentStageId && !done;
    const available = !planned && availability.available;
    const pending = (stage.pending || []).find((item) => item.status === 'Aberta' && item.owner === 'Paciente')
      || (stage.pending || []).find((item) => item.status === 'Aberta');
    const selected = patient ? patientStageIds.has(stage.id) : stage.id === selectedId;
    const relations = inBranch ? stagePrerequisites(journey, stage).map((item) => item.title) : [];
    let status = stage.status;
    if (blockedHere) status = 'Pendência impeditiva';
    else if (blockedBefore) {
      const source = journey.stages.find((item) => item.id === availability.blockingStageIds[0]);
      status = `Aguarda pendência em ${source?.title || 'etapa anterior'}`;
    } else if (pending) status = `${done ? 'Concluído · ' : ''}Pendência de ${pending.owner}`;
    else if (stage.status === 'Agendado' && stage.date) status = `Agendado para ${dataResumida(stage.date)}`;
    else if (stage.status === 'Aguardando' && availability.missing.length) status = 'Aguarda pré-requisitos';
    else if (stage.status === 'Aguardando' && available) status = 'Disponível';
    const control = patient ? `aria-expanded="${selected}"` : `aria-pressed="${selected}"`;
    const label = current ? 'ETAPA ATUAL' : !inBranch && stage.date ? dataResumida(stage.date).toUpperCase() : `ETAPA ${position}`;
    const callout = pending ? pending.owner === 'Paciente' ? 'AÇÃO NECESSÁRIA' : 'PENDÊNCIA DA EQUIPE' : 'VOCÊ ESTÁ AQUI';

    const blockingClass = blockedHere ? 'blocks-progress' : blockedBefore ? 'blocked-prerequisite' : '';
    return `<button type="button" class="timeline-node ${inBranch ? '' : 'spine-node'} ${done ? journeyCompletionClass([stage]) : available ? 'available' : ''} ${current ? 'current' : ''} ${pending ? 'has-pending' : ''} ${blockingClass} ${selected ? 'selected' : ''}" data-stage-id="${escaparHtml(stage.id)}"${patient ? ` data-stage-position="${position}"` : ''} ${control} ${current ? 'aria-current="step"' : ''}>
      ${current ? `<span class="current-callout" aria-hidden="true">${callout}</span><span class="pulse" aria-hidden="true"></span>` : ''}
      <span class="node-dot" aria-hidden="true">${blockedHere ? '!' : done ? '✓' : position}</span>
      <span class="node-copy"><span class="node-caption"><small>${escaparHtml(label)}</small><i class="node-chevron" aria-hidden="true"></i></span>
      <strong>${escaparHtml(stage.title)}</strong><em class="node-status">${escaparHtml(status)}</em>
      ${!patient && !inBranch ? `<span class="node-owner">${escaparHtml(stage.owner || '')}</span>` : ''}
      ${relations.length ? `<span class="node-prerequisites"><b>Pré-requisitos</b> ${escaparHtml(relations.join(', '))}</span>` : ''}</span>
    </button>`;
  };

  spine.querySelector('.journey-spine-path').innerHTML = '<path></path>'.repeat(Math.max(0, flow.length - 1)) + '<path data-mobile-branch-entry></path>';
  spine.querySelector('.journey-spine-track').innerHTML = flow.map((node, index) => {
    const position = index + 1;
    let content;
    if (node.type === 'stage') {
      content = stageButton(node.stage, position) + detailSlot;
    } else {
      const complete = node.stages.filter((stage) => stage.status === 'Concluído').length;
      const panelId = `${spine.id}-branch-${position}`;
      const blockedHere = node.stages.some((stage) => Model.blockingPendings(stage).length);
      const blockedBefore = !blockedHere && node.stages.some((stage) => stage.status !== 'Concluído' && Model.stageBlockers(journey, stage).length);
      const blockingClass = blockedHere ? 'blocks-progress' : blockedBefore ? 'blocked-prerequisite' : '';
      const preview = node.stages.map((stage, number) => `<span class="journey-branch-marker ${Model.blockingPendings(stage).length ? 'marker-blocked' : ''}" style="--marker-depth:${number + 1}">${position}.${number + 1}</span>`).join('');
      content = `<button type="button" class="timeline-node spine-node journey-branch-toggle ${blockingClass} ${complete === node.stages.length && !blockedHere ? journeyCompletionClass(node.stages) : ''}" style="--preview-depth:${node.stages.length}" data-branch-id="${escaparHtml(node.id)}" aria-controls="${panelId}" aria-expanded="false">
        <span class="journey-branch-preview" aria-hidden="true">${preview}</span>
        <span class="node-dot branch-dot" aria-hidden="true">${position}</span>
        <span class="node-copy"><span class="node-caption"><small>ETAPA ${position}</small><i class="node-chevron" aria-hidden="true"></i></span>
        <strong>Etapas em paralelo</strong><em class="node-status">${complete} de ${node.stages.length} concluídas</em>
        ${blockingClass ? `<em class="node-status">${blockedHere ? 'Pendência impeditiva no grupo' : 'Aguarda pendência anterior'}</em>` : ''}</span>
      </button>
      <div class="journey-branch-body journey-inline-sheet" id="${panelId}" hidden>
        <h3 class="journey-branch-title">Etapas do grupo ${position}</h3>
        <button type="button" class="journey-branch-close" data-close-journey-branch aria-label="Fechar grupo de etapas ${position}">×</button>
        ${journeyBranchMap(journey, flow, position, stageButton, detailSlot)}
      </div>`;
    }
    return `<li class="journey-spine-item" role="listitem" style="--spine-column:${position};--spine-row:${index * 2 + 1}">${content}</li>`;
  }).join('');
  setOpenJourneyBranch(spine, openId);
  if (focused) {
    const replacement = [...spine.querySelectorAll('button')].find((button) => focused.dataset.stageId
      ? button.dataset.stageId === focused.dataset.stageId : button.dataset.branchId === focused.dataset.branchId);
    if (!replacement?.closest('[hidden]')) replacement?.focus({ preventScroll: true });
  }
}

// Monta a trilha da jornada do paciente, o anel de progresso e as bolinhas
function renderPatientJourney() {
  const journey = selectedJourney(patientJourneyId);
  if (!journey) return;
  patientJourneyId = journey.id;
  for (const id of patientStageIds) {
    if (!journey.stages.some((stage) => stage.id === id)) patientStageIds.delete(id);
  }
  const info = progress(journey);
  const screen = document.querySelector('#patient-journey');
  screen.querySelector('.journey-breadcrumb-title').textContent = journey.title;
  screen.querySelector('#patient-journey-title').textContent = journey.title;
  const situation = Model.journeyStatus(journey);
  const startLabel = situation === 'Planejada' ? 'Início previsto para' : 'Iniciada em';
  screen.querySelector('.journey-subtitle').textContent = `${journey.unit} · ${startLabel} ${dataPorExtenso(journey.startDate)}`;
  screen.querySelector('.journey-heading .status-pill').outerHTML = statusPill(situation);
  screen.querySelector('.journey-code strong').textContent = journey.id;
  screen.querySelector('.timeline-header h2').textContent = situation === 'Concluída' ? 'Jornada concluída'
    : situation === 'Aguardando conclusão' ? 'Todas as etapas concluídas' : 'Acompanhe suas etapas';
  screen.querySelector('.journey-hint').textContent = `${info.completed} de ${info.total} etapas concluídas`;
  screen.querySelector('.progress-ring').style.background = `conic-gradient(var(--teal-500) ${info.percent}%, #e6edef 0)`;
  screen.querySelector('.progress-ring span').textContent = `${info.percent}%`;
  screen.querySelector('.progress-ring').setAttribute('aria-label', `${info.completed} de ${info.total} etapas concluídas, ${info.percent} por cento`);
  const situationBanner = screen.querySelector('#patient-situation-banner');
  situationBanner.hidden = !['Suspensa', 'Concluída', 'Aguardando conclusão'].includes(situation);
  situationBanner.classList.toggle('is-complete', situation !== 'Suspensa');
  if (!situationBanner.hidden) situationBanner.innerHTML = situation === 'Suspensa'
    ? `<strong>Jornada suspensa pela equipe</strong>${journey.situationReason ? `Motivo: ${escaparHtml(journey.situationReason)}` : 'Aguarde a equipe de saúde informar a retomada.'}`
    : situation === 'Concluída' ? '<strong>Jornada concluída</strong>O acompanhamento desta jornada foi finalizado pela equipe.'
      : '<strong>Etapas concluídas</strong>A equipe ainda precisa confirmar formalmente a conclusão da jornada.';

  screen.querySelector('#patient-journey-empty').hidden = Boolean(info.total);
  const spine = screen.querySelector('.journey-spine');
  const activeElement = document.activeElement;
  const focusedCard = spine.contains(activeElement) && activeElement.closest('.journey-stage-detail');
  renderJourneySpine(spine, journey, null, true);
  renderPatientDetails(spine, journey, { refresh: true });
  if (focusedCard) {
    const target = activeElement.matches('[data-close-stage-detail]') ? '[data-close-stage-detail]'
      : activeElement.matches('.detail-location-link') ? '.detail-location-link' : '.detail-title';
    const replacement = document.getElementById(focusedCard.id);
    (replacement?.querySelector(target) || replacement?.querySelector('.detail-title'))?.focus({ preventScroll: true });
  }
  renderDisponibilidade('#patient-referrals-availability', journey);
  renderEncaminhamentosDaJornada('#patient-referrals', journey.id);
}

function patientDetailId(id) {
  return `patient-stage-detail-${encodeURIComponent(id)}`;
}

// Mantém um cartão para cada etapa aberta pelo paciente.
function renderPatientDetails(spine, journey, { refresh = false } = {}) {
  const layer = spine.querySelector('.journey-detail-layer');
  const visibleStages = new Map();
  const singleStageId = patientDetailViewport.matches ? [...patientStageIds].at(-1) : null;
  for (const button of spine.querySelectorAll('.timeline-node[data-stage-id]')) {
    const id = button.dataset.stageId;
    const open = patientStageIds.has(id) && (!singleStageId || id === singleStageId) && !button.closest('[hidden]');
    button.classList.toggle('selected', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      visibleStages.set(id, button);
      button.setAttribute('aria-controls', patientDetailId(id));
    } else button.removeAttribute('aria-controls');
  }
  for (const id of patientStageIds) {
    if (!visibleStages.has(id)) patientStageIds.delete(id);
  }
  for (const card of spine.querySelectorAll('.journey-stage-detail')) {
    if (!visibleStages.has(card.dataset.detailStageId)) card.remove();
  }
  for (const id of patientStageIds) {
    const stage = journey.stages.find((item) => item.id === id);
    let panel = document.getElementById(patientDetailId(id));
    if (!panel) {
      panel = document.querySelector('#patient-stage-detail-template').content.firstElementChild.cloneNode(true);
      panel.id = patientDetailId(id);
      panel.dataset.detailStageId = id;
      panel.querySelector('.detail-step').textContent = `Etapa ${visibleStages.get(id).dataset.stagePosition}`;
      const title = `${panel.id}-title`;
      panel.querySelector('.detail-title').id = title;
      panel.setAttribute('aria-labelledby', title);
      layer.append(panel);
      fillPatientDetail(panel, journey, stage);
    } else if (refresh) fillPatientDetail(panel, journey, stage);
  }
  positionPatientDetails(spine);
  scheduleJourneyLayout(spine);
}

patientDetailViewport.addEventListener('change', () => {
  const spine = document.querySelector('#patient-journey.active #patient-journey-spine');
  const journey = findJourney(patientJourneyId);
  if (!spine || !journey || !patientStageIds.size) return;
  const count = patientStageIds.size;
  renderPatientDetails(spine, journey);
  if (patientStageIds.size !== count) {
    registrarTelaPaciente('patient-journey', { encaminhamentoId: history.state?.telaPaciente?.encaminhamentoId });
  }
});

function fillPatientDetail(panel, journey, stage) {
  const ownBlockers = Model.blockingPendings(stage);
  const blockers = Model.stageBlockers(journey, stage);
  const blocked = blockers.length > 0 && (ownBlockers.length > 0 || stage.status !== 'Concluído');
  panel.querySelector('.detail-top .status-pill').outerHTML = statusPill(blocked ? 'Bloqueada' : stage.status);
  const latestUpdate = stage.updatedAt || state.events.find((event) =>
    event.journeyId === journey.id && event.stageId === stage.id && event.after?.id === stage.id)?.at;
  const updatedAt = new Date(latestUpdate || '');
  const updateLabel = panel.querySelector('.detail-last-update');
  updateLabel.hidden = !Number.isFinite(updatedAt.getTime());
  if (!updateLabel.hidden) {
    const time = updateLabel.querySelector('time');
    time.dateTime = updatedAt.toISOString();
    time.textContent = stageUpdateDate.format(updatedAt);
  }
  panel.querySelector('.detail-title').textContent = stage.title;
  panel.querySelector('[data-close-stage-detail]').setAttribute('aria-label', `Fechar detalhes de ${stage.title}`);
  const summary = panel.querySelector('.detail-summary');
  const genericNote = /^(?:Etapa registrada pela equipe responsável|Sem pendência aberta(?: nesta etapa)?|Etapa concluída sem pendências|Nenhuma ação necessária)\.?$/i;
  const notes = [stage.summary, stage.observation, stage.note].flatMap((value) => {
    const note = typeof value === 'string' ? value.trim() : '';
    return note && !genericNote.test(note) ? [note] : [];
  });
  summary.textContent = [...new Set(notes)].join(' ');
  summary.hidden = !summary.textContent;
  const requirements = panel.querySelector('.stage-requirements');
  const prerequisites = stagePrerequisites(journey, stage);
  requirements.hidden = !prerequisites.length;
  requirements.querySelector('ul').innerHTML = prerequisites.map((item) => {
    const status = Model.stageBlockers(journey, item).length ? 'Bloqueada por pendência' : item.status === 'Concluído' ? 'Concluída' : 'A concluir';
    return `<li>${escaparHtml(item.title)} <span>· ${status}</span></li>`;
  }).join('');
  panel.querySelector('.detail-date').textContent = stage.date ? dataPorExtenso(stage.date) : 'Sem data marcada';
  panel.querySelector('.detail-owner').textContent = stage.owner || 'Não informado';
  const location = panel.querySelector('.detail-location');
  const locationName = stage.location || journey.unit || 'Local não informado';
  const locationUrl = linkPublicoLocal(stage.locationLink || (locationName === journey.unit ? journey.unitLink : ''));
  location.textContent = locationName;
  if (locationUrl) {
    const link = document.createElement('a');
    link.className = 'detail-location-link';
    link.href = locationUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = locationName;
    const arrow = document.createElement('span');
    arrow.className = 'detail-location-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↗';
    link.append(arrow);
    location.replaceChildren(link);
  }
  const pendencias = (stage.pending || []).filter((item) => item.status === 'Aberta');
  const relevantes = ownBlockers.length ? ownBlockers : pendencias;
  const pending = relevantes.find((item) => item.owner === 'Paciente') || relevantes[0];
  const box = panel.querySelector('.pending-box');
  box.hidden = !pending && !blocked;
  const acaoDoPaciente = pending?.owner === 'Paciente';
  const tituloAcao = ownBlockers.length ? 'Pendência impeditiva' : acaoDoPaciente ? 'Sua próxima ação' : 'Aguarde a equipe';
  const orientacao = acaoDoPaciente ? pending.action : 'A equipe responsável vai cuidar desta pendência.';
  box.innerHTML = pending
    ? `<div class="pending-title"><span>!</span><strong>${tituloAcao}</strong></div><p>${escaparHtml(orientacao)}</p><dl><div class="pending-context"><dt>Motivo</dt><dd>${escaparHtml(pending.reason)}</dd></div>${acaoDoPaciente ? '' : `<div class="pending-context"><dt>Ação da equipe</dt><dd>${escaparHtml(pending.action)}</dd></div>`}<div><dt>Responsável</dt><dd>${escaparHtml(pending.owner)}</dd></div>${pending.dueDate ? `<div><dt>Prazo</dt><dd>${escaparHtml(dataPorExtenso(pending.dueDate))}</dd></div>` : ''}</dl>`
    : '';
  if (ownBlockers.length) {
    box.insertAdjacentHTML('beforeend', '<p>Esta pendência bloqueia esta etapa e as que dependem dela.</p>');
  } else if (blocked) {
    const names = blockers.map((item) => item.title).join(', ');
    box.insertAdjacentHTML('afterbegin', `<div class="pending-title"><span>!</span><strong>Etapa bloqueada</strong></div><p>Aguarda a pendência em ${escaparHtml(names)}.</p>`);
  }
}

function overlapArea(a, b) {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

function coversCenter(rect, target) {
  const x = target.left + target.width / 2;
  const y = target.top + target.height / 2;
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function pointPatientDetail(card, rect, anchorX, anchorY) {
  const horizontalGap = Math.max(rect.left - anchorX, anchorX - rect.right);
  const verticalGap = Math.max(rect.top - anchorY, anchorY - rect.bottom);
  const sideEdge = horizontalGap > verticalGap;
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  const edgeLength = sideEdge ? height : width;
  const alongEdge = sideEdge ? anchorY - rect.top : anchorX - rect.left;
  const clearance = Math.min(18, edgeLength / 2);
  const offset = Math.max(clearance, Math.min(alongEdge, edgeLength - clearance));

  card.dataset.detailSide = sideEdge
    ? (anchorX < rect.left + width / 2 ? 'left' : 'right')
    : (anchorY < rect.top + height / 2 ? 'top' : 'bottom');
  card.style.setProperty('--detail-anchor', `${offset}px`);
}

function positionPatientDetails(spine) {
  const layer = spine.querySelector('.journey-detail-layer');
  if (!layer || !spine.clientWidth) return;
  const elements = [...spine.querySelectorAll('.journey-stage-detail')];
  if (!elements.length) return;
  const compact = getComputedStyle(spine).getPropertyValue('--journey-vertical').trim() === '1';
  const buttons = [...spine.querySelectorAll('.timeline-node')].filter((button) => !button.closest('[hidden]'));
  const stages = new Map(buttons.filter((button) => button.dataset.stageId).map((button) => [button.dataset.stageId, button]));
  for (const card of elements) {
    const button = stages.get(card.dataset.detailStageId);
    if (!button) continue;
    const target = compact ? button.nextElementSibling : layer;
    if (card.parentElement !== target) target.append(card);
    if (compact) {
      card.style.removeProperty('transform');
      delete card.dataset.detailSide;
    }
  }
  if (compact) {
    const anchors = elements.flatMap((card) => {
      const dot = stages.get(card.dataset.detailStageId)?.querySelector('.node-dot').getBoundingClientRect();
      return dot ? [[card, dot.left + dot.width / 2 - card.getBoundingClientRect().left]] : [];
    });
    for (const [card, offset] of anchors) card.style.setProperty('--detail-anchor', `${offset}px`);
    return;
  }
  const bounds = layer.getBoundingClientRect();
  const top = Math.max(0, document.querySelector('.topbar').getBoundingClientRect().bottom);
  const viewport = { left: 0, right: document.documentElement.clientWidth, top, bottom: window.innerHeight };
  const nodes = buttons.map((button) => ({
    id: button.dataset.stageId, dot: button.querySelector('.node-dot').getBoundingClientRect(),
    box: button.getBoundingClientRect(), main: button.classList.contains('spine-node')
  }));
  const mainNodes = nodes.filter((node) => node.main);
  const leftLimit = bounds.left;
  const rightLimit = bounds.right;
  const cards = elements.map((card) => ({ card, width: card.offsetWidth, height: card.offsetHeight }));
  const occupied = [];
  const positions = [];
  for (const { card, width, height } of cards) {
    const anchor = nodes.find((node) => node.id === card.dataset.detailStageId);
    if (!anchor) continue;
    const { dot, box } = anchor;
    const gap = 9;
    const middle = dot.left + dot.width / 2;
    const centerY = dot.top + dot.height / 2;
    const centered = middle - width / 2;
    const beside = centerY - height / 2;
    const candidates = [
      [box.right + gap, beside], [box.left - width - gap, beside],
      [dot.right + gap, beside], [dot.left - width - gap, beside],
      [dot.right + gap, dot.bottom + gap], [dot.left - width - gap, dot.bottom + gap],
      [centered, box.bottom + gap], [centered, dot.top - height - gap],
      [centered, dot.bottom + gap], [box.right + gap, box.top], [box.left - width - gap, box.top],
      [dot.right + gap, box.bottom - height], [dot.left - width - gap, box.bottom - height],
      [centered, beside]
    ];
    for (const other of occupied) {
      candidates.push([centered, other.bottom + gap], [centered, other.top - height - gap]);
    }
    for (const node of mainNodes) {
      if (node === anchor) continue;
      for (const x of [centered, leftLimit, rightLimit - width]) {
        candidates.push([x, node.box.top - height - gap], [x, node.box.bottom + gap]);
      }
    }
    const anchorVisible = overlapArea(viewport, dot) > 0;
    let best;
    for (const [x, y] of candidates) {
      const left = Math.max(leftLimit, Math.min(x, rightLimit - width));
      const cardTop = Math.max(bounds.top, y);
      const rect = { left, top: cardTop, right: left + width, bottom: cardTop + height };
      const gapFromNode = Math.hypot(
        Math.max(rect.left - middle, middle - rect.right, 0),
        Math.max(rect.top - centerY, centerY - rect.bottom, 0)
      );
      const nearby = gapFromNode <= 200;
      const coversAnchor = overlapArea(rect, dot) > 0;
      const coversMainControl = mainNodes.some((node) => node !== anchor
        && (coversCenter(rect, node.dot) || coversCenter(rect, node.box)));
      let cost = Math.hypot(left + width / 2 - middle, cardTop + height / 2 - centerY) * 8;
      if (anchorVisible) cost += (width * height - overlapArea(viewport, rect)) * .25;
      for (const other of occupied) cost += overlapArea(rect, other) * 12;
      for (const node of nodes) {
        cost += overlapArea(rect, node.dot) * 13 + overlapArea(rect, node.box) * (node.main ? 3 : .7);
      }
      const rank = Number(coversAnchor) * 8 + Number(coversMainControl) * 4 + Number(!nearby) * 2;
      if (!best || rank < best.rank || (rank === best.rank && cost < best.cost)) {
        best = { rect, cost, rank };
      }
    }
    occupied.push(best.rect);
    positions.push({ card, rect: best.rect, anchorX: middle, anchorY: centerY });
  }
  for (const { card, rect, anchorX, anchorY } of positions) {
    card.style.transform = `translate(${rect.left - bounds.left}px, ${rect.top - bounds.top}px)`;
    pointPatientDetail(card, rect, anchorX, anchorY);
  }
}

// Respeita a preferência do sistema por menos animação na rolagem
function movimentoDaRolagem() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

function mostrarAbertura(controle, painel) {
  if (painel.getBoundingClientRect().top > window.innerHeight - 100) {
    controle.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
}

// Leva o foco e o scroll pro encaminhamento ou detalhe da etapa aberta
function rolarParaDetalhePaciente(encaminhamentoId) {
  const encaminhamento = encaminhamentoId && document.querySelector(`#patient-referrals [data-referral-id="${CSS.escape(encaminhamentoId)}"]`);
  const id = [...patientStageIds].at(-1);
  const painel = id && document.getElementById(patientDetailId(id));
  if (!encaminhamento && !painel) return false;
  if (painel) positionPatientDetails(document.getElementById('patient-journey-spine'));
  const foco = encaminhamento || painel.querySelector('.detail-title');
  foco.focus({ preventScroll: true });
  (encaminhamento || painel).scrollIntoView({ block: 'start', behavior: movimentoDaRolagem() });
  return true;
}

function fecharDetalhePaciente(spine, id) {
  patientStageIds.delete(id);
  renderPatientDetails(spine, findJourney(patientJourneyId));
  registrarTelaPaciente('patient-journey');
  spine.querySelector(`.timeline-node[data-stage-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

// Filtra os encaminhamentos que pertencem à jornada informada
function encaminhamentosDaJornada(jornadaId) {
  return (state.referrals || []).filter((item) => item.journey === jornadaId);
}

// Define a classe CSS de acordo com a situação do encaminhamento
function classeSituacaoEncaminhamento(situacao) {
  if (situacao === 'Devolvido') return 'returned';
  if (situacao === 'Realizado') return 'complete';
  return statusClass(situacao);
}

function textoDataEncaminhamento(data) {
  return data ? dataPorExtenso(data) : 'Não informada';
}

// Monta o HTML do card de encaminhamento (com botão de atualizar quando é a tela do Secretariado)
function cartaoEncaminhamento(encaminhamento, administrativo = false) {
  const atualizadoEm = encaminhamento.updatedAt ? dataDoEvento(encaminhamento.updatedAt) : 'Não informado';
  const transicoes = {
    Solicitado: ['Aguardando agendamento', 'Devolvido'],
    'Aguardando agendamento': ['Agendado', 'Devolvido'],
    Agendado: ['Realizado', 'Devolvido'],
    Devolvido: ['Solicitado'],
    Realizado: []
  };
  const podeAtualizar = administrativo && transicoes[encaminhamento.status]?.length;
  return `<article class="referral-card" data-referral-id="${escaparHtml(encaminhamento.id)}" tabindex="-1">
    <div>
      <div class="referral-card-top"><span class="referral-code">${escaparHtml(encaminhamento.id)}</span><span class="status-pill ${classeSituacaoEncaminhamento(encaminhamento.status)}"><i></i>${escaparHtml(encaminhamento.status)}</span></div>
      <h3>${escaparHtml(encaminhamento.journeyTitle || 'Jornada de cuidado')}</h3>
      <p class="referral-patient">${escaparHtml(encaminhamento.patient || 'Paciente')} · ${escaparHtml(encaminhamento.stage || 'Etapa')}</p>
    </div>
    ${podeAtualizar ? `<button class="referral-update" type="button" data-update-referral="${escaparHtml(encaminhamento.id)}">Atualizar situação</button>` : ''}
    <div class="referral-details">
      <div><small>Destino</small><strong>${escaparHtml(encaminhamento.destination || 'Não informado')}</strong></div>
      <div><small>Data da solicitação</small><strong>${escaparHtml(textoDataEncaminhamento(encaminhamento.requestDate))}</strong></div>
      <div><small>Data prevista</small><strong>${escaparHtml(textoDataEncaminhamento(encaminhamento.date))}</strong></div>
      <div><small>Atualizado por</small><strong>${escaparHtml(encaminhamento.updatedBy || 'Não informado')}</strong></div>
      <div><small>Atualizado em</small><strong>${escaparHtml(atualizadoEm)}</strong></div>
      ${encaminhamento.reason ? `<p class="referral-reason"><strong>Motivo da devolução:</strong> ${escaparHtml(encaminhamento.reason)}</p>` : ''}
      ${encaminhamento.owner ? `<div><small>Responsável pela pendência</small><strong>${escaparHtml(encaminhamento.owner)}</strong></div>` : ''}
      ${encaminhamento.nextAction ? `<div class="referral-next-action"><small>Próxima ação</small><strong>${escaparHtml(encaminhamento.nextAction)}</strong></div>` : ''}
    </div>
  </article>`;
}

// Exibe os encaminhamentos vinculados dentro da tela da jornada
function renderEncaminhamentosDaJornada(elemento, jornadaId) {
  const secao = document.querySelector(elemento);
  const lista = secao.querySelector('[data-journey-referrals]');
  const encaminhamentos = encaminhamentosDaJornada(jornadaId);
  secao.hidden = encaminhamentos.length === 0;
  lista.innerHTML = encaminhamentos.length
    ? encaminhamentos.map((item) => cartaoEncaminhamento(item)).join('')
    : '';
}

// Atualiza os contadores e a lista de encaminhamentos na tela do Secretariado
function renderSecretariat() {
  const encaminhamentos = state.referrals || [];
  document.querySelector('#referral-count-active').textContent = String(encaminhamentos.filter((item) => !['Realizado', 'Devolvido'].includes(item.status)).length);
  document.querySelector('#referral-count-scheduled').textContent = String(encaminhamentos.filter((item) => item.status === 'Agendado').length);
  document.querySelector('#referral-count-returned').textContent = String(encaminhamentos.filter((item) => item.status === 'Devolvido').length);
  document.querySelector('#referral-list').innerHTML = encaminhamentos.length
    ? encaminhamentos.map((item) => cartaoEncaminhamento(item, true)).join('')
    : '<p class="referral-empty">Nenhum encaminhamento registrado ainda. Use “Novo encaminhamento” para iniciar o fluxo.</p>';
}

let paginaDaBusca = 1;
let ultimaBusca = 0;

// Busca paginada de pacientes (10 por página); ignora resposta antiga se o profissional digitar de novo
async function renderSearch(pagina = 1) {
  if (session?.role !== 'professional') return;
  const sessaoDaBusca = session;
  const pedido = ++ultimaBusca;
  const busca = document.querySelector('#patient-search').value;
  try {
    const dados = await requisitarApi('/pacientes?' + new URLSearchParams({ busca, pagina }));
    if (pedido !== ultimaBusca || session !== sessaoDaBusca || document.querySelector('#patient-search').value !== busca) return;
    const { pacientes, temProxima } = dados;
    paginaDaBusca = dados.pagina;
    document.querySelector('.results-wrap h2').textContent = pacientes.length ? 'Resultados nesta página: ' + pacientes.length : 'Nenhum paciente encontrado';
    document.querySelector('#patient-results').innerHTML = pacientes.map((paciente) => `<button type="button" class="patient-result" data-escolher-paciente="${escaparHtml(paciente.id)}"><span class="avatar">${escaparHtml(paciente.shortName[0])}</span><span><strong>${escaparHtml(paciente.name)}</strong><small>CNS sintético: ${escaparHtml(paciente.cns)}</small></span><span>Consultar →</span></button>`).join('');
    document.querySelector('#search-pages').hidden = paginaDaBusca === 1 && !temProxima;
    document.querySelector('#search-page').textContent = 'Página ' + paginaDaBusca;
    document.querySelector('#search-previous').disabled = paginaDaBusca === 1;
    document.querySelector('#search-next').disabled = !temProxima;
  } catch (erro) {
    if (pedido === ultimaBusca && session === sessaoDaBusca) showToast('Busca indisponível', erro.message);
  }
}

// Mostra o resumo, jornadas e histórico do paciente selecionado pro profissional
function renderProfessionalHistory() {
  document.querySelector('#professional-history-title').textContent = state.patient.name;
  document.querySelector('#professional-history .breadcrumb span:last-child').textContent = state.patient.name;
  document.querySelector('#professional-history .patient-header p').textContent = 'CNS sintético · ' + state.patient.cns;
  document.querySelector('#professional-history .avatar').textContent = state.patient.shortName.split(' ').slice(0, 2).map((parte) => parte[0]).join('');
  const active = state.journeys.filter((journey) => Model.journeyStatus(journey) !== 'Concluída').length;
  const pending = state.journeys.reduce((count, journey) => count + Model.openPendings(journey).length, 0);
  const stats = document.querySelectorAll('.stat-strip strong');
  stats[0].textContent = String(active);
  stats[1].textContent = String(pending);
  stats[2].textContent = state.events[0] ? dataDoEvento(state.events[0].at) : '—';
  stats[3].textContent = state.patient.unit;
  document.querySelector('#professional-journeys').innerHTML = state.journeys.map((journey) => {
    const info = progress(journey);
    const stage = journey.stages[Model.currentIndex(journey)];
    const situation = Model.journeyStatus(journey);
    const symbol = journeySymbol(journey);
    let description;
    if (situation === 'Planejada') description = 'Aguarda início da jornada';
    else if (situation === 'Concluída') description = 'Jornada concluída';
    else if (situation === 'Aguardando conclusão') description = 'Etapas concluídas · confirmação pendente';
    else if (situation === 'Suspensa') description = `Suspensa · etapa ${info.position} de ${info.total}`;
    else description = stage ? `Etapa atual: ${stage.title} · ${info.position} de ${info.total} etapas` : 'Sem etapa atual';
    return `<article class="professional-journey-card" role="button" tabindex="0" data-screen="professional-manage" data-journey-id="${escaparHtml(journey.id)}" aria-label="Gerenciar ${escaparHtml(journey.title)}">
      <div class="pj-icon ${symbol.css === 'eye' ? 'alt' : ''}">${symbol.glyph}</div><div class="pj-main"><div>${statusPill(situation)}<small>${escaparHtml(journey.id)}</small></div>
      <h3>${escaparHtml(journey.title)}</h3><p>${escaparHtml(description)} · ${info.completed} concluídas</p><div class="mini-progress"><span style="width:${info.percent}%"></span></div></div><span class="result-arrow">→</span>
    </article>`;
  }).join('');
  const activity = document.querySelector('.activity-card');
  activity.querySelectorAll('.activity-item').forEach((item) => item.remove());
  activity.insertAdjacentHTML('beforeend', state.events.slice(0, 4).map((item) => `<div class="activity-item"><span></span><div><strong>${escaparHtml(item.title)}</strong><small>${escaparHtml(dataDoEvento(item.at))} · ${escaparHtml(item.actor)}</small></div></div>`).join(''));
}

// Monta a tela de gestão da jornada pro profissional (etapas, pendências, encaminhamentos, histórico e reúso)
function renderProfessionalManage() {
  const journey = selectedJourney(professionalJourneyId);
  if (!journey) return;
  professionalJourneyId = journey.id;
  const current = Model.currentIndex(journey);
  if (!journey.stages.some((stage) => stage.id === professionalStageId)) professionalStageId = journey.stages[current === -1 ? journey.stages.length - 1 : current]?.id;
  const selected = journey.stages.find((stage) => stage.id === professionalStageId) || journey.stages[0];
  const screen = document.querySelector('#professional-manage');
  const situation = Model.journeyStatus(journey);
  screen.querySelector('.breadcrumb span:last-child').textContent = journey.id;
  screen.querySelector('.manage-heading .status-pill').outerHTML = statusPill(situation);
  screen.querySelector('#professional-manage-title').textContent = journey.title;
  screen.querySelector('.manage-heading p').textContent = `${state.patient.name} · ${journey.id}`;
  const info = progress(journey);
  screen.querySelector('.manage-timeline .count-pill').textContent = `${info.completed} de ${info.total} concluídas`;
  screen.querySelector('#open-situation-modal').disabled = journey.situacao === 'Planejada';
  screen.querySelector('#open-update-modal').disabled = ['Suspensa', 'Concluída'].includes(situation);
  screen.querySelector('#open-update-modal').title = ['Suspensa', 'Concluída'].includes(situation) ? 'Reabra a jornada antes de atualizar uma etapa.' : '';
  renderJourneySpine(screen.querySelector('.journey-spine'), journey, professionalStageId);
  const pending = (selected.pending || []).find((item) => item.status === 'Aberta');
  screen.querySelector('.manage-info h2').textContent = selected.title;
  const values = screen.querySelectorAll('.manage-info dd');
  values[0].textContent = selected.owner;
  values[1].textContent = dataPorExtenso(selected.date);
  values[2].innerHTML = statusPill(selected.status);
  const box = screen.querySelector('.open-pending');
  box.classList.toggle('neutral', !pending);
  box.innerHTML = pending
    ? `<div><span>!</span><strong>Pendência aberta</strong></div><dl><div><dt>Motivo</dt><dd>${escaparHtml(pending.reason)}</dd></div><div><dt>Ação</dt><dd>${escaparHtml(pending.action)}</dd></div><div><dt>Responsável</dt><dd>${escaparHtml(pending.owner)}</dd></div></dl>`
    : '<div><span>✓</span><strong>Sem pendência aberta</strong></div><p>Esta etapa não possui uma ação pendente.</p>';
  screen.querySelector('.situation-card h2').textContent = situation;
  const situationEvent = state.events.find((event) => event.journeyId === journey.id && event.type === 'journey-situation');
  screen.querySelector('.situation-history').innerHTML = situationEvent
    ? `<strong>Última alteração: ${escaparHtml(situationEvent.from)} → ${escaparHtml(situationEvent.to)}</strong><small>Motivo: ${escaparHtml(situationEvent.reason)}</small><small>${escaparHtml(situationEvent.actor)} · ${escaparHtml(dataDoEvento(situationEvent.at))}</small>`
    : '<small>Nenhuma mudança de situação registrada nesta jornada.</small>';
  renderReuso(journey);
  renderDisponibilidade('#professional-referrals-availability', journey);
  renderEncaminhamentosDaJornada('#professional-referrals', journey.id);
}

// Atualiza o resumo lateral do form de criação de jornada
function renderCreateSummary() {
  document.querySelector('#professional-create .breadcrumb button').textContent = '← ' + state.patient.shortName;
  document.querySelector('#professional-create input[disabled]').value = state.patient.name;
  document.querySelector('.summary-patient strong').textContent = state.patient.shortName;
  document.querySelector('.summary-patient small').textContent = 'CNS sintético · ' + state.patient.cns;
  const values = document.querySelectorAll('.form-summary dd');
  values[0].textContent = document.querySelector('#journey-type').value || 'Não definido';
  values[1].textContent = `${document.querySelectorAll('.stage-row').length} definidas`;
  values[2].textContent = document.querySelector('#journey-unit').value;
}

// Redesenha tudo na tela que depende do state atual, de acordo com o perfil logado
function renderAll() {
  if (session?.role === 'manager') {
    renderizarGestor();
    if (document.getElementById('manager-locations').classList.contains('active')) carregarLocaisGestao();
    return;
  }
  renderNotifications();
  if (session?.role === 'secretariat') {
    renderSecretariat();
    return;
  }
  document.querySelector('#today-label').textContent = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()).toUpperCase();
  renderPatientHome();
  renderPatientJourney();
  renderProfessionalHistory();
  renderProfessionalManage();
  renderCreateSummary();
  document.querySelector('#import-patient').textContent = 'Paciente selecionado: ' + state.patient.name + ' · ' + state.patient.id;
}

// Helpers do editor de etapas iniciais (criar, renumerar e reordenar na criação da jornada)
function listarEtapas() {
  return [...editorEtapas.querySelectorAll('.stage-row')];
}

// Clona o template de etapa inicial e preenche nome e responsável
function criarLinhaEtapa(nome = '', responsavel = 'Equipe hospitalar') {
  const linha = document.querySelector('#stage-template').content.firstElementChild.cloneNode(true);
  linha.dataset.chave = crypto.randomUUID();
  linha.dataset.preRequisitoInicial = listarEtapas().at(-1)?.dataset.chave || '';
  linha.querySelector('.stage-name').value = nome;
  linha.querySelector('.stage-owner').value = responsavel;
  adicionarEtapa.before(linha);
  return linha;
}

// Acerta a numeração, botões subir/descer/remover e os pré-requisitos depois de mexer na ordem
function renumerarEtapas() {
  const linhas = listarEtapas();
  linhas.forEach((linha, indice) => {
    const numero = indice + 1;
    linha.querySelector('.stage-number').textContent = `Etapa ${numero}`;
    linha.querySelector('.stage-name').setAttribute('aria-label', `Nome da etapa ${numero}`);
    linha.querySelector('.stage-owner').setAttribute('aria-label', `Responsável pela etapa ${numero}`);
    linha.querySelector('.dependencias-etapa').setAttribute('aria-label', `Pré-requisitos da etapa ${numero}`);
    const subir = linha.querySelector('[data-stage-action="subir"]');
    const descer = linha.querySelector('[data-stage-action="descer"]');
    const remover = linha.querySelector('[data-stage-action="remover"]');
    subir.setAttribute('aria-label', `Mover etapa ${numero} para cima`);
    descer.setAttribute('aria-label', `Mover etapa ${numero} para baixo`);
    remover.setAttribute('aria-label', `Remover etapa ${numero}`);
    subir.disabled = indice === 0;
    descer.disabled = numero === linhas.length;
    remover.disabled = linhas.length === 1;
  });
  atualizarPreRequisitos();
  renderCreateSummary();
}

// Move a linha de etapa pra cima ou pra baixo e renumera tudo
function moverEtapa(linha, destino, depois) {
  if (depois) destino.after(linha);
  else destino.before(linha);
  renumerarEtapas();
  editorEtapas.querySelector('.stage-status').textContent = `Etapa movida para a posição ${listarEtapas().indexOf(linha) + 1}.`;
}

// Abre os campos de pendência quando marca registrar ou editar pendência no modal
function togglePendingFields() {
  const editando = editPendingToggle.checked;
  const preencher = pendingToggle.checked || editando;
  pendingFields.classList.toggle('hidden', !preencher);
  document.querySelector('#pending-reason').required = preencher;
  document.querySelector('#pending-action').required = preencher;
  pendingToggle.disabled = editando;
  resolveToggle.disabled = editando || pendingToggle.checked;
  editPendingToggle.disabled = pendingToggle.checked || resolveToggle.checked;
  const reconheceRisco = editando && editPendingToggle.dataset.blocking === 'true' && !pendingBlocking.checked;
  document.querySelector('#pending-risk-row').hidden = !reconheceRisco;
  pendingRisk.required = reconheceRisco;
  if (!reconheceRisco) pendingRisk.checked = false;
  stageBlockingAlert.hidden = true;
}

function pendenciaDoEncaminhamento(pendencia) {
  return String(pendencia.id || '').startsWith('REF-');
}

function textoImpedimento(stage, pendencias) {
  const orientacao = pendencias.some(pendenciaDoEncaminhamento)
    ? 'O Secretariado precisa tratar a pendência do encaminhamento para liberar o avanço.'
    : 'Resolva a pendência. Se precisar avançar com ela ainda aberta, use “Atualizar pendência aberta”, desmarque “Esta pendência impede o avanço da etapa” e confirme que reconhece os riscos.';
  return `Há uma pendência impeditiva na etapa “${stage.title}”. ${orientacao}`;
}

function validarAvancoNoFormulario(status) {
  const journey = selectedJourney(professionalJourneyId);
  const stage = journey?.stages.find((item) => item.id === professionalStageId);
  if (!stage || !Model.requiresStageClearance(stage, status)) return true;

  const own = resolveToggle.checked ? [] : Model.blockingPendings(stage).filter((item) =>
    !(editPendingToggle.checked && !pendingBlocking.checked && item.id === editPendingToggle.dataset.id));
  const novaImpeditiva = pendingToggle.checked && pendingBlocking.checked;
  const etapa = own.length || novaImpeditiva ? stage : Model.stageBlockers(journey, stage).find((item) => item.id !== stage.id);
  if (!etapa) return true;

  stageBlockingAlert.hidden = false;
  stageBlockingAlert.querySelector('p').textContent = textoImpedimento(etapa, etapa === stage ? own : Model.blockingPendings(etapa));
  const abrir = document.querySelector('#open-blocking-stage');
  abrir.dataset.stageId = etapa.id;
  abrir.hidden = etapa === stage;
  return false;
}

// Preenche o modal de atualização com os valores atuais da etapa escolhida
function fillModalStage() {
  const journey = selectedJourney(professionalJourneyId);
  const stage = journey?.stages.find((item) => item.id === professionalStageId);
  if (!stage) return;
  document.querySelector('#modal-title').textContent = stage.title;
  document.querySelector('#update-stage').value = stage.id;
  stageStatus.value = stage.status;
  stageStatus.dataset.allowedValue = stage.status;
  document.querySelector('#update-date').value = Model.localDate(new Date());
  document.querySelector('#stage-date').value = stage.date || '';
  document.querySelector('#update-owner').value = stage.owner;
  document.querySelector('#update-observation').value = stage.observation || '';
  const abertas = (stage.pending || []).filter((item) => item.status === 'Aberta');
  const editaveis = abertas.filter((item) => !pendenciaDoEncaminhamento(item));
  const pending = editaveis.find((item) => item.blocking !== false) || editaveis[0];
  pendingToggle.checked = false;
  resolveToggle.checked = false;
  editPendingToggle.checked = false;
  editPendingToggle.dataset.id = pending?.id || '';
  editPendingToggle.dataset.blocking = String(Boolean(pending && pending.blocking !== false));
  document.querySelector('#edit-pending-row').classList.toggle('hidden', !pending);
  document.querySelector('#resolve-pending-row').classList.toggle('hidden', !abertas.length || abertas.some(pendenciaDoEncaminhamento));
  document.querySelector('#pending-reason').value = pending?.reason || '';
  document.querySelector('#pending-action').value = pending?.action || '';
  document.querySelector('#pending-owner').value = pending?.owner || 'Paciente';
  pendingBlocking.checked = pending?.blocking !== false;
  document.querySelector('#pending-due').value = pending?.dueDate || '';
  togglePendingFields();
}

// Abre e fecha o modal de atualizar etapa
function openModal() {
  versaoEdicao = selectedJourney(professionalJourneyId)?.versao;
  if (session?.role !== 'professional') return;
  const journey = selectedJourney(professionalJourneyId);
  if (!journey) return;
  if (['Suspensa', 'Concluída'].includes(Model.journeyStatus(journey))) {
    showToast('Jornada indisponível', 'Reabra a jornada antes de atualizar uma etapa.');
    return;
  }
  focusBeforeModal = document.activeElement;
  document.querySelector('#update-stage').innerHTML = journey.stages.map((stage) => `<option value="${escaparHtml(stage.id)}">${escaparHtml(stage.title)}</option>`).join('');
  fillModalStage();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  document.querySelector('#update-stage').focus();
}

function closeModal() {
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  focusBeforeModal?.focus();
}

// Define quais mudanças de situação fazem sentido pro estado atual da jornada
function situationOptions(journey) {
  const status = Model.journeyStatus(journey);
  if (status === 'Aguardando conclusão') return [{ value: 'complete', label: 'Concluir jornada' }];
  if (['Suspensa', 'Concluída'].includes(status)) return [{ value: 'reopen', label: 'Reabrir jornada' }];
  return journey.situacao === 'Planejada' ? [] : [{ value: 'suspend', label: 'Suspender jornada' }];
}

// Adapta o texto e a obrigatoriedade do motivo conforme a ação escolhida (suspender/concluir/reabrir)
function updateSituationRule() {
  const journey = selectedJourney(professionalJourneyId);
  const action = document.querySelector('#situation-action').value;
  const from = Model.journeyStatus(journey);
  const text = action === 'complete'
    ? 'A conclusão só é permitida após todas as etapas serem concluídas e não haver pendências impeditivas abertas.'
    : action === 'reopen' && from === 'Concluída'
      ? 'Ao reabrir, a jornada volta a Ativa. As etapas concluídas e o progresso são preservados.'
      : action === 'reopen' ? 'A jornada volta a “Em andamento”; as etapas mantêm seus registros.'
        : 'A jornada ficará suspensa. Etapas não poderão ser atualizadas até a reabertura.';
  const exigeMotivo = ['suspend', 'reopen'].includes(action);
  document.querySelector('#situation-reason').required = exigeMotivo;
  document.querySelector('#situation-reason-label').firstChild.textContent = exigeMotivo
    ? 'Motivo da alteração (obrigatório)'
    : 'Motivo da alteração (opcional)';
  situationModal.querySelector('.situation-rule').textContent = `${text} Somente o profissional pode alterar a situação. Suspensão e reabertura exigem motivo.`;
  const bloqueio = action === 'complete' && journey.stages.find((stage) => Model.blockingPendings(stage).length);
  const aviso = document.querySelector('#situation-blocking-alert');
  aviso.hidden = !bloqueio;
  aviso.textContent = bloqueio ? textoImpedimento(bloqueio, Model.blockingPendings(bloqueio)) : '';
  return !bloqueio;
}

// Abre e fecha o modal de situação da jornada
function openSituationModal() {
  versaoEdicao = selectedJourney(professionalJourneyId)?.versao;
  if (session?.role !== 'professional') return;
  const journey = selectedJourney(professionalJourneyId);
  if (!journey) return;
  focusBeforeModal = document.activeElement;
  situationModal.querySelector('.situation-current strong').textContent = Model.journeyStatus(journey);
  document.querySelector('#situation-action').innerHTML = situationOptions(journey)
    .map((option) => `<option value="${option.value}">${option.label}</option>`).join('');
  document.querySelector('#situation-reason').value = '';
  situationModal.querySelector('.situation-audit').textContent = `Registro em nome de ${session.name}, com data e horário da confirmação.`;
  updateSituationRule();
  situationModal.classList.add('open');
  situationModal.setAttribute('aria-hidden', 'false');
  document.querySelector('#situation-action').focus();
}

function closeSituationModal() {
  situationModal.classList.remove('open');
  situationModal.setAttribute('aria-hidden', 'true');
  focusBeforeModal?.focus();
}

// Pede o motivo obrigatório quando o encaminhamento tá como Devolvido
function mostrarMotivoDevolucao() {
  const precisaMotivo = document.querySelector('#referral-status').value === 'Devolvido';
  const campo = document.querySelector('#referral-reason-wrap');
  campo.classList.toggle('hidden', !precisaMotivo);
  document.querySelector('#referral-reason').required = precisaMotivo;
}

// Alterna os blocos de campos do modal entre cadastro novo e atualização
function exibirCamposEncaminhamento(editando) {
  const criacao = document.querySelector('#referral-create-fields');
  const atualizacao = document.querySelector('#referral-update-fields');
  criacao.hidden = criacao.disabled = editando;
  atualizacao.hidden = atualizacao.disabled = !editando;
}

// Abre o modal de encaminhamento no modo cadastro novo
function abrirModalEncaminhamentoNovo() {
  if (session?.role !== 'secretariat') return;
  referralEditId = null;
  focusBeforeModal = document.activeElement;
  referralForm.reset();
  document.querySelector('#referral-modal-title').textContent = 'Novo encaminhamento';
  exibirCamposEncaminhamento(false);
  document.querySelector('#referral-request-date').value = Model.localDate(new Date());
  document.querySelector('#referral-reason-wrap').classList.add('hidden');
  document.querySelector('#referral-reason').required = false;
  document.querySelector('#referral-reason').value = '';
  document.querySelector('#referral-submit').textContent = 'Registrar encaminhamento';
  referralModal.classList.add('open');
  referralModal.setAttribute('aria-hidden', 'false');
  selecaoEncaminhamento.iniciar();
}

// Abre o modal de encaminhamento pra atualizar situação, devolver ou reenviar
function abrirModalAtualizarEncaminhamento(id) {
  if (session?.role !== 'secretariat') return;
  const encaminhamento = (state.referrals || []).find((item) => item.id === id);
  const transicoes = {
    Solicitado: ['Aguardando agendamento', 'Devolvido'],
    'Aguardando agendamento': ['Agendado', 'Devolvido'],
    Agendado: ['Realizado', 'Devolvido'],
    Devolvido: ['Solicitado'],
    Realizado: []
  };
  const opcoes = transicoes[encaminhamento?.status] || [];
  if (!encaminhamento || !opcoes.length) return;
  referralEditId = encaminhamento.id;
  focusBeforeModal = document.activeElement;
  referralForm.reset();
  document.querySelector('#referral-modal-title').textContent = `Atualizar ${encaminhamento.id}`;
  selecaoEncaminhamento.cancelar();
  exibirCamposEncaminhamento(true);
  document.querySelector('#referral-context').textContent = `${encaminhamento.patient} · ${encaminhamento.journeyTitle} · ${encaminhamento.stage} · situação atual: ${encaminhamento.status}`;
  document.querySelector('#referral-status').innerHTML = opcoes.map((situacao) => `<option value="${escaparHtml(situacao)}">${escaparHtml(situacao)}</option>`).join('');
  document.querySelector('#referral-reason').value = '';
  mostrarMotivoDevolucao();
  const botaoSalvar = document.querySelector('#referral-submit');
  botaoSalvar.textContent = 'Salvar atualização';
  botaoSalvar.disabled = false;
  referralModal.classList.add('open');
  referralModal.setAttribute('aria-hidden', 'false');
  document.querySelector('#referral-status').focus();
}

// Fecha o modal de encaminhamento e limpa o id temporário
function closeReferralModal() {
  selecaoEncaminhamento.cancelar();
  referralModal.classList.remove('open');
  referralModal.setAttribute('aria-hidden', 'true');
  referralEditId = null;
  focusBeforeModal?.focus();
}

// Delegação global de cliques nos cards, abas, etapas e ações da tela
document.addEventListener('click', async (event) => {
  if (event.target.closest('#new-referral-button')) { abrirModalEncaminhamentoNovo(); return; }
  const botaoAtualizarEncaminhamento = event.target.closest('[data-update-referral]');
  if (botaoAtualizarEncaminhamento) { abrirModalAtualizarEncaminhamento(botaoAtualizarEncaminhamento.dataset.updateReferral); return; }
  const pacienteEscolhido = event.target.closest('[data-escolher-paciente]');
  if (pacienteEscolhido) {
    try {
      if (!await carregarEstado(pacienteEscolhido.dataset.escolherPaciente)) return;
      patientJourneyId = state.journeys[0]?.id; professionalJourneyId = patientJourneyId;
      document.querySelector('#import-form').reset();
      document.querySelector('#import-message').textContent = '';
      document.querySelector('#import-results').replaceChildren();
      showScreen('professional-history');
    } catch (erro) { showToast('Não foi possível consultar', erro.message); }
    return;
  }
  const destination = event.target.closest('[data-screen]');
  if (destination) {
    if (destination.dataset.journeyId) {
      if (destination.dataset.screen === 'patient-journey') {
        patientJourneyId = destination.dataset.journeyId;
        patientStageIds.clear();
        document.getElementById('patient-journey-spine').dataset.openBranchId = '';
        if (destination.dataset.stageId) patientStageIds.add(destination.dataset.stageId);
      }
      if (destination.dataset.screen === 'professional-manage') { professionalJourneyId = destination.dataset.journeyId; professionalStageId = null; }
    }
    showScreen(destination.dataset.screen);
    return;
  }
  const branchClose = event.target.closest('[data-close-journey-branch]');
  const branchToggle = branchClose ? branchClose.closest('.journey-branch-body').previousElementSibling
    : event.target.closest('.journey-branch-toggle');
  if (branchToggle) {
    const spine = branchToggle.closest('.journey-spine');
    const willOpen = !branchClose && branchToggle.getAttribute('aria-expanded') !== 'true';
    const patient = spine.id === 'patient-journey-spine';
    if (patient) patientStageIds.clear();
    setOpenJourneyBranch(spine, willOpen ? branchToggle.dataset.branchId : '');
    if (patient) {
      renderPatientDetails(spine, findJourney(patientJourneyId));
      registrarTelaPaciente('patient-journey');
    }
    if (branchClose) branchToggle.focus({ preventScroll: true });
    else if (willOpen) mostrarAbertura(branchToggle, branchToggle.nextElementSibling);
    return;
  }
  const patientNode = event.target.closest('#patient-journey .timeline-node[data-stage-id]');
  if (patientNode) {
    const spine = patientNode.closest('.journey-spine');
    const id = patientNode.dataset.stageId;
    if (patientStageIds.has(id)) {
      fecharDetalhePaciente(spine, id);
      return;
    }
    if (patientNode.classList.contains('spine-node') && spine.dataset.openBranchId) {
      patientStageIds.clear();
      setOpenJourneyBranch(spine, '');
    }
    patientStageIds.add(id);
    renderPatientDetails(spine, findJourney(patientJourneyId));
    registrarTelaPaciente('patient-journey');
    const card = document.getElementById(patientDetailId(id));
    if (event.detail === 0) card?.querySelector('.detail-title').focus({ preventScroll: true });
    if (card) {
      const rect = card.getBoundingClientRect();
      const header = document.querySelector('.topbar').getBoundingClientRect().bottom;
      if (rect.bottom > window.innerHeight || rect.top < header) {
        card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    }
    return;
  }
  const closePatientDetail = event.target.closest('[data-close-stage-detail]');
  if (closePatientDetail) {
    const card = closePatientDetail.closest('.journey-stage-detail');
    fecharDetalhePaciente(card.closest('.journey-spine'), card.dataset.detailStageId);
    return;
  }
  const professionalNode = event.target.closest('#professional-manage .timeline-node[data-stage-id]');
  if (professionalNode) { professionalStageId = professionalNode.dataset.stageId; renderProfessionalManage(); return; }
  if (event.target.closest('.insight-row a')) { event.preventDefault(); showCompleted = !showCompleted; renderPatientHome(); }
});

// Garante atalhos de teclado (Enter, Espaço, Esc) nas telas e modais
document.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[role="button"][data-screen]')) {
    event.preventDefault(); event.target.click();
  }
  const activeModal = referralModal.classList.contains('open') ? referralModal
    : situationModal.classList.contains('open') ? situationModal
      : modal.classList.contains('open') ? modal : null;
  if (!activeModal) {
    const spine = event.target.closest('#patient-journey-spine');
    if (event.key === 'Escape' && spine && patientStageIds.size) {
      const id = event.target.closest('.journey-stage-detail')?.dataset.detailStageId || [...patientStageIds].at(-1);
      fecharDetalhePaciente(spine, id);
    }
    return;
  }
  if (event.key === 'Escape') {
    if (activeModal === referralModal) closeReferralModal();
    else if (activeModal === modal) closeModal();
    else closeSituationModal();
    return;
  }
  if (event.key === 'Tab') {
    const controls = [...activeModal.querySelectorAll('button, input, select, textarea')].filter((item) => !item.disabled && !item.closest('.hidden, [hidden]'));
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

document.querySelectorAll('.auth-account').forEach((button) => button.addEventListener('click', () => {
  document.querySelector('#login-identifier').value = button.dataset.demoUser;
  document.querySelector('#login-password').value = '123456';
  document.querySelector('#auth-error').hidden = true;
  document.querySelector('.auth-submit').focus();
}));
document.querySelector('#login-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const botao = document.querySelector('.auth-submit');
  botao.disabled = true;
  try {
    const resposta = await requisitarApi('/entrar', 'POST', { email: document.querySelector('#login-identifier').value, senha: document.querySelector('#login-password').value });
    session = resposta.usuario;
    state = estadoVazio();
    await carregarEstado();
    document.querySelector('#auth-error').hidden = true;
    document.querySelector('#login-password').value = '';
    applySession();
  } catch (erro) {
    session = null;
    const mensagem = document.querySelector('#auth-error');
    mensagem.textContent = erro.message;
    mensagem.hidden = false;
  } finally { botao.disabled = false; }
});

// Faz logout na API, limpa o estado local e volta pra tela de login
async function sairDaSessao() {
  try {
    await requisitarApi('/sair', 'POST', {});
    if (session?.role === 'patient') history.replaceState(null, '');
    session = null; state = estadoVazio();
    showLogin();
    document.querySelector('#login-identifier').value = '';
    document.querySelector('#login-password').value = '';
    document.querySelector('#login-identifier').focus();
  } catch (erro) { showToast('Não foi possível sair', erro.message); }
}
document.querySelectorAll('[data-sair]').forEach((botao) => botao.addEventListener('click', sairDaSessao));

menuButton.addEventListener('click', () => {
  const open = document.body.classList.toggle('menu-open');
  if (open) closeNotifications();
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
});
document.querySelectorAll('.help-button').forEach((botao) => botao.addEventListener('click', () => {
  if (session?.role === 'patient') document.querySelector('#help-dialog').showModal();
  else showToast('Demonstração FLUXSUS', 'Para trocar de perfil, saia e acesse a outra conta de demonstração.');
}));

document.querySelector('#search-button').addEventListener('click', () => renderSearch());
document.querySelector('#search-previous').addEventListener('click', () => renderSearch(paginaDaBusca - 1));
document.querySelector('#search-next').addEventListener('click', () => renderSearch(paginaDaBusca + 1));
document.querySelector('#patient-search').addEventListener('input', () => {
  ultimaBusca += 1;
  document.querySelector('#search-pages').hidden = true;
  document.querySelector('#patient-results').replaceChildren();
  document.querySelector('.results-wrap h2').textContent = 'Resultados da busca';
});
document.querySelector('#patient-search').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); renderSearch(); } });

adicionarEtapa.addEventListener('click', () => {
  if (listarEtapas().length >= 6) { showToast('Limite da demonstração', 'Esta trilha comporta até 6 etapas.'); return; }
  const linha = criarLinhaEtapa();
  renumerarEtapas();
  linha.querySelector('.stage-name').focus();
});
editorEtapas.addEventListener('click', (evento) => {
  const botao = evento.target.closest('[data-stage-action]');
  if (!botao || botao.disabled) return;
  const linha = botao.closest('.stage-row');
  const linhas = listarEtapas();
  const indice = linhas.indexOf(linha);
  if (botao.dataset.stageAction === 'remover') {
    etapaParaRemover = linha;
    const nome = linha.querySelector('.stage-name').value.trim() || `Etapa ${indice + 1}`;
    confirmarRemocaoEtapa.querySelector('#stage-remove-name').textContent = nome;
    confirmarRemocaoEtapa.querySelector('#stage-remove-dependencies').hidden =
      !editorEtapas.querySelector(`.stage-prerequisites input[value="${linha.dataset.chave}"]:checked`);
    confirmarRemocaoEtapa.returnValue = '';
    confirmarRemocaoEtapa.showModal();
    return;
  }
  const descendo = botao.dataset.stageAction === 'descer';
  moverEtapa(linha, linhas[indice + (descendo ? 1 : -1)], descendo);
  (botao.disabled ? linha.querySelector('.stage-name') : botao).focus();
});

// Confirmação do diálogo de remover etapa inicial (só remove se o usuário confirmar)
confirmarRemocaoEtapa.addEventListener('close', () => {
  const linha = etapaParaRemover;
  etapaParaRemover = null;
  if (confirmarRemocaoEtapa.returnValue !== 'remover' || !linha) return;
  const linhas = listarEtapas();
  const indice = linhas.indexOf(linha);
  if (indice < 0 || linhas.length < 2) return;
  linha.remove();
  renumerarEtapas();
  editorEtapas.querySelector('.stage-status').textContent = `Etapa ${indice + 1} removida.`;
  (linhas[indice + 1] || linhas[indice - 1]).querySelector('.stage-name').focus();
});

// Drag-and-drop pela alça pra reordenar as etapas iniciais na criação de jornada
let arrasteEtapa;
editorEtapas.addEventListener('pointerdown', (evento) => {
  const alca = evento.target.closest('.stage-grip');
  if (!alca || evento.button !== 0 || !evento.isPrimary || listarEtapas().length < 2) return;
  evento.preventDefault();
  const linha = alca.closest('.stage-row');
  arrasteEtapa = { linha, ponteiro: evento.pointerId, destino: null, depois: false };
  editorEtapas.setPointerCapture(evento.pointerId);
  linha.classList.add('stage-dragging');
});

editorEtapas.addEventListener('pointermove', (evento) => {
  if (arrasteEtapa?.ponteiro !== evento.pointerId) return;
  const { linha, destino: anterior } = arrasteEtapa;
  const alvo = document.elementFromPoint(evento.clientX, evento.clientY)?.closest('.stage-row');
  const linhas = listarEtapas();
  const destino = alvo !== linha && linhas.includes(alvo) ? alvo : null;
  if (anterior === destino) return;
  anterior?.classList.remove('stage-drop-before', 'stage-drop-after');
  const depois = destino && linhas.indexOf(destino) > linhas.indexOf(linha);
  destino?.classList.add(depois ? 'stage-drop-after' : 'stage-drop-before');
  Object.assign(arrasteEtapa, { destino, depois });
});

// Finaliza o arraste da etapa, limpa os destaques visuais e aplica a nova posição se soltou num destino válido
function terminarArrasteEtapa(evento) {
  if (arrasteEtapa?.ponteiro !== evento.pointerId) return;
  const { linha, destino, depois } = arrasteEtapa;
  arrasteEtapa = null;
  linha.classList.remove('stage-dragging');
  destino?.classList.remove('stage-drop-before', 'stage-drop-after');
  if (evento.type === 'pointerup' && destino) moverEtapa(linha, destino, depois);
}

['pointerup', 'pointercancel', 'lostpointercapture'].forEach((tipo) => editorEtapas.addEventListener(tipo, terminarArrasteEtapa));

createForm.addEventListener('input', renderCreateSummary);
createForm.addEventListener('change', renderCreateSummary);
// Envia o form de criar jornada nova pro back
createForm.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (session?.role !== 'professional' || !createForm.reportValidity()) return;
  try {
    const linhas = listarEtapas();
    const etapas = linhas.map((linha) => ({
      nome: linha.querySelector('.stage-name').value, responsavel: linha.querySelector('.stage-owner').value,
      preRequisitos: [...linha.querySelectorAll('.stage-prerequisites input:checked')]
        .map((opcao) => linhas.findIndex((outra) => outra.dataset.chave === opcao.value))
    }));
    const criada = await salvarAlteracao('/jornadas', 'POST', {
      pacienteId: state.patient.id, titulo: document.querySelector('#journey-name').value,
      tipo: document.querySelector('#journey-type').value, objetivo: document.querySelector('#journey-objective').value,
      inicio: document.querySelector('#journey-start').value, unidade: document.querySelector('#journey-unit').value,
      localId: document.querySelector('#journey-unit').selectedOptions[0]?.dataset.localId, etapas
    });
    professionalJourneyId = criada.id; professionalStageId = null;
    showScreen('professional-manage');
    showToast('Jornada criada', 'A jornada planejada já está disponível para o paciente.');
  } catch (erro) { showToast('Confira a jornada', erro.message); }
});

document.querySelector('#open-update-modal').addEventListener('click', openModal);
document.querySelector('.modal-close').addEventListener('click', closeModal);
document.querySelector('.modal-cancel').addEventListener('click', closeModal);
modal.addEventListener('click', (event) => { if (event.target === modal) closeModal(); });
document.querySelector('#update-stage').addEventListener('change', (event) => {
  professionalStageId = event.target.value;
  renderProfessionalManage();
  fillModalStage();
});
document.querySelector('#open-blocking-stage').addEventListener('click', (event) => {
  professionalStageId = event.currentTarget.dataset.stageId;
  renderProfessionalManage();
  fillModalStage();
  stageStatus.focus();
});
pendingToggle.addEventListener('change', () => {
  if (pendingToggle.checked) { editPendingToggle.checked = false; resolveToggle.checked = false; }
  togglePendingFields();
});
editPendingToggle.addEventListener('change', () => {
  if (editPendingToggle.checked) { pendingToggle.checked = false; resolveToggle.checked = false; }
  togglePendingFields();
});
resolveToggle.addEventListener('change', () => {
  if (resolveToggle.checked) { pendingToggle.checked = false; editPendingToggle.checked = false; }
  togglePendingFields();
});
pendingBlocking.addEventListener('change', togglePendingFields);
stageStatus.addEventListener('change', () => {
  const status = stageStatus.value;
  stageBlockingAlert.hidden = true;
  if (!validarAvancoNoFormulario(status)) {
    stageStatus.value = stageStatus.dataset.allowedValue;
    return;
  }
  stageStatus.dataset.allowedValue = status;
  const journey = selectedJourney(professionalJourneyId);
  const stage = journey?.stages.find((item) => item.id === professionalStageId);
  if (stage && ['Pendente', 'Devolvido'].includes(status) && !(stage.pending || []).some((item) => item.status === 'Aberta')) {
    pendingToggle.checked = true;
    togglePendingFields();
  }
});
// Envia a atualização de etapa e pendências pro back
updateForm.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (!stageBlockingAlert.hidden || !validarAvancoNoFormulario(stageStatus.value)) return;
  if (!updateForm.reportValidity()) return;
  try {
    await salvarAlteracao(`/jornadas/${professionalJourneyId}/etapas/${professionalStageId}`, 'PUT', {
      versao: versaoEdicao, situacao: stageStatus.value,
      data: document.querySelector('#stage-date').value, responsavel: document.querySelector('#update-owner').value,
      observacao: document.querySelector('#update-observation').value, resolverPendencia: resolveToggle.checked,
      reconheceuRisco: pendingRisk.checked,
      pendenciaId: editPendingToggle.checked ? editPendingToggle.dataset.id : null,
      pendencia: pendingToggle.checked || editPendingToggle.checked ? {
        motivo: document.querySelector('#pending-reason').value, acao: document.querySelector('#pending-action').value,
        responsavel: document.querySelector('#pending-owner').value, prazo: document.querySelector('#pending-due').value,
        bloqueante: pendingBlocking.checked
      } : null
    });
    closeModal();
    showToast('Alteração salva', 'Etapa e próximo passo atualizados também para o paciente.');
  } catch (erro) { showToast('Alteração não salva', erro.message); }
});

document.querySelector('#open-situation-modal').addEventListener('click', openSituationModal);
document.querySelector('.situation-close').addEventListener('click', closeSituationModal);
document.querySelector('.situation-cancel').addEventListener('click', closeSituationModal);
situationModal.addEventListener('click', (event) => { if (event.target === situationModal) closeSituationModal(); });
document.querySelector('#situation-action').addEventListener('change', updateSituationRule);
// Envia a mudança de situação da jornada (suspender, concluir ou reabrir)
situationForm.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (!updateSituationRule()) return;
  if (!situationForm.reportValidity()) return;
  try {
    const acoes = { suspend: 'suspender', complete: 'concluir', reopen: 'reabrir' };
    await salvarAlteracao(`/jornadas/${professionalJourneyId}/situacao`, 'POST', {
      versao: versaoEdicao, acao: acoes[document.querySelector('#situation-action').value], motivo: document.querySelector('#situation-reason').value
    });
    closeSituationModal();
    showToast('Situação atualizada', 'A alteração e sua autoria foram registradas no servidor.');
  } catch (erro) { showToast('Alteração não salva', erro.message); }
});

document.querySelector('.referral-close').addEventListener('click', closeReferralModal);
document.querySelector('.referral-cancel').addEventListener('click', closeReferralModal);
referralModal.addEventListener('click', (event) => { if (event.target === referralModal) closeReferralModal(); });
document.querySelector('#referral-status').addEventListener('change', mostrarMotivoDevolucao);
// Envia o cadastro ou atualização do encaminhamento do Secretariado
referralForm.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (!referralForm.reportValidity()) return;
  const editando = Boolean(referralEditId);
  try {
    let caminho, metodo, dados;
    if (referralEditId) {
      const encaminhamento = state.referrals.find((item) => item.id === referralEditId);
      caminho = `/encaminhamentos/${encodeURIComponent(referralEditId)}`;
      metodo = 'PUT';
      dados = {
        versao: encaminhamento.journeyVersion,
        situacao: document.querySelector('#referral-status').value,
        motivo: document.querySelector('#referral-reason').value
      };
    } else {
      const selecao = selecaoEncaminhamento.obter();
      if (!selecao) return;
      caminho = '/encaminhamentos';
      metodo = 'POST';
      dados = {
        ...selecao,
        destino: document.querySelector('#referral-destination').value,
        dataSolicitacao: document.querySelector('#referral-request-date').value,
        data: document.querySelector('#referral-date').value,
        situacao: 'Solicitado',
        motivo: ''
      };
    }
    await salvarAlteracao(caminho, metodo, dados);
    closeReferralModal();
    showToast(editando ? 'Encaminhamento atualizado' : 'Encaminhamento registrado', 'A atualização ficou disponível nas jornadas vinculadas.');
  } catch (erro) {
    showToast('Não foi possível salvar', erro.message);
  }
});

// Atualização manual pelo botão Atualizar (com feedback por toast e status acessível)
async function atualizarPeloBotao(evento) {
  if (evento.currentTarget.closest('.mobile-actions')) {
    closeMenu();
    menuButton.focus({ preventScroll: true });
  }
  const situacao = document.querySelector('#refresh-status');
  try {
    if (await atualizarDados(true)) {
      situacao.textContent = 'Dados atualizados';
      showToast('Dados atualizados', 'A tela mostra os dados mais recentes do servidor.');
    }
  } catch (erro) {
    situacao.textContent = 'Não foi possível atualizar';
    showToast('Atualização indisponível', erro.message);
  }
}
document.querySelectorAll('[data-atualizar]').forEach((botao) => botao.addEventListener('click', atualizarPeloBotao));
document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarDados(); });
document.querySelector('.form-summary').insertAdjacentHTML('beforeend', '<div class="info-box"><strong>Cenário sintético</strong><p>Cria uma jornada de exemplo com dois exames independentes e consulta condicionada aos dois.</p><button class="ghost-button" type="button" id="parallel-example">Criar exemplo com etapas paralelas</button></div>');
document.querySelector('#parallel-example').addEventListener('click', async () => {
  if (session?.role !== 'professional') return;
  try {
    const criada = await salvarAlteracao('/jornadas', 'POST', {
      pacienteId: state.patient.id, titulo: 'Avaliação com etapas paralelas', tipo: 'Demonstração sintética',
      objetivo: 'Demonstrar duas etapas independentes antes da consulta.',
      unidade: 'Hospital Universitário', inicio: Model.localDate(new Date()),
      etapas: [
        { nome: 'Triagem inicial', responsavel: 'Equipe hospitalar', preRequisitos: [] },
        { nome: 'Exame A', responsavel: 'Setor de exames', preRequisitos: [0] },
        { nome: 'Exame B', responsavel: 'Laboratório', preRequisitos: [0] },
        { nome: 'Consulta de avaliação', responsavel: 'Profissional de Saúde', preRequisitos: [1, 2] }
      ]
    });
    professionalJourneyId = criada.id; professionalStageId = null; showScreen('professional-manage');
    showToast('Exemplo criado', 'Inicie e conclua a triagem para liberar os dois exames.');
  } catch (erro) { showToast('Não foi possível criar', erro.message); }
});

window.addEventListener('focus', () => atualizarDados());
setInterval(atualizarDados, 8000);

document.querySelector('#journey-start').value = Model.localDate(new Date());
criarLinhaEtapa('Avaliação inicial no hospital');
criarLinhaEtapa('Exames laboratoriais', 'Laboratório');
criarLinhaEtapa('Consulta com especialista', 'Especialista');
renumerarEtapas();
const journeyPathObserver = new ResizeObserver((entries) => entries.forEach(({ target }) => scheduleJourneyLayout(target)));
document.querySelectorAll('.journey-spine').forEach((spine) => {
  journeyPathObserver.observe(spine);
  spine.addEventListener('scroll', (event) => {
    if (event.target.matches('.journey-branch-viewport')) scheduleJourneyLayout(spine);
  }, true);
});
iniciarAplicacao();

// Mantém os checkboxes de pré-requisitos em dia com as etapas que estão no form
function atualizarPreRequisitos() {
  const linhas = listarEtapas();
  linhas.forEach((linha) => {
    const lista = linha.querySelector('.stage-prerequisites');
    const escolhas = [...lista.querySelectorAll('input:checked')].map((opcao) => opcao.value);
    if (linha.dataset.preRequisitoInicial) escolhas.push(linha.dataset.preRequisitoInicial);
    delete linha.dataset.preRequisitoInicial;
    linha.querySelector('.dependencias-etapa').hidden = linhas.length === 1;
    lista.innerHTML = linhas.map((outra, indice) => {
      if (outra === linha) return '';
      const chave = outra.dataset.chave;
      const nome = outra.querySelector('.stage-name').value.trim() || `Etapa ${indice + 1}`;
      return `<label><input type="checkbox" value="${chave}" ${escolhas.includes(chave) ? 'checked' : ''}><span>${escaparHtml(nome)}</span></label>`;
    }).join('');
  });
}
editorEtapas.addEventListener('input', (evento) => {
  const campo = evento.target;
  if (!campo.matches('.stage-name')) return;
  const linha = campo.closest('.stage-row');
  const nome = campo.value.trim() || linha.querySelector('.stage-number').textContent;
  editorEtapas.querySelectorAll(`.stage-prerequisites input[value="${linha.dataset.chave}"] + span`).forEach((rotulo) => {
    rotulo.textContent = nome;
  });
});

// Lista as próximas etapas e indica se cada uma tá disponível, bloqueada ou à espera de pré-requisito
function renderDisponibilidade(seletor, jornada) {
  const painel = document.querySelector(seletor);
  const disponibilidade = jornada.stageAvailability || {};
  const proximas = Model.orderedStages(jornada).filter((etapa) => etapa.status !== 'Concluído');
  painel.hidden = !proximas.length || ['Suspensa', 'Concluída'].includes(jornada.situacao);
  painel.innerHTML = `<h2>Próximas etapas</h2><ul>${proximas.map((etapa) => {
    const situacao = disponibilidade[etapa.id]?.blockingStageIds ? disponibilidade[etapa.id] : Model.stageAvailability(jornada, etapa);
    const nomeDaEtapa = (id) => jornada.stages.find((item) => item.id === id)?.title || id;
    const dependencias = situacao.missing.map(nomeDaEtapa);
    const statusDisponivel = etapa.status === 'Aguardando' ? 'Disponível' : etapa.status;
    const resumo = situacao.available ? statusDisponivel : situacao.blocked
      ? `Bloqueada por pendência em ${situacao.blockingStageIds.map(nomeDaEtapa).join(', ')}` : dependencias.length
        ? 'Aguarda ' + dependencias.join(', ') : 'Aguarda início da jornada';
    return `<li><strong>${escaparHtml(etapa.title)}</strong> · ${escaparHtml(resumo)}</li>`;
  }).join('')}</ul>`;
}

// Fecha o painel de avisos e devolve o foco pro sino quando precisa
function closeNotifications(restoreFocus = false) {
  const wasOpen = !notificationPanel.hidden;
  notificationPanel.hidden = true;
  document.querySelector('.notification').setAttribute('aria-expanded', 'false');
  if (restoreFocus && wasOpen) document.querySelector('.notification').focus();
}

// Atualiza a contagem de não lidos no sino e monta a lista de avisos no painel
function renderNotifications() {
  const avisos = state.notifications || [];
  document.querySelector('.notification span').textContent = String(avisos.filter((aviso) => !aviso.readAt).length);
  notificationPanel.querySelector('.notification-list').innerHTML = avisos.length
    ? avisos.map((aviso) => `<div role="listitem"><button type="button" class="notification-item" data-aviso="${escaparHtml(aviso.id)}"><span>${aviso.readAt ? '✓' : '!'}</span><span><strong>${escaparHtml(aviso.title)}</strong><small>${escaparHtml(aviso.patientName || '')} · ${escaparHtml(aviso.journeyTitle || '')} · ${escaparHtml(aviso.stageTitle || '')}</small><small>${escaparHtml(aviso.action)}</small>${aviso.reason ? `<em>${escaparHtml(aviso.reason)}</em>` : ''}<small>Responsável: ${escaparHtml(aviso.owner || 'Equipe responsável')}${aviso.dueDate ? ` · Prazo: ${escaparHtml(dataPorExtenso(aviso.dueDate))}` : ''}</small><small>${aviso.actor ? `Por ${escaparHtml(aviso.actor)} · ` : ''}${escaparHtml(new Date(aviso.at).toLocaleString('pt-BR'))} · ${aviso.readAt ? 'Lido' : 'Não lido'}</small></span></button></div>`).join('')
    : '<div role="listitem"><p class="notification-empty">Nenhum aviso disponível.</p></div>';
}

document.querySelector('.notification').addEventListener('click', () => {
  closeMenu();
  notificationPanel.hidden = !notificationPanel.hidden;
  document.querySelector('.notification').setAttribute('aria-expanded', String(!notificationPanel.hidden));
  if (!notificationPanel.hidden) notificationPanel.querySelector('.notification-close').focus();
});
document.querySelector('.notification-close').addEventListener('click', () => closeNotifications(true));
notificationPanel.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape') closeNotifications(true);
});
notificationPanel.addEventListener('click', async (evento) => {
  const botao = evento.target.closest('[data-aviso]');
  if (!botao) return;
  const aviso = state.notifications.find((item) => item.id === botao.dataset.aviso);
  if (!aviso) return;
  const sessaoDoAviso = session;
  botao.disabled = true;
  try {
    await requisitarApi('/avisos/' + encodeURIComponent(aviso.id) + '/ler', 'POST', {});
    if (sessaoDoAviso !== session || !await carregarEstado(aviso.patientId)) return;
    closeNotifications();
    if (session.role === 'secretariat') {
      showScreen('secretariat-referrals');
      const encaminhamento = (state.referrals || []).find((item) => aviso.referralId && item.id === aviso.referralId)
        || (state.referrals || []).find((item) => item.journey === aviso.journeyId && item.stageId === aviso.stageId)
        || (state.referrals || []).find((item) => item.journey === aviso.journeyId);
      const alvo = encaminhamento
        ? (document.querySelector(`[data-update-referral="${CSS.escape(encaminhamento.id)}"]`)
          || document.querySelector(`[data-referral-id="${CSS.escape(encaminhamento.id)}"]`))
        : null;
      if (alvo) {
        alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
        alvo.focus();
      } else {
        const contexto = [aviso.patientName, aviso.stageTitle].filter(Boolean).join(' · ');
        showToast('Item administrativo', contexto ? `Nenhum encaminhamento cadastrado ainda para ${contexto}.` : 'Nenhum encaminhamento correspondente encontrado.');
        const botaoNovo = document.querySelector('#new-referral-button');
        if (botaoNovo && !botaoNovo.disabled) {
          botaoNovo.focus();
        } else {
          const titulo = document.querySelector('#secretariat-referrals h1');
          if (titulo) { titulo.setAttribute('tabindex', '-1'); titulo.focus(); }
        }
      }
    } else if (session.role === 'professional') {
      professionalJourneyId = aviso.journeyId;
      professionalStageId = aviso.stageId;
      showScreen('professional-manage');
    } else {
      const encaminhamento = state.referrals.find((item) => item.id === aviso.referralId && item.journey === aviso.journeyId);
      patientJourneyId = aviso.journeyId;
      patientStageIds.clear();
      if (!encaminhamento && aviso.stageId) patientStageIds.add(aviso.stageId);
      showScreen('patient-journey', { encaminhamentoId: encaminhamento?.id });
    }
  } catch (erro) {
    showToast('Não foi possível abrir o aviso', erro.message);
  } finally {
    botao.disabled = false;
  }
});

document.querySelector('#load-fhir-example').addEventListener('click', () => {
  document.querySelector('#import-json').value = JSON.stringify({resourceType:'Bundle',type:'collection',entry:[{resource:{resourceType:'Patient',id:state.patient.id}},{resource:{resourceType:'Observation',id:'RES-' + crypto.randomUUID(),status:'final',subject:{reference:'Patient/' + state.patient.id},code:{text:'Exame A (sintético)'},effectiveDateTime:'2026-11-01',valueString:'Resultado sintético para demonstração. Sem interpretação clínica.'}}]},null,2);
});
document.querySelector('#import-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (session?.role !== 'professional' || !state.patient.id) return;
  const mensagem = document.querySelector('#import-message');
  try {
    const bundle = JSON.parse(document.querySelector('#import-json').value);
    const resultado = await salvarAlteracao('/resultados', 'POST', { bundle, pacienteId: state.patient.id });
    mensagem.textContent = 'Resultado importado. A associação à jornada exige confirmação do profissional.';
    document.querySelector('#import-results').innerHTML = `<div class="reuse-confirmed"><strong>${escaparHtml(resultado.id)} · ${escaparHtml(resultado.type)}</strong><p>${escaparHtml(resultado.content)}</p></div>`;
  } catch (erro) { mensagem.textContent = erro.message; }
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('#open-reuse') || session?.role !== 'professional') return;
  const journey = selectedJourney(professionalJourneyId);
  const dialog = document.querySelector('#reuse-dialog');
  versaoEdicao = journey.versao;
  dialog.querySelector('h2 + p').textContent = state.patient.name + ' · ' + state.patient.id;
  const etapa = journey?.stages.find((item) => item.id === professionalStageId);
  if (!etapa) return;
  document.querySelector('#reuse-destination').textContent = etapa.title;
  document.querySelector('#reuse-reason').value = '';
  document.querySelector('#reuse-error').textContent = '';
  document.querySelector('#reuse-reviewed').checked = false;
  fillReuseResults();
  dialog.showModal();
});
document.querySelector('#reuse-cancel').addEventListener('click', () => document.querySelector('#reuse-dialog').close());
document.querySelector('#reuse-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  try {
    await salvarAlteracao(`/jornadas/${professionalJourneyId}/etapas/${professionalStageId}/reuso`, 'POST', {
      versao: versaoEdicao, resultadoId: selectedReuseResult()?.id,
      motivo: document.querySelector('#reuse-reason').value, confirmado: document.querySelector('#reuse-reviewed').checked
    });
    document.querySelector('#reuse-dialog').close();
    showToast('Reúso confirmado', 'Associação registrada sem alterar o resultado original ou concluir a etapa.');
  } catch (erro) { document.querySelector('#reuse-error').textContent = erro.message; }
});

// Helpers do modal de confirmação de reúso de resultado FHIR
function reuseResults() { return state.results || []; }


function selectedReuseResult() { return reuseResults().find((r) => r.id === document.querySelector('#reuse-result').value); }
function showReuseResult() {
  const result = selectedReuseResult();
  document.querySelector('#reuse-reviewed').checked = false;
  document.querySelector('#reuse-result-data').innerHTML = result ? `<strong>${escaparHtml(result.id)} · ${escaparHtml(result.type)}</strong><p>Data: ${escaparHtml(dataPorExtenso(result.date))} · Origem: ${escaparHtml(result.origin)}</p><p>${escaparHtml(result.content)}</p>` : '<p>Não há resultado deste paciente.</p>';
}
function fillReuseResults() {
  document.querySelector('#reuse-result').innerHTML = reuseResults().map((r) => `<option value="${escaparHtml(r.id)}">${escaparHtml(r.id)} · ${escaparHtml(r.type)}</option>`).join('');
  showReuseResult();
}
document.querySelector('#reuse-result').addEventListener('change', showReuseResult);

// Exibe os resultados já associados à jornada e o botão pra avaliar novo reúso
function renderReuso(jornada) {
  const registros = jornada.stages.flatMap((etapa) => etapa.reusedResults || []);
  const bloqueada = ['Suspensa', 'Concluída'].includes(jornada.situacao);
  document.querySelector('#professional-reuse').innerHTML = `<h2>Reúso de resultados</h2>
    ${registros.length ? `<ul>${registros.map((item) => `<li><strong>${escaparHtml(item.type)}</strong> · ${escaparHtml(item.origin)}<br>${escaparHtml(item.reason)} · ${escaparHtml(item.actor)} · ${escaparHtml(dataDoEvento(item.at))}</li>`).join('')}</ul>` : '<p>Nenhum resultado associado.</p>'}
    <button class="ghost-button" type="button" id="open-reuse" ${bloqueada || !state.results?.length ? 'disabled' : ''}>Avaliar resultado para reúso</button>`;
}
