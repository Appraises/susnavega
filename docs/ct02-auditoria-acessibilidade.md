# CT02 — acessibilidade no FLUXSUS

**Data da verificação:** 04/12/2026
**Requisito relacionado:** RNF006
**Resultado:** parcial; ainda falta a conferência com leitor de tela real.

## O que foi verificado

- Acesso, início, jornada, detalhe de etapa, notificações, busca e histórico profissional, modal de atualização, Secretariado e Gestão.
- Navegação simulada por teclado no navegador: `Tab`, `Shift+Tab`, `Enter`, `Espaço` e `Esc`. Foram conferidos o foco inicial, abertura de telas e detalhes, retorno do foco ao fechar notificações e modal, e circulação do foco dentro do modal.
- Contraste e regras selecionadas de acessibilidade com axe-core, nas telas em 360×640 e 1440×900. Depois dos ajustes, a varredura terminou sem violações nos dez estados verificados.
- Rótulos e estrutura de controles, diálogo, navegação principal e lista de notificações.

## Ajustes feitos

- Escurecemos textos auxiliares, estados e elementos teal que não alcançavam contraste suficiente.
- Demos à tela de acesso uma região principal identificável para tecnologias assistivas.
- Corrigimos a estrutura acessível da lista de notificações vazia.
- Mantivemos o indicador visível de foco do teclado.

## O que continua pendente

A saída falada ainda não foi conferida com NVDA, Narrador ou outro leitor de tela. A interação de teclado foi exercitada por eventos de teclado no navegador; uma passada final com teclado físico também é recomendada. Esta verificação é exploratória e não comprova conformidade total com WCAG 2.2 AA. Por isso, CT02/RNF006 não deve ser marcado como totalmente atendido até a conferência com leitor de tela e a revisão manual final.

## Roteiro para fechar CT02 com leitor de tela

Use o NVDA (gratuito) ou o Narrador do Windows (Ctrl + Win + Enter), com o Chrome ou o Edge, na versão com este pacote aplicado. Leva cerca de 15 minutos. Em cada passo, registre o que foi falado e se ficou de acordo (S/N).

| # | Tela | Ação | Esperado |
|---|------|------|----------|
| 1 | Acesso | Tab até a seleção de conta e o botão Entrar | Campos e botão anunciados com nome e função |
| 2 | Acesso | Enviar com credencial inválida | Mensagem de erro anunciada sem precisar mover o foco |
| 3 | Paciente | Navegar por títulos (tecla H no NVDA) | Títulos da jornada e das seções em ordem lógica |
| 4 | Paciente | Abrir uma etapa com Enter | Etapa, situação e próximo passo anunciados |
| 5 | Paciente | Abrir o painel de avisos | Quantidade de avisos não lidos e o conteúdo de cada aviso anunciados |
| 6 | Paciente | Fechar o painel com Esc | Foco volta ao botão de avisos, e ele é anunciado |
| 7 | Profissional | Abrir "Atualizar etapa" | Título do diálogo anunciado e foco dentro do modal |
| 8 | Profissional | Tab por todos os campos do modal | Todos os campos com rótulo; obrigatoriedade anunciada |
| 9 | Profissional | Alterar a situação da jornada | Regra e obrigatoriedade do motivo anunciadas |
| 10 | Secretariado | Lista de encaminhamentos | Data da solicitação, data prevista e situação lidas com rótulo |

Se os dez passos ficarem de acordo, registre no P4: CT02/RNF006 atendido, com o leitor usado, o navegador, a data e quem fez o teste. Se algum falhar, anote o passo e o que foi falado.
