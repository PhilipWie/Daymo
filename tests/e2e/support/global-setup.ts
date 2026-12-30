import { escapeIdentifier } from "pg";

import { migrateDatabase } from "../../../src/server/db/migrate";
import { createInitialUser } from "../../../src/server/services/initial-user";
import { testServerUrl, withClient } from "../../integration/support/database";

import { databaseName, databaseUrl } from "./database";
import { user } from "./login";

export default async function setup() {
  const server = testServerUrl();
  const name = escapeIdentifier(databaseName);
  await withClient(server, (client) => client.query(`create database ${name}`));
  const drop = () =>
    withClient(server, async (client) => {
      await client.query(`drop database ${name} with (force)`);
    });

  try {
    await migrateDatabase(databaseUrl());
    await createInitialUser("system", databaseUrl(), {
      DAYMO_USERNAME: user.username,
      DAYMO_INITIAL_PASSWORD: user.password,
    });
  } catch (error) {
    await drop();
    throw error;
  }
  return drop;
}
