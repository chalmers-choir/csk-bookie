import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export function connectDatabase(url: string) {
  const sql = postgres(url);
  return { db: drizzle(sql, { casing: "snake_case" }), close: () => sql.end() };
}

export type Database = ReturnType<typeof connectDatabase>["db"];
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
