const LIVE_URL = String(process.env.LIVE_URL || '').trim().replace(/\/+$/, '');
const OWNER_PIN = String(process.env.SLAMBOOK_OWNER_PIN || '').trim();
const RETENTION_DAYS = Math.max(1, Number(process.env.BACKUP_RETENTION_DAYS || 30));
const KEEP_LATEST = Math.max(1, Number(process.env.BACKUP_MIN_KEEP || 7));

if (!LIVE_URL || !/^https?:\/\//i.test(LIVE_URL)) {
  console.error('Missing or invalid LIVE_URL environment variable.');
  process.exit(1);
}

if (!OWNER_PIN) {
  console.error('Missing SLAMBOOK_OWNER_PIN secret.');
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function wakeServiceIfNeeded() {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(`${LIVE_URL}/api/health`, {
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Render Free cold-start wakeup retry
    }
    if (attempt < 6) {
      await sleep(10_000);
    }
  }
  throw new Error('Timed out waiting for Slam Book service /api/health to respond.');
}

async function run() {
  const health = await wakeServiceIfNeeded();

  const loginRes = await fetch(`${LIVE_URL}/api/owner/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: OWNER_PIN }),
    signal: AbortSignal.timeout(20_000),
  });
  const loginBody = await loginRes.json().catch(() => ({}));
  if (!loginRes.ok || !loginBody?.token) {
    throw new Error(`Owner authentication failed (${loginRes.status}).`);
  }

  const backupRes = await fetch(`${LIVE_URL}/api/owner/backups`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginBody.token}`,
    },
    body: JSON.stringify({
      backupType: 'daily_automated',
      triggerSource: 'github_actions',
      applyRetention: true,
      retentionDays: RETENTION_DAYS,
      keepLatest: KEEP_LATEST,
    }),
    signal: AbortSignal.timeout(120_000),
  });

  const result = await backupRes.json().catch(() => ({}));
  if (!backupRes.ok || !result?.backupRun) {
    throw new Error(result?.error || `Daily backup request failed (${backupRes.status}).`);
  }

  const runInfo = result.backupRun;
  const retention = result.retention || {};

  const summary = {
    status: runInfo.status,
    backupId: runInfo.id,
    backupType: runInfo.backupType,
    storageBucket: runInfo.storageBucket,
    storagePath: runInfo.storagePath,
    visitorsActiveCount: runInfo.visitorsActiveCount,
    visitorsTrashedCount: runInfo.visitorsTrashedCount,
    mediaCount: runInfo.mediaCount,
    archiveByteSize: runInfo.archiveByteSize,
    archiveSha256: runInfo.archiveSha256,
    completedAt: runInfo.completedAt,
    dialect: health?.dialect || null,
    storageProvider: health?.storage || null,
    retention: {
      retentionDays: retention.retentionDays ?? RETENTION_DAYS,
      keepLatest: retention.keepLatest ?? KEEP_LATEST,
      prunedCount: retention.prunedCount ?? 0,
      failedCount: Array.isArray(retention.failed) ? retention.failed.length : 0,
    },
  };

  console.log('DAILY_BACKUP_SUCCEEDED', JSON.stringify(summary));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      '## Slam Book Daily Cloud Backup',
      '',
      `- **Status:** \`${summary.status}\``,
      `- **Backup ID:** \`${summary.backupId}\``,
      `- **Storage Path:** \`${summary.storageBucket}/${summary.storagePath}\``,
      `- **Active Visitors:** ${summary.visitorsActiveCount}`,
      `- **Trashed Visitors:** ${summary.visitorsTrashedCount}`,
      `- **Media Files Archived:** ${summary.mediaCount}`,
      `- **Archive Size:** ${summary.archiveByteSize} bytes`,
      `- **SHA-256:** \`${summary.archiveSha256}\``,
      `- **Retention Pruned:** ${summary.retention.prunedCount} expired backup(s) (policy: keep >= ${summary.retention.keepLatest}, max age ${summary.retention.retentionDays}d)`,
    ].join('\n');
    const fs = await import('node:fs');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`, 'utf8');
  }

  if (Array.isArray(retention.failed) && retention.failed.length > 0) {
    throw new Error(`Backup succeeded (${runInfo.id}), but retention cleanup failed on ${retention.failed.length} item(s).`);
  }
}

run().catch((err) => {
  console.error('DAILY_BACKUP_FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
