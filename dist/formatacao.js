// Helpers pra escapar texto e formatar datas antes de jogar na tela
'use strict';

// Escapa caracteres especiais pra não virar HTML na página
function escaparHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

// Lê a data local sem risco do fuso mudar o dia
function lerDataLocal(value) {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
}

// Data por extenso no padrão BR
function dataPorExtenso(value) {
  const date = lerDataLocal(value);
  return date ? new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(date) : 'Ainda não definida';
}

// Versão curta da data pros cards e etapas
function dataResumida(value) {
  // Um instante precisa ser convertido ao fuso do paciente; datas de agenda já são locais.
  const date = value?.includes('T') ? new Date(value) : lerDataLocal(value);
  return date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(date) : 'Sem data';
}

// Formata dia e hora pros eventos e avisos
function dataDoEvento(value) {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}
