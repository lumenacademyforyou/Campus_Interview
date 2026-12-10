-- Phases 3 and 4: question bank, papers, sessions, attempts, results, shortlists.

CREATE TABLE question_passages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  title text,
  body text NOT NULL,
  external_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  exam_targets text[] NOT NULL,
  section_id text NOT NULL,
  subject text,
  topic text,
  type text NOT NULL CHECK (type IN ('single_correct', 'msq', 'numeric')),
  tags text[] NOT NULL DEFAULT '{}',
  fixed_option_order boolean NOT NULL DEFAULT false,
  passage_id uuid,
  passage_order int,
  status text NOT NULL DEFAULT 'in_review' CHECK (status IN ('draft', 'in_review', 'approved', 'retired')),
  current_version int NOT NULL DEFAULT 1,
  external_ref text,
  created_by uuid,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, passage_id) REFERENCES question_passages (tenant_id, id)
);
CREATE INDEX questions_pick ON questions (tenant_id, section_id, type, status);

CREATE TABLE question_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  question_id uuid NOT NULL,
  version int NOT NULL,
  stem text NOT NULL,
  options jsonb NOT NULL DEFAULT '[]',
  correct text[] NOT NULL DEFAULT '{}',
  min_value numeric,
  max_value numeric,
  unit text,
  solution text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, question_id, version),
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions (tenant_id, id)
);

CREATE TABLE campus_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid,
  pattern_code text NOT NULL,
  pattern_year int NOT NULL,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'locked')),
  is_practice boolean NOT NULL DEFAULT false,
  approved_by uuid,
  approved_at timestamptz,
  locked_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, drive_id) REFERENCES campus_drives (tenant_id, id)
);

CREATE TABLE campus_paper_questions (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  paper_id uuid NOT NULL,
  section_id text NOT NULL,
  position int NOT NULL,
  question_id uuid NOT NULL,
  question_version_id uuid NOT NULL,
  marks int NOT NULL,
  PRIMARY KEY (tenant_id, paper_id, question_id),
  FOREIGN KEY (tenant_id, paper_id) REFERENCES campus_papers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions (tenant_id, id),
  FOREIGN KEY (tenant_id, question_version_id) REFERENCES question_versions (tenant_id, id)
);

-- A locked paper can't change.
CREATE FUNCTION campus_paper_lock_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pid uuid := COALESCE(NEW.paper_id, OLD.paper_id);
BEGIN
  IF EXISTS (SELECT 1 FROM campus_papers WHERE id = pid AND status = 'locked') THEN
    RAISE EXCEPTION 'paper_locked: paper % is locked', pid USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER campus_paper_questions_lock BEFORE INSERT OR UPDATE OR DELETE ON campus_paper_questions
  FOR EACH ROW EXECUTE FUNCTION campus_paper_lock_guard();

CREATE TABLE campus_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  name text NOT NULL,
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  venue text,
  capacity int,
  code_salt text NOT NULL,
  code_hash text NOT NULL,
  code_reveal_at timestamptz NOT NULL,
  extension_minutes int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (window_end > window_start),
  FOREIGN KEY (tenant_id, drive_id) REFERENCES campus_drives (tenant_id, id)
);

CREATE TABLE campus_session_papers (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL,
  pattern_code text NOT NULL,
  paper_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, session_id, pattern_code),
  FOREIGN KEY (tenant_id, session_id) REFERENCES campus_sessions (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, paper_id) REFERENCES campus_papers (tenant_id, id)
);

CREATE TABLE campus_session_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL,
  registration_id uuid NOT NULL,
  admit_card_token text,
  admit_snapshot jsonb,
  serial int,
  superseded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, session_id) REFERENCES campus_sessions (tenant_id, id),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES campus_registrations (tenant_id, id)
);
-- One current card per registration.
CREATE UNIQUE INDEX campus_session_candidates_current ON campus_session_candidates (tenant_id, registration_id) WHERE superseded_at IS NULL;

CREATE TABLE campus_session_proctors (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, session_id, user_id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES campus_sessions (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE campus_signin_failures (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  candidate_id uuid NOT NULL,
  session_id uuid NOT NULL,
  failures int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  PRIMARY KEY (tenant_id, candidate_id, session_id)
);

CREATE TABLE campus_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  registration_id uuid,
  candidate_id uuid NOT NULL,
  session_id uuid,
  paper_id uuid NOT NULL,
  is_practice boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted')),
  submit_reason text CHECK (submit_reason IN ('manual', 'time_up', 'violations', 'proctor')),
  started_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL,
  submitted_at timestamptz,
  client_id uuid NOT NULL,
  device_id text,
  warnings_used int NOT NULL DEFAULT 0,
  max_warnings int NOT NULL,
  last_seen_at timestamptz,
  user_agent text,
  screen text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (is_practice OR (registration_id IS NOT NULL AND session_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES campus_candidates (tenant_id, id),
  FOREIGN KEY (tenant_id, paper_id) REFERENCES campus_papers (tenant_id, id)
);
CREATE UNIQUE INDEX campus_attempts_one ON campus_attempts (tenant_id, registration_id, session_id) WHERE NOT is_practice;
CREATE INDEX campus_attempts_open ON campus_attempts (status, deadline_at) WHERE status = 'in_progress';

CREATE TABLE campus_attempt_questions (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  attempt_id uuid NOT NULL,
  question_id uuid NOT NULL,
  section_id text NOT NULL,
  display_order int NOT NULL,
  option_order text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (tenant_id, attempt_id, question_id),
  FOREIGN KEY (tenant_id, attempt_id) REFERENCES campus_attempts (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE campus_attempt_answers (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  attempt_id uuid NOT NULL,
  question_id uuid NOT NULL,
  response jsonb,
  marked_for_review boolean NOT NULL DEFAULT false,
  time_spent_ms int NOT NULL DEFAULT 0,
  seq int NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, attempt_id, question_id),
  FOREIGN KEY (tenant_id, attempt_id) REFERENCES campus_attempts (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE campus_attempt_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  attempt_id uuid NOT NULL,
  kind text NOT NULL,
  client_at double precision,
  server_at timestamptz NOT NULL DEFAULT now(),
  detail jsonb NOT NULL DEFAULT '{}',
  counted boolean NOT NULL DEFAULT false,
  by_user_id uuid,
  reason text,
  FOREIGN KEY (tenant_id, attempt_id) REFERENCES campus_attempts (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX campus_attempt_events_at ON campus_attempt_events (tenant_id, attempt_id, server_at);

CREATE TABLE campus_attempt_results (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  attempt_id uuid NOT NULL,
  total text NOT NULL,
  total_display numeric(6,2) NOT NULL,
  sections jsonb NOT NULL,
  outcomes jsonb NOT NULL,
  key_version int NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, attempt_id),
  FOREIGN KEY (tenant_id, attempt_id) REFERENCES campus_attempts (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE campus_remark_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  by_user_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  changed_totals int NOT NULL,
  changed_ranks int NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE campus_shortlist_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  track text NOT NULL,
  rules jsonb NOT NULL,
  counts jsonb NOT NULL DEFAULT '{}',
  by_user_id uuid,
  applied_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
