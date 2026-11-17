-- Horas previstas por etapa + lembretes vinculados a projeto.
-- Aplicar ANTES de publicar o worker (ele passa a ler estas colunas):
--   npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-11-16-horas-etapa-pendencias.sql
--
-- projetos.etapas_horas : JSON { etapaKey: horasPrevistas } — orçamento de horas de cada etapa,
--                         comparado com o tempo do cronômetro (apontamentos) na aba Projetos e no relatório.
-- lembretes.projeto_id  : quando preenchido, o lembrete é uma pendência daquele projeto.

ALTER TABLE projetos  ADD COLUMN etapas_horas TEXT;
ALTER TABLE lembretes ADD COLUMN projeto_id TEXT;
