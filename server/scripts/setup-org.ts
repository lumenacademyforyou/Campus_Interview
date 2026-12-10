/**
 * First start in production: creates the organisation and its first admin, without any demo data. Safe to run again:
 * an existing organisation is kept, and an existing admin email gets a new password (the way back in if it is lost).
 *
 *   npm run setup-org -- --slug scored --name "Scored" --admin-email you@company.com --admin-name "Your Name"
 *
 * The password is generated and printed once. Sign in with it and change it under Staff.
 */
import { parseArgs } from 'node:util';
import { asSystem, closeDb, openDb, withTenant } from '../src/db.ts';
import { config } from '../src/config.ts';
import { audit } from '../src/lib.ts';
import { hashPassword, randomToken } from '../src/security.ts';

const { values: a } = parseArgs({
  options: { slug: { type: 'string' }, name: { type: 'string' }, 'admin-email': { type: 'string' }, 'admin-name': { type: 'string' }, 'retention-months': { type: 'string', default: '12' } },
});
const slug = a.slug?.trim().toLowerCase();
const email = a['admin-email']?.trim().toLowerCase();
if (!slug || !/^[a-z0-9-]{2,40}$/.test(slug) || !a.name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !a['admin-name']) {
  console.error('Usage: npm run setup-org -- --slug <a-z0-9-> --name "<Organisation>" --admin-email <email> --admin-name "<Name>"');
  process.exit(2);
}

await openDb(config.dbDir);
try {
  const tenant = await asSystem(async (t) => {
    const found = await t.one('SELECT id FROM tenants WHERE slug = $1', [slug]);
    if (found) return { id: found.id as string, created: false };
    const row = await t.one(
      `INSERT INTO tenants (slug, name, features, settings) VALUES ($1, $2, '{campus_recruitment}', jsonb_build_object('retentionMonths', $3::int)) RETURNING id`,
      [slug, a.name, Number(a['retention-months'])],
    );
    return { id: row.id as string, created: true };
  });
  const password = `${randomToken(9)}-${randomToken(6)}`;
  const admin = await withTenant(tenant.id, async (t) => {
    const existing = await t.one('SELECT id FROM users WHERE lower(email) = $1', [email]);
    const u = existing
      ? await t.one(`UPDATE users SET password_hash = $2, active = true, roles = (SELECT array_agg(DISTINCT r) FROM unnest(roles || '{campus_admin}') r) WHERE id = $1 RETURNING id`, [existing.id, hashPassword(password)])
      : await t.one(`INSERT INTO users (name, email, password_hash, roles) VALUES ($1, $2, $3, '{campus_admin}') RETURNING id`, [a['admin-name'], email, hashPassword(password)]);
    await audit(t, null, existing ? 'setup.admin_reset' : 'setup.admin_create', 'user', u.id);
    return { created: !existing };
  });
  console.log(`${tenant.created ? 'Created' : 'Kept'} organisation "${slug}".`);
  console.log(`${admin.created ? 'Created' : 'Reset'} admin ${email}. Password (shown once): ${password}`);
  if (slug !== config.defaultTenant) console.log(`Set TENANT_SLUG=${slug} so the apps open this organisation by default.`);
} finally {
  await closeDb();
}
