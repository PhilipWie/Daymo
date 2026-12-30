import { withClient } from "./database";

/** The structure of the `public` schema, in a stable order. */
export function snapshot(url: string) {
  return withClient(url, async (client) => {
    const query = async (text: string) => (await client.query(text)).rows;
    return {
      columns: await query(
        `select table_name, column_name, data_type, udt_name, is_nullable, column_default
         from information_schema.columns where table_schema = 'public' order by 1, 2`,
      ),
      constraints: await query(
        `select conname, pg_get_constraintdef(oid) from pg_constraint
         where connamespace = 'public'::regnamespace order by 1`,
      ),
      indexes: await query(
        "select indexname, indexdef from pg_indexes where schemaname = 'public' order by 1",
      ),
    };
  });
}
