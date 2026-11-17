-- Conciliação: vincula uma parcela (financeiro) à transação bancária (caixa) que a pagou.
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-07-27-conciliacao.sql

ALTER TABLE financeiro ADD COLUMN caixa_id TEXT;  -- id da transação em caixa que quitou esta parcela
