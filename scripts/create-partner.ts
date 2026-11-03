import 'dotenv/config';
import { randomBytes, scryptSync } from 'node:crypto';
import { db } from '../server/db.js';

const [cityId, name, username, password, role = 'partner'] = process.argv.slice(2);
if (!cityId || !name || !username || !password || !['partner', 'organizer'].includes(role)) {
  console.error('Usage: npm run partner:add -- <rostov|krasnodar> <name> <username> <password> [partner|organizer]');
  process.exit(1);
}
if (!db.prepare('SELECT id FROM cities WHERE id = ?').get(cityId)) {
  console.error('City must be rostov or krasnodar.');
  process.exit(1);
}
const salt = randomBytes(16).toString('hex');
const passwordHash = `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
db.prepare('INSERT INTO partners(city_id, name, username, password_hash, role) VALUES (?, ?, ?, ?, ?)')
  .run(cityId, name, username, passwordHash, role);
console.info(`Created ${role} account ${username} for ${cityId}.`);
