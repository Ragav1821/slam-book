import crypto from 'node:crypto';

const SENSITIVE_KEY_PATTERN = /(pin|pass|secret|token|authorization|cookie|service_?role|database_?url)/i;

export function sanitizeAuditDetails(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return {};
  }
  const clean = {};
  for (const [key, value] of Object.entries(details)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      clean[key] = sanitizeAuditDetails(value);
    } else if (typeof value === 'string') {
      clean[key] = value.replace(/\b(?:postgres(?:ql)?|supabase):\/\/[^\s'"`]+/gi, '[REDACTED_URL]');
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

function parseDetails(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function toIso(val) {
  if (!val) return new Date().toISOString();
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapAuditRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    actorType: String(row.actor_type),
    actorId: row.actor_id ?? null,
    action: String(row.action),
    targetType: row.target_type ?? null,
    targetId: row.target_id ?? null,
    details: parseDetails(row.details),
    createdAt: toIso(row.created_at),
  };
}

export function createAuditRepository(adapter) {
  const exec = (tx) => tx || adapter;

  async function recordEvent(
    { id, actorType, actorId = null, action, targetType = null, targetId = null, details = {}, createdAt },
    tx
  ) {
    const rowId = String(id || crypto.randomUUID());
    const cleanDetails = sanitizeAuditDetails(details);
    const stamp = createdAt ? toIso(createdAt) : new Date().toISOString();

    const res = await exec(tx).query(
      `INSERT INTO audit_logs (id, actor_type, actor_id, action, target_type, target_id, details, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, actor_type, actor_id, action, target_type, target_id, details, created_at`,
      [
        rowId,
        String(actorType),
        actorId ? String(actorId) : null,
        String(action).slice(0, 80),
        targetType ? String(targetType).slice(0, 60) : null,
        targetId ? String(targetId) : null,
        JSON.stringify(cleanDetails),
        stamp,
      ]
    );
    return mapAuditRow(res.rows[0]);
  }

  async function listRecent(limit = 100, tx) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const res = await exec(tx).query(
      `SELECT id, actor_type, actor_id, action, target_type, target_id, details, created_at
       FROM audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [safeLimit]
    );
    return res.rows.map(mapAuditRow);
  }

  return {
    recordEvent,
    listRecent,
  };
}
