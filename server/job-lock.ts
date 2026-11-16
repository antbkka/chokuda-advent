import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type DatabaseJobLock = {
  jobKey: string;
  ownerToken: string;
};

/**
 * Acquires a lease stored in the shared SQLite database.
 * The conditional UPSERT is atomic across API replicas using the same database file.
 */
export function acquireDatabaseJobLock(
  database: DatabaseSync,
  jobKey: string,
  leaseMs = 60 * 60 * 1000,
): DatabaseJobLock | null {
  const ownerToken = randomUUID();
  const leaseSeconds = Math.max(30, Math.ceil(leaseMs / 1000));
  const acquired = database.prepare(`
    INSERT INTO background_job_locks(job_key, owner_token, lease_until, updated_at)
    VALUES (?, ?, datetime('now', '+' || ? || ' seconds'), CURRENT_TIMESTAMP)
    ON CONFLICT(job_key) DO UPDATE SET
      owner_token = excluded.owner_token,
      lease_until = excluded.lease_until,
      updated_at = CURRENT_TIMESTAMP
    WHERE datetime(background_job_locks.lease_until) <= CURRENT_TIMESTAMP
    RETURNING owner_token
  `).get(jobKey, ownerToken, leaseSeconds) as { owner_token: string } | undefined;

  return acquired?.owner_token === ownerToken ? { jobKey, ownerToken } : null;
}

export function releaseDatabaseJobLock(database: DatabaseSync, lock: DatabaseJobLock) {
  database.prepare('DELETE FROM background_job_locks WHERE job_key = ? AND owner_token = ?')
    .run(lock.jobKey, lock.ownerToken);
}
