-- Pacientes cadastrados e os dados JSON que a tela consulta
CREATE TABLE IF NOT EXISTS pacientes (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, cns TEXT NOT NULL UNIQUE, dados JSONB NOT NULL
);
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS cpf TEXT CHECK (cpf ~ '^[0-9]{11}$');
CREATE UNIQUE INDEX IF NOT EXISTS pacientes_cpf ON pacientes(cpf) WHERE cpf IS NOT NULL;

-- Contas de login com perfil e vínculo ao paciente quando for o caso
CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, nome TEXT NOT NULL,
  perfil TEXT NOT NULL CHECK(perfil IN ('paciente','profissional','secretariado','gestor')),
  paciente_id TEXT REFERENCES pacientes(id), sal TEXT NOT NULL, senha_hash TEXT NOT NULL
);

-- Hashes dos tokens ativos e data de expiração de cada sessão
CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY, usuario_id TEXT NOT NULL REFERENCES usuarios(id), expira_em BIGINT NOT NULL
);

-- Catálogo de locais vinculados às jornadas e às etapas
CREATE TABLE IF NOT EXISTS locais (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, link TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS locais_nome ON locais (lower(nome));

-- Jornadas, situação atual e versão pra barrar edição simultânea (409)
CREATE TABLE IF NOT EXISTS jornadas (
  id TEXT PRIMARY KEY, paciente_id TEXT NOT NULL REFERENCES pacientes(id), titulo TEXT NOT NULL,
  tipo TEXT NOT NULL, unidade TEXT NOT NULL, inicio TEXT NOT NULL, objetivo TEXT NOT NULL DEFAULT '',
  situacao TEXT NOT NULL CHECK(situacao IN ('Planejada','Ativa','Suspensa','Concluída')),
  versao INTEGER NOT NULL DEFAULT 1, atualizada_em TEXT NOT NULL
);
ALTER TABLE jornadas ADD COLUMN IF NOT EXISTS local_id TEXT REFERENCES locais(id);
CREATE INDEX IF NOT EXISTS jornadas_paciente ON jornadas(paciente_id);

-- Etapas de cada jornada e a ordem delas
CREATE TABLE IF NOT EXISTS etapas (
  id TEXT PRIMARY KEY, jornada_id TEXT NOT NULL REFERENCES jornadas(id), ordem INTEGER NOT NULL,
  dados JSONB NOT NULL, UNIQUE(id, jornada_id)
);
ALTER TABLE etapas ADD COLUMN IF NOT EXISTS local_id TEXT REFERENCES locais(id);

-- Protocolos de encaminhamento interno gerenciados pelo Secretariado
CREATE TABLE IF NOT EXISTS encaminhamentos (
  id TEXT PRIMARY KEY,
  jornada_id TEXT NOT NULL,
  etapa_id TEXT NOT NULL,
  destino TEXT NOT NULL,
  data TEXT NOT NULL,
  data_solicitacao TEXT DEFAULT TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'),
  situacao TEXT NOT NULL CHECK(situacao IN ('Solicitado','Aguardando agendamento','Agendado','Realizado','Devolvido')),
  motivo TEXT NOT NULL DEFAULT '',
  criado_por_id TEXT NOT NULL REFERENCES usuarios(id),
  atualizado_por_id TEXT NOT NULL REFERENCES usuarios(id),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  versao INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY(etapa_id, jornada_id) REFERENCES etapas(id, jornada_id)
);
-- Garante a coluna data_solicitacao e preenche registros antigos caso o banco já existisse
ALTER TABLE encaminhamentos ADD COLUMN IF NOT EXISTS data_solicitacao TEXT;
ALTER TABLE encaminhamentos ALTER COLUMN data_solicitacao SET DEFAULT TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD');
UPDATE encaminhamentos SET data_solicitacao = TO_CHAR(criado_em::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') WHERE data_solicitacao IS NULL;
CREATE INDEX IF NOT EXISTS encaminhamentos_jornada ON encaminhamentos(jornada_id, atualizado_em DESC);

-- Log de auditoria dos eventos importantes da jornada
CREATE TABLE IF NOT EXISTS historico (
  id TEXT PRIMARY KEY, jornada_id TEXT REFERENCES jornadas(id), dados JSONB NOT NULL
);

-- Avisos individuais por usuário com marcação de leitura e trava contra duplicata
CREATE TABLE IF NOT EXISTS notificacoes (
  id TEXT PRIMARY KEY, usuario_id TEXT NOT NULL REFERENCES usuarios(id),
  evento_id TEXT NOT NULL REFERENCES historico(id), dados JSONB NOT NULL,
  lida_em TEXT, UNIQUE(usuario_id, evento_id)
);

-- Resultados FHIR sintéticos importados na demo
CREATE TABLE IF NOT EXISTS resultados (
  id TEXT PRIMARY KEY, paciente_id TEXT NOT NULL REFERENCES pacientes(id), dados JSONB NOT NULL
);

-- Vínculos de reúso de resultado confirmados pelo profissional numa etapa
CREATE TABLE IF NOT EXISTS reusos (
  etapa_id TEXT NOT NULL REFERENCES etapas(id), resultado_id TEXT NOT NULL REFERENCES resultados(id),
  dados JSONB NOT NULL, PRIMARY KEY(etapa_id, resultado_id)
);
