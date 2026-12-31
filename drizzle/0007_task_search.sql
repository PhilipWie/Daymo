ALTER TABLE "tasks" ADD COLUMN "search_text" text GENERATED ALWAYS AS (normalize(casefold(normalize(title || ' ' || notes, NFC) collate "pg_unicode_fast"), NFC)) STORED NOT NULL;--> statement-breakpoint
-- The order of titles: by the root rules of Unicode, which fit German and
-- English, with numbers by their value, so that "2" comes before "10". Drizzle
-- does not know collations, so this is added by hand.
CREATE COLLATION natural_text (provider = icu, locale = 'und-u-kn');
