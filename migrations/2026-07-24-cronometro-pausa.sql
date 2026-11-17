-- Pausar/retomar o cronômetro sem perder o tempo já contado.
-- Aplicar: npx wrangler d1 execute estudiogece-db --remote --file=migrations/2026-07-24-cronometro-pausa.sql
--
-- Modelo antigo: "Pausar" encerrava o apontamento (definia fim/duracao) e o próximo
-- "Iniciar" criava um novo registro do zero — o relógio visível reiniciava.
--
-- Modelo novo: uma sessão aberta (fim IS NULL) pode estar RODANDO ou PAUSADA.
--   acumulado = segundos já contados em trechos anteriores desta mesma sessão.
--   pausado   = 1 enquanto o relógio está congelado (não conta o tempo desde 'inicio').
-- Tempo da sessão = acumulado + (pausado ? 0 : agora - inicio).

ALTER TABLE apontamentos ADD COLUMN acumulado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE apontamentos ADD COLUMN pausado   INTEGER NOT NULL DEFAULT 0;
