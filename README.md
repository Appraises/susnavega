# FLUXSUS — Produto P4 (v1.1.0)

O fluxo principal demonstra uma jornada compartilhada entre profissional e paciente. O profissional localiza o paciente, cria uma jornada, atualiza etapas e registra ou resolve uma pendência. O paciente consulta os mesmos dados em outra sessão. O PostgreSQL guarda as alterações e o histórico com autoria e horário.

O servidor usa Node.js, Express e PostgreSQL. A interface em HTML, CSS e JavaScript é atendida pelo mesmo servidor. Os campos em inglês das respostas foram mantidos para aproveitar a interface existente; as funções novas do servidor usam nomes em português.

## O que está incluído

- Login, restauração de sessão e saída, com cookie HttpOnly e senha de demonstração armazenada com sal e hash.
- Busca de pacientes por nome, CNS sintético ou identificador.
- Criação de jornada Planejada com uma a seis etapas, apresentadas em sequência no formulário.
- Atualização de estado, data, responsável e observação da etapa.
- Pendência com motivo, ação, responsável, prazo opcional, bloqueio e resolução.
- Tela do Secretariado para registrar e atualizar encaminhamentos, com devolução justificada e reenvio.
- O mesmo encaminhamento aparece na jornada do paciente e na consulta do profissional, com destino, situação, motivo, responsável pela pendência, próxima ação, autoria e horário.
- Consulta da jornada pelo paciente, progresso por etapas concluídas e próximo passo.
- Suspensão, conclusão e reabertura pelo profissional, preservando etapas e exigindo justificativa.
- Histórico gravado na mesma transação das alterações e proteção contra edição de versão desatualizada (HTTP 409).

O P4 inclui busca paginada, atualização da jornada sob demanda, etapas com pré-requisitos configuráveis, avisos por destinatário, importação e reúso de resultados sintéticos e painel de Gestão. A versão publicada roda em https://fluxsus-production.up.railway.app, atualizada a cada merge na `main`. As capturas da versão final estão em `prints/` (índice em `prints/README.md`).

## Preparar e executar no Windows

Pré-requisitos: Node.js >= 24.15.0 e < 25, npm e PostgreSQL 18. Use apenas dados sintéticos. Os comandos devem ser executados na raiz desta pasta.

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
powershell -NoProfile -File scripts/iniciar-postgres.ps1
npm start
```

Não sobrescreva um `.env` já configurado. Se o PostgreSQL estiver em outro diretório:

```powershell
powershell -NoProfile -File scripts/iniciar-postgres.ps1 -PastaPostgres "C:\caminho\postgresql\bin"
```

O script usa uma instância própria na porta **55433**, com os bancos `fluxsus_p3` e `fluxsus_p3_test`. Ele não troca a configuração da versão completa, que usa outra porta. O servidor abre em **http://127.0.0.1:4175/**. O endereço e a porta vêm do `.env`; a carga sintética ocorre no primeiro início e não apaga uma base já preenchida.

A sessão usa o cookie `fluxsus_p3_sessao`, separado do cookie da versão completa. Assim, abrir as duas versões no mesmo navegador não substitui a sessão de uma pela da outra.

Como alternativa ao PostgreSQL nativo, com Docker disponível:

```powershell
docker compose up -d --wait banco
docker compose exec banco createdb -U fluxsus fluxsus_p3_test
```

Execute `createdb` somente se o banco de teste ainda não existir. Escolha a instância nativa ou o Compose: ambos usam a mesma porta. O Compose prepara o banco; a API continua sendo executada com `npm start`.

Contas sintéticas (senha `123456`):

| Perfil | Usuário |
| --- | --- |
| Paciente | paciente@fluxsus.demo |
| Profissional | profissional@fluxsus.demo |
| Secretariado | secretariado@fluxsus.demo |
| Gestão | gestor@fluxsus.demo |
| Outro paciente, sem jornada inicial | pedro@fluxsus.demo |

Para publicar no Render ou no Railway, consulte [docs/hospedagem.md](docs/hospedagem.md).

O Secretariado acessa somente as operações administrativas de encaminhamento. Ele não pode consultar os dados clínicos da jornada pela rota geral. A interface desta entrega liga o encaminhamento à jornada exibida ao paciente e ao profissional. O Gestor consulta apenas indicadores agregados.

Rotas do Secretariado: `GET /api/encaminhamentos/opcoes` lista paciente, jornada e etapas disponíveis sem dados clínicos; `GET /api/encaminhamentos` lista os registros administrativos; `POST /api/encaminhamentos` registra uma solicitação; e `PUT /api/encaminhamentos/:id` atualiza a situação, devolve com motivo obrigatório ou reenvia. As alterações usam a versão da jornada e entram no histórico com autoria e horário.

## Testar e empacotar

Com o PostgreSQL preparado:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://fluxsus:fluxsus_demo@127.0.0.1:55433/fluxsus_p3_test'
npm run verificar
npm run lint
npm test
npm run build
```

