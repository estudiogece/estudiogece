-- Liga lead <-> projeto (proposta).
-- Aplicar ANTES de publicar o worker:
--   npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-11-16-lead-projeto.sql
ALTER TABLE leads ADD COLUMN projeto_id TEXT;

-- Vínculo que já existia "de cabeça": a lead Talita Câmara e a proposta APARTAMENTO TC.
UPDATE leads
   SET projeto_id = (SELECT id FROM projetos WHERE nome = 'APARTAMENTO TC' AND status = 'proposta' LIMIT 1)
 WHERE nome LIKE 'Talita Câmara%' AND projeto_id IS NULL;
