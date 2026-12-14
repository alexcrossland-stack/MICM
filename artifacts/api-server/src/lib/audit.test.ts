import { expect, it, vi } from "vitest";
import { recordAuditEvent } from "./audit";

const failure = new Error("sensitive driver parameters");
const insert = () => ({ values: () => Promise.reject(failure) });
vi.mock("@workspace/db", () => ({ db: { insert: () => insert() }, auditLogsTable: {} }));

it.each([false, true])("alerts safely on audit write failure, transactional=%s", async transactional => {
  const error = vi.fn();
  const write = recordAuditEvent({ log: { error } }, {
    currentUser: { id: 1 }, eventType: "invitation.accepted",
    targetType: "invitation", targetId: 5, metadata: { note: "private content" },
  }, transactional ? { insert } as unknown as Parameters<typeof recordAuditEvent>[2] : undefined);
  if (transactional) await expect(write).rejects.toBe(failure);
  else await expect(write).resolves.toBeUndefined();
  expect(error.mock.calls).toEqual([[
    { category: "audit_write_failed", eventType: "invitation.accepted", transactional },
    "Failed to record audit event",
  ]]);
});
