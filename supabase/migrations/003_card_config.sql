-- 003_card_config.sql
-- Additive migration: persist each visitor's personalized 4-page keepsake greeting card
-- configuration (theme, emblem, mood, wax seal, 3-word tag, quote selection, drawn signature,
-- and Spotify song dedication) so Owner Mode and User View display the identical card.

BEGIN;

ALTER TABLE public.visitors
  ADD COLUMN IF NOT EXISTS card_config_json JSONB;

COMMIT;
