-- Múltiplos clientes por projeto (compartilhar com 2 clientes, ou com construtora/engenheiro).
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-07-22-multi-cliente.sql
--
-- Modelo: tabela de junção projeto_clientes é a fonte da verdade de "quem vê o projeto".
-- A coluna projetos.client_id continua existindo e é mantida em sincronia com o
-- PRIMEIRO cliente vinculado (cliente pagante) — usada em lembretes de parcela.

CREATE TABLE IF NOT EXISTS projeto_clientes (
  projeto_id TEXT NOT NULL REFERENCES projetos(id) ON DELETE CASCADE,
  client_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (projeto_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_pc_client  ON projeto_clientes(client_id);
CREATE INDEX IF NOT EXISTS idx_pc_projeto ON projeto_clientes(projeto_id);

-- Migra os vínculos existentes (1 cliente por projeto) para a tabela de junção.
INSERT OR IGNORE INTO projeto_clientes (projeto_id, client_id, created_at)
  SELECT id, client_id, created_at FROM projetos WHERE client_id IS NOT NULL;
