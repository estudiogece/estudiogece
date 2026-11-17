-- Ordem manual dos cartões de conteúdo (arrastar para reordenar no Quadro).
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-07-24-posts-ordem.sql
--
-- ordem = chave de ordenação dentro de cada coluna do Quadro (menor = mais acima).
-- É REAL para permitir inserir entre dois cartões pelo ponto médio, sem re-sequenciar
-- todos os registros a cada arraste. Semeia com created_at para manter distinto e
-- cronológico nos cartões que já existem.

ALTER TABLE posts ADD COLUMN ordem REAL NOT NULL DEFAULT 0;
UPDATE posts SET ordem = created_at;
