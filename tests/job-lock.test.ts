import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';

const root = mkdtempSync(resolve(tmpdir(), 'chokuda-job-lock-'));
const filename = resolve(root, 'locks.sqlite');
const firstDb = new DatabaseSync(filename);
const secondDb = new DatabaseSync(filename);
for (const database of [firstDb, secondDb]) {
  database.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS background_job_locks (
      job_key TEXT PRIMARY KEY,
      owner_token TEXT NOT NULL,
      lease_until TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
}
const { acquireDatabaseJobLock, releaseDatabaseJobLock } = await import('../server/job-lock.js');

test('SQLite job lease prevents a second API replica from acquiring the same job', () => {
  const first = acquireDatabaseJobLock(firstDb, 'wish-delivery');
  assert.ok(first);
  assert.equal(acquireDatabaseJobLock(secondDb, 'wish-delivery'), null);

  releaseDatabaseJobLock(firstDb, first);
  const second = acquireDatabaseJobLock(secondDb, 'wish-delivery');
  assert.ok(second);
  releaseDatabaseJobLock(secondDb, second);
});

test('expired SQLite job leases can be recovered after a process crash', () => {
  const first = acquireDatabaseJobLock(firstDb, 'collage-generation');
  assert.ok(first);
  firstDb.prepare("UPDATE background_job_locks SET lease_until = datetime('now', '-1 second') WHERE job_key = ?")
    .run('collage-generation');

  const recovered = acquireDatabaseJobLock(secondDb, 'collage-generation');
  assert.ok(recovered);
  assert.notEqual(recovered.ownerToken, first.ownerToken);
  releaseDatabaseJobLock(secondDb, recovered);
});

test.after(() => {
  firstDb.close();
  secondDb.close();
  rmSync(root, { recursive: true, force: true });
});
