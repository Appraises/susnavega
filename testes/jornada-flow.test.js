'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { journeyFlow, journeyBranchLayout, progress, currentIndex, stageAvailability, nextStep } = require('../dist/model.js');

const stage = (id, dependsOn) => ({ id, dependsOn });

function shape(stages) {
  return journeyFlow({ stages }).map((node) => node.type === 'stage'
    ? node.stage.id
    : node.layers.map((layer) => layer.map((item) => item.id)));
}

test('ordena uma sequência pelos pré-requisitos e preserva a sequência dos registros antigos', () => {
  assert.deepEqual(shape([stage('fim', ['meio']), stage('início', []), stage('meio', ['início'])]),
    ['início', 'meio', 'fim']);
  assert.deepEqual(shape([stage('início'), stage('meio'), stage('fim')]), ['início', 'meio', 'fim']);
});

test('agrupa ramificações de comprimentos diferentes entre duas etapas comuns', () => {
  const firstBranch = stage('exame B', ['triagem']);
  const secondBranch = stage('exame A', ['triagem', 'triagem']);
  const followup = stage('laudo A', ['exame A']);
  const stages = [stage('consulta', ['laudo A', 'exame B']), followup, firstBranch, secondBranch, stage('triagem', [])];

  assert.deepEqual(shape(stages), ['triagem', [['exame B', 'exame A'], ['laudo A']], 'consulta']);
  const [, group] = journeyFlow({ stages });
  assert.deepEqual(group.stages, [firstBranch, secondBranch, followup]);
  assert.equal(group.id, 'exame B');
});

test('mantém trilhas independentes no mesmo grupo enquanto não há uma etapa comum', () => {
  const stages = [stage('raiz A', []), stage('fim A', ['raiz A']), stage('raiz B', [])];
  assert.deepEqual(shape(stages), [[['raiz A', 'raiz B'], ['fim A']]]);
});

test('separa grupos sucessivos quando as duas etapas paralelas passam por uma etapa comum', () => {
  const stages = [
    stage('exame A', []), stage('exame B', []), stage('retorno', ['exame A', 'exame B']),
    stage('orientação A', ['retorno']), stage('orientação B', ['retorno'])
  ];
  assert.deepEqual(shape(stages), [[['exame A', 'exame B']], 'retorno', [['orientação A', 'orientação B']]]);
});

test('preserva a exibição quando os registros contêm ciclos ou referências inválidas', () => {
  assert.deepEqual(shape([stage('A', ['B']), stage('B', ['A']), stage('C', [])]), ['A', 'B', 'C']);
  assert.deepEqual(shape([stage('A', ['inexistente']), stage('B', [])]), ['A', 'B']);
  assert.deepEqual(shape([]), []);
});

test('o progresso acompanha a ordem do grafo e o índice localiza o registro original', () => {
  const journey = { stages: [
    { ...stage('retorno', ['exame']), status: 'Aguardando' },
    { ...stage('exame', ['triagem']), status: 'Em andamento' },
    { ...stage('triagem', []), status: 'Concluído' }
  ] };
  assert.equal(journey.stages[currentIndex(journey)].id, 'exame');
  assert.equal(progress(journey).position, 2);
  journey.stages[1].status = 'Concluído';
  assert.equal(currentIndex(journey), 0);
  assert.equal(progress(journey).position, 3);
});

test('pendência antiga bloqueia seus descendentes e preserva uma raiz paralela explícita', () => {
  const journey = { stages: [
    { id: 'a', status: 'Concluído', pending: [{ status: 'Aberta', blocking: true }] },
    { id: 'b', status: 'Concluído' },
    { id: 'c', status: 'Aguardando' },
    { id: 'd', status: 'Aguardando', dependsOn: [] }
  ] };
  assert.deepEqual(stageAvailability(journey, journey.stages[2]).blockingStageIds, ['a']);
  assert.equal(nextStep(journey).stageId, 'd');
});

function branchLayout(stages) {
  const group = journeyFlow({ stages }).find((node) => node.type === 'group');
  return journeyBranchLayout(group);
}

test('mantém a continuação no mesmo trilho e mostra apenas conexões do grupo', () => {
  const layout = branchLayout([
    stage('triagem', []), stage('exame A', ['triagem']), stage('exame B', ['triagem']),
    stage('laudo A', ['exame A']), stage('laudo B', ['exame B']), stage('retorno', ['laudo A', 'laudo B'])
  ]);
  assert.deepEqual(layout.nodes.map(({ stage: item, level, lane }) => [item.id, level, lane]),
    [['exame A', 0, 0], ['exame B', 0, 1], ['laudo A', 1, 0], ['laudo B', 1, 1]]);
  assert.deepEqual(layout.edges, [{ from: 'exame A', to: 'laudo A' }, { from: 'exame B', to: 'laudo B' }]);
  assert.equal(layout.levelCount, 2);
  assert.equal(layout.laneCount, 2);
});

test('separa a bifurcação, aproxima a junção das etapas anteriores e mantém as conexões longas', () => {
  const layout = branchLayout([
    stage('encaminhamento', []), stage('independente', []),
    stage('exame A', ['encaminhamento']), stage('exame B', ['encaminhamento']),
    stage('avaliação', ['encaminhamento', 'exame A', 'exame B'])
  ]);
  assert.deepEqual(layout.nodes.map(({ stage: item, level, lane }) => [item.id, level, lane]),
    [['encaminhamento', 0, 0], ['independente', 0, 1], ['exame A', 1, 0], ['exame B', 1, 1], ['avaliação', 2, 0.5]]);
  assert.deepEqual(layout.edges, [
    { from: 'encaminhamento', to: 'exame A' }, { from: 'encaminhamento', to: 'exame B' },
    { from: 'encaminhamento', to: 'avaliação' }, { from: 'exame A', to: 'avaliação' },
    { from: 'exame B', to: 'avaliação' }
  ]);
});

test('evita cruzar duas continuações mesmo quando a ordem de cadastro é invertida', () => {
  const layout = branchLayout([stage('A', []), stage('B', []), stage('laudo B', ['B']), stage('laudo A', ['A'])]);
  assert.deepEqual(layout.nodes.map(({ stage: item, lane }) => [item.id, lane]),
    [['A', 0], ['B', 1], ['laudo B', 1], ['laudo A', 0]]);
});
