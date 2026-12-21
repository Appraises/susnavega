(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FluxsusModel = api;
})(globalThis, function () {
  'use strict';

  // Formata data local sem deixar o fuso bagunçar o dia
  function localDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // Gera uma data de exemplo a partir de um deslocamento em dias
  function offsetDate(base, days) {
    const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
    return localDate(date);
  }

  // Dados sintéticos iniciais de pacientes, jornadas e etapas pra demo
  function seedState(now = new Date()) {
    const stamp = now.toISOString();
    const stage = (id, title, status, date, owner, location, summary, note = '') => ({
      id, title, status, date, owner, location, summary, note, observation: '', pending: []
    });
    const cardiology = [
      stage('JN-2048-S1', 'Encaminhamento recebido', 'Concluído', offsetDate(now, -27), 'Equipe APS', 'UBS Centro', 'A UBS registrou e enviou seu encaminhamento para a cardiologia.', 'Nenhuma ação necessária.'),
      stage('JN-2048-S2', 'Triagem cardiológica', 'Concluído', offsetDate(now, -20), 'Enf. Carla Reis', 'Hospital Universitário', 'A equipe realizou a avaliação inicial e definiu os próximos exames.', 'Etapa concluída sem pendências.'),
      stage('JN-2048-S3', 'Eletrocardiograma', 'Agendado', offsetDate(now, 7), 'Setor de Cardiologia', 'Hospital Universitário — Bloco B', 'Exame que registra a atividade elétrica do coração e ajuda na avaliação cardiológica.'),
      stage('JN-2048-S4', 'Consulta cardiológica', 'Aguardando', offsetDate(now, 15), 'Equipe de Cardiologia', 'Hospital Universitário — Ambulatório 4', 'Consulta para avaliação dos exames e definição da conduta clínica.'),
      stage('JN-2048-S5', 'Avaliação e diagnóstico', 'Aguardando', '', 'Cardiologia', 'Hospital Universitário', 'Integração dos resultados e registro da avaliação profissional.'),
      stage('JN-2048-S6', 'Plano de acompanhamento', 'Aguardando', '', 'Equipe APS', 'UBS Centro', 'Definição das orientações e do acompanhamento após a avaliação.')
    ];
    cardiology[2].pending.push({
      id: 'JN-2048-PEND-01', status: 'Aberta', reason: 'Documento de identificação necessário',
      action: 'Leve um documento com foto no dia do exame.', owner: 'Paciente',
      dueDate: offsetDate(now, 7), createdAt: stamp
    });

    return {
      version: 2,
      patient: { id: 'PAC-001', name: 'Maria da Conceição Costa', shortName: 'Maria Costa', cns: '0000004821', birthDate: '1978-03-14', unit: 'UBS Centro' },
      journeys: [
        { id: 'JN-2048', patientId: 'PAC-001', title: 'Acompanhamento cardiológico', type: 'Acompanhamento especializado', unit: 'Hospital Universitário', startDate: offsetDate(now, -27), updatedAt: stamp, stages: cardiology },
        { id: 'JN-1832', patientId: 'PAC-001', title: 'Acompanhamento oftalmológico', type: 'Acompanhamento especializado', unit: 'Clínica Escola', startDate: offsetDate(now, -8), updatedAt: stamp, stages: [
          stage('JN-1832-S1', 'Encaminhamento à oftalmologia', 'Aguardando', '', 'Secretariado', 'Clínica Escola', 'O secretariado confere o encaminhamento e informa o próximo agendamento.'),
          stage('JN-1832-S2', 'Avaliação oftalmológica', 'Aguardando', '', 'Oftalmologia', 'Clínica Escola', 'Avaliação inicial com a equipe de oftalmologia.'),
          stage('JN-1832-S3', 'Exames complementares', 'Aguardando', '', 'Oftalmologia', 'Clínica Escola', 'Exames definidos pela equipe responsável.'),
          stage('JN-1832-S4', 'Plano de acompanhamento', 'Aguardando', '', 'Equipe APS', 'UBS Centro', 'Orientações e acompanhamento após a avaliação.')
        ] }
      ],
      events: [
        { id: 'EV-1', journeyId: 'JN-2048', title: 'Triagem concluída', actor: 'Enf. Carla Reis', at: stamp },
        { id: 'EV-2', journeyId: 'JN-2048', title: 'Exame agendado', actor: 'Secretariado', at: stamp }
      ]
    };
  }

  // Faz uma cópia do estado pra não mexer no objeto original
  function copy(value) { return JSON.parse(JSON.stringify(value)); }

  // Completa campos antigos e ajusta os nomes pro formato atual
  function normalizeState(source) {
    const state = copy(source);
    state.version = 2;
    state.journeys.forEach((journey) => {
      journey.stages.forEach((stage) => {
        stage.dependsOn = stagePrerequisiteIds(journey.stages, stage);
        if (stage.owner === 'Regulação') stage.owner = 'Secretariado';
        if (stage.title === 'Análise da regulação') {
          stage.title = 'Encaminhamento à oftalmologia';
          stage.summary = 'O secretariado confere o encaminhamento e informa o próximo agendamento.';
        }
        (stage.pending || []).forEach((pending) => {
          if (pending.owner === 'Regulação') pending.owner = 'Secretariado';
        });
      });
    });
    state.events.forEach((event) => { if (event.actor === 'Regulação') event.actor = 'Secretariado'; });
    return state;
  }

  // Registros antigos, sem a lista de dependências, seguem a ordem de cadastro.
  function stagePrerequisiteIds(stages, stage) {
    if (Array.isArray(stage.dependsOn)) return stage.dependsOn;
    const previous = stages[stages.indexOf(stage) - 1];
    return previous ? [previous.id] : [];
  }

  function blockingPendings(stage) {
    return (stage.pending || []).filter((item) => item.status === 'Aberta' && item.blocking !== false);
  }

  function stageBlockers(journey, stage) {
    const stages = new Map(journey.stages.map((item) => [item.id, item]));
    const visited = new Set();
    const next = [stage];
    const blockers = [];
    while (next.length) {
      const current = next.pop();
      if (!current || visited.has(current.id)) continue;
      visited.add(current.id);
      if (blockingPendings(current).length) blockers.push(current);
      for (const id of stagePrerequisiteIds(journey.stages, current)) next.push(stages.get(id));
    }
    return blockers;
  }

  function requiresStageClearance(stage, status) {
    return ['Em andamento', 'Concluído'].includes(status) || (status === 'Agendado' && stage.status !== status);
  }

  // Checa se a etapa já pode andar, de acordo com pré-requisitos e bloqueios
  function stageAvailability(journey, stage) {
    const missing = stagePrerequisiteIds(journey.stages, stage).filter((id) => journey.stages.find((item) => item.id === id)?.status !== 'Concluído');
    const blockingStageIds = stageBlockers(journey, stage).map((item) => item.id);
    const blocked = blockingStageIds.length > 0;
    const active = !['Planejada', 'Suspensa', 'Concluída'].includes(journey.situacao || journey.situation);
    return { available: active && stage.status !== 'Concluído' && !missing.length && !blocked, missing, blocked, blockingStageIds };
  }

  // Filtra e ordena as etapas que já estão liberadas na jornada
  function availableStages(journey) {
    return journey.stages.filter((stage) => stageAvailability(journey, stage).available)
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || journey.stages.indexOf(a) - journey.stages.indexOf(b));
  }

  // Confere se todos os pré-requisitos existem na mesma jornada e barra ciclos
  function validateDependencies(journey) {
    const visiting = new Set(), visited = new Set();
    function visit(stage) {
      if (visiting.has(stage.id)) throw new Error('As dependências não podem formar um ciclo.');
      if (visited.has(stage.id)) return;
      visiting.add(stage.id);
      for (const id of stagePrerequisiteIds(journey.stages, stage)) {
        const prerequisite = journey.stages.find((item) => item.id === id);
        if (!prerequisite || id === stage.id) throw new Error('Escolha outra etapa da mesma jornada como pré-requisito.');
        visit(prerequisite);
      }
      visiting.delete(stage.id); visited.add(stage.id);
    }
    journey.stages.forEach(visit);
  }

  function reachableStages(edges, from) {
    const reached = new Set();
    const next = [...edges.get(from)];
    while (next.length) {
      const id = next.pop();
      if (reached.has(id)) continue;
      reached.add(id);
      next.push(...edges.get(id));
    }
    return reached.size;
  }

  function journeyFlow(journey) {
    const stages = journey.stages;
    const linearFlow = () => stages.map((stage) => ({ type: 'stage', stage }));
    const order = new Map(stages.map((stage, index) => [stage.id, index]));
    if (order.size !== stages.length) return linearFlow();

    const prerequisites = new Map();
    const dependents = new Map(stages.map((stage) => [stage.id, []]));
    const remaining = new Map();
    stages.forEach((stage) => {
      const uniqueIds = [...new Set(stagePrerequisiteIds(stages, stage))];
      prerequisites.set(stage.id, uniqueIds);
      remaining.set(stage.id, uniqueIds.length);
    });

    for (const [id, required] of prerequisites) {
      for (const predecessor of required) {
        const following = dependents.get(predecessor);
        if (!following) return linearFlow();
        following.push(id);
      }
    }

    const layers = [];
    let visited = 0;
    let ready = stages.filter((stage) => remaining.get(stage.id) === 0);
    while (ready.length) {
      layers.push(ready);
      visited += ready.length;
      const next = [];
      for (const stage of ready) {
        for (const id of dependents.get(stage.id)) {
          const count = remaining.get(id) - 1;
          remaining.set(id, count);
          if (count === 0) next.push(stages[order.get(id)]);
        }
      }
      ready = next.sort((a, b) => order.get(a.id) - order.get(b.id));
    }
    if (visited !== stages.length) return linearFlow();

    const flow = [];
    let branches = [];
    function appendGroup() {
      if (!branches.length) return;
      const children = branches.flat();
      const childIds = new Set(children.map((stage) => stage.id));
      const edges = children.flatMap(({ id }) => prerequisites.get(id)
        .filter((from) => childIds.has(from))
        .map((from) => ({ from, to: id })));
      flow.push({ type: 'group', id: children[0].id, layers: branches, stages: children, edges });
      branches = [];
    }

    for (const layer of layers) {
      const [stage] = layer;
      // Só uma etapa ligada a todas as demais ordena a trilha inteira e separa grupos paralelos.
      const separatesGroups = layer.length === 1
        && reachableStages(prerequisites, stage.id) + reachableStages(dependents, stage.id) === stages.length - 1;
      if (separatesGroups) {
        appendGroup();
        flow.push({ type: 'stage', stage });
      } else {
        branches.push(layer);
      }
    }
    appendGroup();
    return flow;
  }

  function placeBranchLayer(nearest, laneCount) {
    let plans = [{ last: -1, lanes: [], bent: 0, distance: 0 }];
    const byFit = (a, b) => a.bent - b.bent || a.distance - b.distance;

    // Every lane is half a unit apart. Nodes on the same level keep at least one unit of space.
    for (const [index, target] of nearest.entries()) {
      const options = [];
      const limit = laneCount - nearest.length + index;
      for (let lane = index; lane <= limit; lane += 0.5) {
        const distance = Math.abs(target.lane - lane);
        let best;
        for (const previous of plans) {
          if (lane - previous.last < 1) continue;
          const option = {
            last: lane,
            lanes: [...previous.lanes, lane],
            bent: previous.bent + Number(target.straight && distance > 0),
            distance: previous.distance + distance ** 2
          };
          if (!best || byFit(option, best) < 0) best = option;
        }
        options.push(best);
      }
      plans = options;
    }
    return plans.sort(byFit)[0].lanes;
  }

  function journeyBranchLayout(group) {
    const { layers, edges } = group;
    const laneCount = Math.max(0, ...layers.map((layer) => layer.length));
    const incoming = new Map(group.stages.map((stage) => [stage.id, []]));
    const outgoing = new Map(group.stages.map((stage) => [stage.id, 0]));
    for (const { from, to } of edges) {
      incoming.get(to).push(from);
      outgoing.set(from, outgoing.get(from) + 1);
    }

    const positions = new Map();
    const nodes = layers.flatMap((layer, level) => {
      const nearest = layer.map((stage, index) => {
        const parents = incoming.get(stage.id);
        const centeredLane = layer.length === 1 ? (laneCount - 1) / 2 : index * (laneCount - 1) / (layer.length - 1);
        const lane = parents.length
          ? parents.reduce((sum, id) => sum + positions.get(id), 0) / parents.length
          : centeredLane;
        return { id: stage.id, lane, straight: parents.length === 1 && outgoing.get(parents[0]) === 1 };
      }).sort((a, b) => a.lane - b.lane);

      const lanes = placeBranchLayer(nearest, laneCount);
      nearest.forEach(({ id }, index) => positions.set(id, lanes[index]));
      return layer.map((stage) => ({ stage, level, lane: positions.get(stage.id) }));
    });
    return { nodes, edges, levelCount: layers.length, laneCount };
  }

  function orderedStages(journey) {
    return journeyFlow(journey).flatMap((node) => node.type === 'group' ? node.stages : [node.stage]);
  }

  function currentStage(journey, order) {
    const { stageId } = nextStep(journey);
    return order.find((stage) => stage.id === stageId && stage.status !== 'Concluído')
      || order.find((stage) => stage.status !== 'Concluído');
  }

  // Os chamadores usam esse índice para acessar o registro original.
  function currentIndex(journey) {
    return journey.stages.indexOf(currentStage(journey, orderedStages(journey)));
  }

  // Calcula posição atual, quantas etapas já foram concluídas e a porcentagem
  function progress(journey) {
    const total = journey.stages.length;
    const completed = journey.stages.filter((stage) => stage.status === 'Concluído').length;
    const order = orderedStages(journey);
    const current = order.indexOf(currentStage(journey, order));
    return { position: current === -1 ? total : current + 1, completed, total, percent: total ? Math.round(completed / total * 100) : 0 };
  }

  // Resume em que pé tá a jornada com base nas etapas
  function journeyStatus(journey) {
    if (journey.situacao === 'Planejada') return 'Planejada';
    if (journey.situation === 'Suspensa' || journey.situation === 'Concluída') return journey.situation;
    if (journey.stages.every((stage) => stage.status === 'Concluído')) return 'Aguardando conclusão';
    if (journey.situation === 'Em andamento') return 'Em andamento';
    return journey.stages.some((stage) => stage.status !== 'Aguardando') ? 'Em andamento' : 'Aguardando';
  }

  // Junta todas as pendências abertas com o id e título da etapa
  function openPendings(journey) {
    return journey.stages.flatMap((stage) => (stage.pending || [])
      .filter((pending) => pending.status === 'Aberta')
      .map((pending) => ({ ...pending, stageId: stage.id, stageTitle: stage.title })));
  }

  // Define qual ação ou aviso aparece como próximo passo da jornada
  function nextStep(journey) {
    const situation = journeyStatus(journey);
    if (situation === 'Suspensa') return { kind: 'paused', title: 'Jornada suspensa: aguarde a equipe de saúde.' };
    if (situation === 'Concluída') return { kind: 'complete', title: 'Jornada concluída' };
    const available = availableStages(journey);
    if (available.length) return { kind: 'stage', title: available[0].title, stageId: available[0].id };
    const pendings = openPendings(journey);
    const pending = pendings.find((item) => item.owner === 'Paciente') || pendings[0];
    if (pending) return { kind: 'pending', title: pending.action, owner: pending.owner, reason: pending.reason, stageId: pending.stageId };
    if (situation === 'Planejada') return { kind: 'planned', title: 'Aguardando início da jornada' };
    if (situation === 'Aguardando conclusão') return { kind: 'awaiting-completion', title: 'Aguardando conclusão pela equipe de saúde' };
    return { kind: 'waiting', title: 'Aguarde a conclusão dos pré-requisitos pela equipe.' };
  }

  return { localDate, seedState, normalizeState, stagePrerequisiteIds, orderedStages, blockingPendings, stageBlockers, requiresStageClearance, stageAvailability, availableStages, validateDependencies, journeyFlow, journeyBranchLayout, currentIndex, progress, journeyStatus, openPendings, nextStep };
});
