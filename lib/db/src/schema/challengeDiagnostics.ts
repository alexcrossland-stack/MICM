import { integer, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { companiesTable } from "./companies";

export const challengeDiagnosticsTable = pgTable("challenge_diagnostics", {
  id: uuid("id").primaryKey(),
  companyId: integer("company_id")
    .notNull()
    .references(() => companiesTable.id),
  revision: integer("revision").notNull(),
  document: jsonb("document").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
export const insertChallengeDiagnosticSchema = createInsertSchema(
  challengeDiagnosticsTable,
).omit({ updatedAt: true });
export type ChallengeDiagnosticRow =
  typeof challengeDiagnosticsTable.$inferSelect;
export type InsertChallengeDiagnostic =
  typeof challengeDiagnosticsTable.$inferInsert;
