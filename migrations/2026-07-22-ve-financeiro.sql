-- Visibilidade de valores configurável por cliente vinculado.
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-07-22-ve-financeiro.sql
--
-- ve_financeiro = 1  -> esta conta vê o financeiro do projeto (parcelas/valores) no portal
--                       e entra nos lembretes de parcela.
-- ve_financeiro = 0  -> vê projeto/etapas/arquivos, mas NÃO vê valores (ex.: construtora/engenheiro).

ALTER TABLE projeto_clientes ADD COLUMN ve_financeiro INTEGER NOT NULL DEFAULT 0;

-- Mantém o comportamento atual: o cliente primário (projetos.client_id) passa a ver os valores.
UPDATE projeto_clientes SET ve_financeiro = 1
  WHERE client_id = (SELECT p.client_id FROM projetos p WHERE p.id = projeto_clientes.projeto_id);
