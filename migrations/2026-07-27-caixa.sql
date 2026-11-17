-- Caixa: fluxo de caixa realizado (extrato do Banco Inter + lançamentos manuais).
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-07-27-caixa.sql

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
