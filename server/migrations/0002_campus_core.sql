-- Phase 1: colleges, departments, drives, candidates, registrations, stage history.

CREATE TABLE campus_colleges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code char(3) NOT NULL CHECK (code ~ '^[A-Z0-9]{3}$'),
  name text NOT NULL,
  city text,
  state text,
  tpo_name text,
  tpo_email text,
  tpo_phone text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE campus_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code char(2) NOT NULL CHECK (code ~ '^[0-9]{2}$'),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE campus_drives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9-]+$'),
  name text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'registration_open', 'registration_closed', 'testing', 'interviewing', 'closed')),
  roles jsonb NOT NULL DEFAULT '[]',
  ctc_band text,
  locations text[] NOT NULL DEFAULT '{}',
  key_dates jsonb NOT NULL DEFAULT '[]',
  registration_opens_at timestamptz,
  registration_closes_at timestamptz,
  eligibility jsonb NOT NULL,
  tracks jsonb NOT NULL,
  duration_minutes int NOT NULL DEFAULT 90 CHECK (duration_minutes BETWEEN 10 AND 300),
  max_warnings int NOT NULL DEFAULT 2 CHECK (max_warnings BETWEEN 0 AND 5),
  late_start_policy text NOT NULL DEFAULT 'full_time' CHECK (late_start_policy IN ('full_time', 'window_end')),
  practice_enabled boolean NOT NULL DEFAULT true,
  reschedule_cutoff_hours int NOT NULL DEFAULT 12,
  channels jsonb NOT NULL DEFAULT '{"email": true, "sms": false, "whatsapp": false}',
  logo_document_id uuid,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, slug)
);

CREATE TABLE campus_drive_colleges (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  college_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, drive_id, college_id),
  FOREIGN KEY (tenant_id, drive_id) REFERENCES campus_drives (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, college_id) REFERENCES campus_colleges (tenant_id, id)
);

CREATE TABLE campus_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid,
  candidate_code char(9) NOT NULL CHECK (candidate_code ~ '^[A-Z0-9]{3}[0-9]{6}$'),
  college_id uuid NOT NULL,
  department_id uuid NOT NULL,
  full_name text NOT NULL,
  email text NOT NULL,
  mobile text NOT NULL,
  date_of_birth date NOT NULL,
  gender text,
  degree text NOT NULL,
  passing_year int NOT NULL,
  aggregate_value numeric(5,2) NOT NULL,
  aggregate_scale text NOT NULL CHECK (aggregate_scale IN ('percent', 'cgpa10')),
  active_backlogs int NOT NULL DEFAULT 0,
  resume_document_id uuid,
  photo_document_id uuid,
  anonymised_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, candidate_code),
  UNIQUE (tenant_id, mobile),
  FOREIGN KEY (tenant_id, college_id) REFERENCES campus_colleges (tenant_id, id),
  FOREIGN KEY (tenant_id, department_id) REFERENCES campus_departments (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX campus_candidates_email ON campus_candidates (tenant_id, lower(email));

CREATE TABLE campus_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  track text NOT NULL CHECK (track IN ('technical', 'marketing')),
  language text CHECK (language IN ('python', 'java')),
  pattern_code text NOT NULL,
  stage text NOT NULL DEFAULT 'registered' CHECK (stage IN (
    'registered', 'eligible', 'ineligible', 'withdrawn', 'scheduled', 'tested', 'absent', 'shortlisted', 'not_shortlisted',
    'interviewing', 'rejected', 'selected', 'waitlisted', 'offered', 'accepted', 'declined', 'expired')),
  eligibility jsonb NOT NULL DEFAULT '[]',
  eligibility_override_reason text,
  violations_cleared boolean NOT NULL DEFAULT false,
  consented_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, drive_id, candidate_id),
  CHECK ((track = 'technical') = (language IS NOT NULL)),
  FOREIGN KEY (tenant_id, drive_id) REFERENCES campus_drives (tenant_id, id),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES campus_candidates (tenant_id, id)
);
CREATE INDEX campus_registrations_stage ON campus_registrations (tenant_id, drive_id, stage);

CREATE TABLE campus_stage_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  registration_id uuid NOT NULL,
  from_stage text,
  to_stage text NOT NULL,
  by_user_id uuid,
  reason text,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES campus_registrations (tenant_id, id)
);
CREATE INDEX campus_stage_history_reg ON campus_stage_history (tenant_id, registration_id, at);
