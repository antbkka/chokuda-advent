import { createHash, randomBytes } from 'node:crypto';
import { db } from './db.js';

export type InvitationRole = 'partner' | 'organizer';

export function createPartnerInvitation(input: {
  cityId: string;
  createdBy: number;
  name: string;
  role: InvitationRole;
  organizationId?: number | null;
  lifetimeHours?: number;
}) {
  const name = input.name.trim().slice(0, 80);
  if (name.length < 2) throw new Error('Укажите имя (не короче 2 символов).');
  if (input.role !== 'partner' && input.role !== 'organizer') throw new Error('Недопустимая роль приглашения.');
  const token = randomBytes(24).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const lifetimeHours = Math.max(1, Math.min(72, input.lifetimeHours ?? 24));
  const expiresAt = new Date(Date.now() + lifetimeHours * 60 * 60 * 1000).toISOString();
  db.prepare(`INSERT INTO partner_invitations(token_hash, city_id, created_by, invited_name, role, expires_at, organization_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(tokenHash, input.cityId, input.createdBy, name, input.role, expiresAt, input.organizationId ?? null);
  return { token, expiresAt };
}

export function redeemPartnerInvitation(input: {
  cityId: string;
  token: string;
  telegramId: string;
  firstName: string;
}) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(input.token)) return { ok: false as const, reason: 'invalid' as const };
  const tokenHash = createHash('sha256').update(input.token).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    const invitation = db.prepare(`SELECT id, invited_name, role, expires_at, status, organization_id
      FROM partner_invitations WHERE token_hash = ? AND city_id = ?`)
      .get(tokenHash, input.cityId) as { id: number; invited_name: string; role: InvitationRole; expires_at: string; status: string; organization_id: number | null } | undefined;
    if (!invitation || invitation.status !== 'pending') {
      db.exec('ROLLBACK');
      return { ok: false as const, reason: 'invalid' as const };
    }
    if (Date.parse(invitation.expires_at) <= Date.now()) {
      db.prepare("UPDATE partner_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'").run(invitation.id);
      db.exec('COMMIT');
      return { ok: false as const, reason: 'expired' as const };
    }


    if (invitation.organization_id) {
      const organization = db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND role = 'partner' AND active = 1")
        .get(invitation.organization_id, input.cityId) as { id: number } | undefined;
      if (!organization) { db.exec('ROLLBACK'); return { ok: false as const, reason: 'invalid' as const }; }
      const existingStaff = db.prepare("SELECT p.id, p.active, COALESCE(p.status, 'active') AS status FROM partners p JOIN partner_staff ps ON ps.staff_partner_id = p.id WHERE p.city_id = ? AND p.telegram_id = ? AND ps.organization_id = ?")
        .get(input.cityId, input.telegramId, organization.id) as { id: number; active: number; status: string } | undefined;
      if (existingStaff?.active && existingStaff.status === 'active') { db.exec('ROLLBACK'); return { ok: false as const, reason: 'already_has_access' as const }; }
      const displayName = invitation.invited_name || input.firstName || 'Сотрудник';
      const username = `tg_${input.cityId}_${input.telegramId}`;
      let staffId: number;
      if (existingStaff) {
        db.prepare("UPDATE partners SET name = ?, username = ?, role = 'partner', is_superadmin = 0, active = 1, status = 'active' WHERE id = ?").run(displayName, username, existingStaff.id);
        staffId = existingStaff.id;
      } else {
        const created = db.prepare("INSERT INTO partners(city_id, name, username, password_hash, telegram_id, is_superadmin, role, active, status) VALUES (?, ?, ?, 'telegram-only', ?, 0, 'partner', 1, 'active') RETURNING id")
          .get(input.cityId, displayName, username, input.telegramId) as { id: number };
        staffId = created.id;
      }
      db.prepare('INSERT INTO partner_staff(organization_id, staff_partner_id) VALUES (?, ?) ON CONFLICT(staff_partner_id) DO UPDATE SET organization_id = excluded.organization_id')
        .run(organization.id, staffId);
      db.prepare("UPDATE partner_invitations SET status = 'used', used_at = CURRENT_TIMESTAMP, partner_id = ? WHERE id = ? AND status = 'pending'")
        .run(staffId, invitation.id);
      db.exec('COMMIT');
      return { ok: true as const, partnerId: staffId, name: displayName, role: 'staff' as const, organizationId: organization.id };
    }

    const existing = db.prepare(`SELECT id, active, COALESCE(status, 'active') AS status
      FROM partners WHERE city_id = ? AND telegram_id = ?`)
      .get(input.cityId, input.telegramId) as { id: number; active: number; status: string } | undefined;
    if (existing?.active && existing.status === 'active') {
      db.prepare("UPDATE partner_invitations SET status = 'used', used_at = CURRENT_TIMESTAMP, partner_id = ? WHERE id = ?")
        .run(existing.id, invitation.id);
      db.exec('COMMIT');
      return { ok: false as const, reason: 'already_has_access' as const };
    }

    const displayName = invitation.invited_name || input.firstName || 'Партнёр';
    const username = `tg_${input.cityId}_${input.telegramId}`;
    let partnerId: number;
    if (existing) {
      db.prepare(`UPDATE partners SET name = ?, username = ?, role = ?, is_superadmin = 0,
        active = 1, status = 'active' WHERE id = ?`)
        .run(displayName, username, invitation.role, existing.id);
      partnerId = existing.id;
    } else {
      const created = db.prepare(`INSERT INTO partners(city_id, name, username, password_hash, telegram_id, is_superadmin, role, active, status)
        VALUES (?, ?, ?, 'telegram-only', ?, 0, ?, 1, 'active') RETURNING id`)
        .get(input.cityId, displayName, username, input.telegramId, invitation.role) as { id: number };
      partnerId = created.id;
    }
    db.prepare("UPDATE partner_invitations SET status = 'used', used_at = CURRENT_TIMESTAMP, partner_id = ? WHERE id = ? AND status = 'pending'")
      .run(partnerId, invitation.id);
    db.exec('COMMIT');
    return { ok: true as const, partnerId, name: displayName, role: invitation.role };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    throw error;
  }
}
