-- Schema do Estúdio Gecê (Cloudflare D1)
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'client', -- 'admin' | 'client'
  telefone      TEXT,
  ativo         INTEGER DEFAULT 1,              -- 0 = conta desativada (não loga)
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projetos (
  id         TEXT PRIMARY KEY,
  nome       TEXT NOT NULL,
  cliente    TEXT,
  client_id  TEXT REFERENCES users(id) ON DELETE SET NULL, -- conta de cliente vinculada
  tipologia  TEXT,
  status     TEXT,
  fase       TEXT,      -- etapa: estudo|anteprojeto|executivo|obra|entregue
  etapas_prazos TEXT,   -- JSON { etapaKey: 'YYYY-MM-DD' } com o prazo de cada etapa
  etapas_horas TEXT,    -- JSON { etapaKey: horasPrevistas } — orçamento de horas por etapa
  valor      REAL,
  prazo      TEXT,
  local      TEXT,
  notas      TEXT,
  quitado    INTEGER DEFAULT 0,   -- 1 = pagamento concluído (cliente vê selo "Quitado")
  visitas_total INTEGER,          -- pacote de visitas técnicas contratadas (NULL/0 = não tem)
  created_at INTEGER NOT NULL
);

-- Múltiplos clientes por projeto (fonte da verdade de "quem vê o projeto" no portal).
-- projetos.client_id continua sendo o cliente PRIMÁRIO/pagante (mantido = 1º vínculo aqui).
CREATE TABLE IF NOT EXISTS projeto_clientes (
  projeto_id    TEXT NOT NULL REFERENCES projetos(id) ON DELETE CASCADE,
  client_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ve_financeiro INTEGER NOT NULL DEFAULT 0,  -- 1 = vê parcelas/valores no portal (e recebe lembretes)
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (projeto_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_pc_client  ON projeto_clientes(client_id);
CREATE INDEX IF NOT EXISTS idx_pc_projeto ON projeto_clientes(projeto_id);

-- Visitas técnicas realizadas (para clientes sem acompanhamento de obra completo).
-- O total contratado fica em projetos.visitas_total; cada linha aqui é uma visita feita.
CREATE TABLE IF NOT EXISTS visitas (
  id         TEXT PRIMARY KEY,
  projeto_id TEXT REFERENCES projetos(id) ON DELETE CASCADE,
  data       TEXT,                -- YYYY-MM-DD
  nota       TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_visitas_proj ON visitas(projeto_id);

CREATE TABLE IF NOT EXISTS financeiro (
  id         TEXT PRIMARY KEY,
  descricao  TEXT NOT NULL,
  tipo       TEXT,      -- 'receita' | 'despesa'
  valor      REAL,
  vencimento TEXT,
  status     TEXT,      -- 'pendente' | 'pago'
  projeto_id TEXT REFERENCES projetos(id) ON DELETE SET NULL,
  caixa_id   TEXT,      -- conciliação: id da transação em caixa que quitou esta parcela
  created_at INTEGER NOT NULL
);

-- Caixa: fluxo de caixa realizado. Importado automaticamente do Banco Inter (API extrato)
-- e também aceita lançamentos manuais. Dedup pelo id da transação do banco (idTransacao).
CREATE TABLE IF NOT EXISTS caixa (
  id         TEXT PRIMARY KEY,   -- idTransacao do Inter, ou uuid p/ lançamento manual
  data       TEXT,               -- data da transação (YYYY-MM-DD)
  tipo       TEXT,               -- 'entrada' | 'saida'
  valor      REAL,               -- sempre positivo
  descricao  TEXT,
  categoria  TEXT,               -- livre (ex.: tipo da transação: PIX, TED, BOLETO…)
  fonte      TEXT NOT NULL DEFAULT 'inter',  -- 'inter' (banco) | 'manual'
  projeto_id TEXT REFERENCES projetos(id) ON DELETE SET NULL,
  raw        TEXT,               -- JSON bruto da transação do banco (auditoria)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_caixa_data ON caixa(data);

CREATE TABLE IF NOT EXISTS eventos (
  id         TEXT PRIMARY KEY,
  titulo     TEXT NOT NULL,
  data       TEXT,
  hora       TEXT,      -- hora de início (HH:MM)
  hora_fim   TEXT,      -- hora de término (HH:MM)
  tipo       TEXT,
  projeto_id TEXT REFERENCES projetos(id) ON DELETE SET NULL,
  notas      TEXT,
  meet       TEXT,      -- link do Google Meet (gerado via Calendar API)
  gcal_id    TEXT,      -- id do evento no Google Calendar
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id         TEXT PRIMARY KEY,
  nome       TEXT NOT NULL,
  contato    TEXT,      -- legado (campo único antigo); novos usam telefone/email/instagram
  telefone   TEXT,
  email      TEXT,
  instagram  TEXT,
  origem     TEXT,
  interesse  TEXT,
  status     TEXT,      -- 'novo' | 'negociacao' | 'ganho' | 'perdido'
  valor      REAL,
  notas      TEXT,
  convertido INTEGER DEFAULT 0,   -- 1 = já virou conta de cliente
  projeto_id TEXT,                -- projeto (proposta) ligado a este lead; NULL = ainda sem projeto
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS arquivos (
  id          TEXT PRIMARY KEY,
  projeto_id  TEXT REFERENCES projetos(id) ON DELETE CASCADE,
  nome        TEXT NOT NULL,
  url         TEXT NOT NULL,       -- link do arquivo (ex.: Google Drive)
  visto_em    INTEGER,             -- último acesso do cliente (epoch ms); NULL = nunca aberto
  visto_count INTEGER DEFAULT 0,   -- quantas vezes o cliente abriu
  created_at  INTEGER NOT NULL
);

-- Marketing: planejador de conteúdo (posts) e campanhas
CREATE TABLE IF NOT EXISTS posts (
  id         TEXT PRIMARY KEY,
  data       TEXT, canal TEXT, formato TEXT, titulo TEXT NOT NULL, legenda TEXT,
  status     TEXT,      -- ideia|producao|agendado|publicado
  alcance    INTEGER, curtidas INTEGER, notas TEXT,
  ordem      REAL NOT NULL DEFAULT 0,  -- ordenação manual no Quadro (menor = mais acima)
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS campanhas (
  id           TEXT PRIMARY KEY,
  nome         TEXT NOT NULL, canal TEXT, objetivo TEXT, inicio TEXT, fim TEXT,
  investimento REAL, leads INTEGER, alcance INTEGER,
  status       TEXT,    -- planejada|ativa|concluida
  notas        TEXT,
  created_at   INTEGER NOT NULL
);

-- Metas do estúdio (bloco no topo do dashboard, com barra de progresso)
CREATE TABLE IF NOT EXISTS metas (
  id         TEXT PRIMARY KEY,
  titulo     TEXT NOT NULL,
  unidade    TEXT,      -- 'valor' (R$) | 'numero' | 'percent'
  alvo       REAL,
  atual      REAL,
  prazo      TEXT,
  notas      TEXT,
  created_at INTEGER NOT NULL
);

-- Lembretes rápidos do dashboard (com notas; concluídos limpam a cada semana)
CREATE TABLE IF NOT EXISTS lembretes (
  id         TEXT PRIMARY KEY,
  texto      TEXT NOT NULL,
  notas      TEXT,
  feito      INTEGER DEFAULT 0,
  feito_at   INTEGER,           -- timestamp de quando foi concluído
  projeto_id TEXT,              -- pendência vinculada a um projeto; NULL = lembrete solto
  created_at INTEGER NOT NULL
);

-- Apontamentos de tempo por projeto (cronômetro tipo ClickUp).
-- Registro rodando = fim IS NULL. duracao em segundos (definida ao pausar ou manualmente).
CREATE TABLE IF NOT EXISTS apontamentos (
  id         TEXT PRIMARY KEY,
  projeto_id TEXT NOT NULL,
  etapa      TEXT,              -- chave da fase (levantamento, estudo, …); NULL = "Geral"
  inicio     INTEGER,           -- epoch ms do início (cronômetro) ou do dia (manual)
  fim        INTEGER,           -- epoch ms do fim; NULL = sessão aberta (rodando ou pausada)
  duracao    INTEGER,           -- segundos trabalhados (definido ao encerrar ou manualmente)
  nota       TEXT,
  acumulado  INTEGER NOT NULL DEFAULT 0,  -- segundos já contados em trechos anteriores da sessão aberta
  pausado    INTEGER NOT NULL DEFAULT 0,  -- 1 = relógio congelado (sessão aberta, mas parada)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_apont_proj ON apontamentos(projeto_id);

-- Instagram: snapshots diários das métricas (para gráficos de evolução).
-- O token fica em config (chave 'ig_token'); a conta em 'ig_account'.
CREATE TABLE IF NOT EXISTS ig_snapshots (
  data                 TEXT PRIMARY KEY,   -- YYYY-MM-DD
  seguidores           INTEGER,
  alcance              INTEGER,
  visualizacoes_perfil INTEGER,
  contas_engajadas     INTEGER,
  created_at           INTEGER
);

-- Configurações do estúdio (ex.: chave 'precificacao' = JSON do modelo de preços)
CREATE TABLE IF NOT EXISTS config (
  chave      TEXT PRIMARY KEY,
  valor      TEXT,
  updated_at INTEGER
);

-- Rate limiting (janela fixa por chave "acao:ip"). Limpo pelo cron diário.
CREATE TABLE IF NOT EXISTS rate_limits (
  chave    TEXT PRIMARY KEY,
  contador INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- Pedidos de "esqueci a senha" (clientes). Guarda só o SHA-256 do token; vale 1h, uso único.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

CREATE INDEX IF NOT EXISTS idx_arquivos_projeto ON arquivos(projeto_id);
CREATE INDEX IF NOT EXISTS idx_projetos_client ON projetos(client_id);
CREATE INDEX IF NOT EXISTS idx_financeiro_projeto ON financeiro(projeto_id);
CREATE INDEX IF NOT EXISTS idx_eventos_projeto ON eventos(projeto_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
