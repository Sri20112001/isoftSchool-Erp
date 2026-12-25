/** Writes one audit entry inside the caller's transaction, so it commits or rolls back with the change. */
export async function writeAudit(tx, { tenantId, actorUserId, action, entity, entityId, detail }) {
  await tx.auditLog.create({
    data: {
      tenantId: BigInt(tenantId),
      actorUserId: actorUserId ? BigInt(actorUserId) : null,
      action,
      entity,
      entityId: entityId ? String(entityId) : null,
      detail: detail ?? undefined,
    },
  });
}