Os testes abrem a API em uma porta temporária e criam um schema aleatório dentro de um banco com nome terminado em `_test`. No final removem apenas o schema criado pela execução. Nunca configure o banco da demonstração como banco de teste.

O build cria `pacote/`, com os arquivos necessários à execução. Para usar esse artefato: configurar o banco e o `.env`, instalar com `npm ci --omit=dev` e executar `npm start`. Os testes e a configuração do CI pertencem ao projeto-fonte, não ao pacote de execução.

O workflow verifica instalação, sintaxe, lint, testes e build em `main`, `feature/**`, `fix/**`, `chore/**`, `test/**` e `docs/**`, além de PRs para `main`. Uma execução local não comprova uma execução no GitHub. Bloquear merge após falha também exige configurar a proteção da branch no repositório.

## Roteiro curto da demonstração

1. Entrar como profissional e buscar Maria pelo nome ou CNS.
2. Criar uma jornada com duas etapas, abrir seu gerenciamento e iniciar a primeira.
3. Registrar nela uma pendência: motivo, ação, responsável e bloqueio.
4. Em outro navegador ou janela anônima, entrar como paciente e abrir a jornada criada. Conferir os dados, o progresso e a pendência.
5. Pelo profissional, resolver a pendência e concluir a etapa. Recarregar a consulta do paciente e conferir o próximo passo.
6. Reiniciar a API, mantendo o banco, e consultar a jornada novamente. A sessão e os dados continuam disponíveis dentro do prazo de validade.
7. Entrar como Secretariado, registrar um encaminhamento e devolvê-lo com motivo. Conferir o mesmo protocolo na jornada do profissional e do paciente, incluindo responsável e próxima ação.
8. Reenviar o encaminhamento e conferir que a pendência ligada a ele foi resolvida nos dois perfis.

9. Criar o cenário paralelo e conferir que um exame bloqueado não impede a etapa independente.
10. Na conta profissional, importar um resultado sintético e confirmar a associação a uma etapa. Conferir os dados de origem e o histórico.
11. Abrir um aviso como paciente e verificar o destino e a marcação de leitura. Na conta da Gestão, consultar as contagens agregadas.

O roteiro detalhado de encaminhamentos, com os pontos a conferir e as capturas do P3, está em `docs/cenarios-encaminhamentos.md`.

## Estrutura

- `servidor/`: inicialização, sessões, validações, consultas, jornadas e PostgreSQL.
- `dist/`: interface, cliente HTTP, apresentação e cálculos do próximo passo.
- `testes/`: testes de API com PostgreSQL real.
- `scripts/`: PostgreSQL local, verificação de sintaxe e empacotamento.
- `.github/workflows/`: CI do incremento.
- `docs/escopo.md`: perfis, funcionalidades e limites do escopo.
- `docs/hospedagem.md`: publicação no Render e no Railway.
- `docs/ct02-auditoria-acessibilidade.md`: verificação de acessibilidade do CT02.
- `prints/`: capturas da versão final e registros históricos.

## Limites desta versão

O adaptador recebe um recorte sintético de Bundle FHIR com um `Patient` e uma `Observation`. A associação à etapa exige confirmação do profissional. Os avisos são consultados dentro do aplicativo.

Os dados são acadêmicos e sintéticos, sem conexão com hospitais. O desempenho foi medido apenas em ensaio local de API (`npm run desempenho`). A acessibilidade foi verificada com teclado e axe-core, mas falta a passada com leitor de tela real (CT02), e não houve avaliação com participantes. Não foram comprovados benefícios clínicos. Não há Gov.br/OIDC, cancelamento de jornada nem migrações versionadas. A hospedagem pública no Railway é uma demonstração acadêmica com dados sintéticos.
