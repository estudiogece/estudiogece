-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-11-16-esqueci-senha.sql
-- Pedidos de "esqueci a senha" (clientes). Guarda só o SHA-256 do token; vale 1h, uso único.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
