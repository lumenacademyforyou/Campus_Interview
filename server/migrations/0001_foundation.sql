-- Foundation: tenants, identity, documents, audit, notifications, numbering, OTP, consent.
-- Every tenant table gets RLS, a tenant_id default and grants to lumen_app from the runner (server/src/db.ts).

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  features text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  email text,
  mobile text,
  password_hash text,
  roles text[] NOT NULL DEFAULT '{}',
  extra_permissions text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX users_email ON users (tenant_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX users_mobile ON users (tenant_id, mobile);

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL,
  filename text NOT NULL,
  mime text NOT NULL,
  size int NOT NULL,
  storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  actor_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_at ON audit_log (tenant_id, at DESC);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid,
  candidate_id uuid,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp', 'inapp')),
  template text NOT NULL,
  to_addr text,
  subject text,
  body text NOT NULL,
  link text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  dedupe_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  read_at timestamptz
);
CREATE UNIQUE INDEX notifications_dedupe ON notifications (tenant_id, dedupe_key, channel) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_queue ON notifications (status) WHERE status = 'queued';

CREATE TABLE numbering (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  series text NOT NULL,
  key text NOT NULL DEFAULT '',
  last int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, series, key)
);

CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  mobile text NOT NULL,
  purpose text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_mobile ON otp_codes (tenant_id, mobile, purpose, created_at DESC);

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  candidate_id uuid NOT NULL,
  purpose text NOT NULL,
  text text NOT NULL,
  granted boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
