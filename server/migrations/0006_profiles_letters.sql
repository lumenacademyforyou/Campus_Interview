-- Staff profiles and offer letters written as source (10 Dec 2026).

-- A staff member's own details, and when they last signed in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS designation text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;

-- An offer template may carry its letter as source (shared/letter.ts); null keeps the built-in layout.
ALTER TABLE campus_offer_templates ADD COLUMN IF NOT EXISTS letter_source text;

-- Staff activity on their profile page reads the audit log by actor.
CREATE INDEX IF NOT EXISTS audit_log_actor ON audit_log (tenant_id, actor_id, at DESC);
