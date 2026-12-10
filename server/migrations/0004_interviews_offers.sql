-- Phases 6 and 7: rounds, slots, panels, bookings, scorecards, decisions, offers.

CREATE TABLE campus_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  track text NOT NULL CHECK (track IN ('technical', 'marketing')),
  position int NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('technical', 'domain', 'hr', 'managerial', 'group_discussion')),
  duration_minutes int NOT NULL,
  mode text NOT NULL DEFAULT 'in_person' CHECK (mode IN ('in_person', 'online')),
  rubric jsonb NOT NULL,
  pass_mark numeric(5,2) NOT NULL DEFAULT 60,
  min_panel int NOT NULL DEFAULT 1,
  self_booking_open boolean NOT NULL DEFAULT false,
  rubric_locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, drive_id, track, position),
  FOREIGN KEY (tenant_id, drive_id) REFERENCES campus_drives (tenant_id, id)
);

CREATE TABLE campus_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  round_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  mode text NOT NULL CHECK (mode IN ('in_person', 'online')),
  room text,
  meeting_url text,
  panel_no int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (tenant_id, round_id) REFERENCES campus_rounds (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE campus_slot_panelists (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  slot_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, slot_id, user_id),
  FOREIGN KEY (tenant_id, slot_id) REFERENCES campus_slots (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE campus_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  slot_id uuid NOT NULL,
  registration_id uuid NOT NULL,
  round_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'attended', 'no_show', 'cancelled')),
  booked_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, slot_id) REFERENCES campus_slots (tenant_id, id),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES campus_registrations (tenant_id, id),
  FOREIGN KEY (tenant_id, round_id) REFERENCES campus_rounds (tenant_id, id)
);
CREATE UNIQUE INDEX campus_bookings_one_per_round ON campus_bookings (tenant_id, registration_id, round_id) WHERE status IN ('booked', 'attended');
CREATE UNIQUE INDEX campus_bookings_one_per_slot ON campus_bookings (tenant_id, slot_id) WHERE status IN ('booked', 'attended');

CREATE TABLE campus_scorecards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  booking_id uuid NOT NULL,
  interviewer_id uuid NOT NULL,
  scores jsonb NOT NULL,
  weighted numeric(5,2) NOT NULL,
  recommendation text NOT NULL CHECK (recommendation IN ('strong_hire', 'hire', 'hold', 'no_hire')),
  comments text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, booking_id, interviewer_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES campus_bookings (tenant_id, id)
);

CREATE TABLE campus_scorecard_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  scorecard_id uuid NOT NULL,
  version int NOT NULL,
  scores jsonb NOT NULL,
  weighted numeric(5,2) NOT NULL,
  recommendation text NOT NULL,
  comments text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE campus_round_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  registration_id uuid NOT NULL,
  round_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('pass', 'fail', 'hold')),
  panel_mean numeric(5,2),
  suggested text,
  reason text,
  by_user_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, registration_id, round_id),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES campus_registrations (tenant_id, id),
  FOREIGN KEY (tenant_id, round_id) REFERENCES campus_rounds (tenant_id, id)
);

CREATE TABLE campus_offer_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  drive_id uuid NOT NULL,
  role_title text NOT NULL,
  ctc_annual_paise bigint NOT NULL CHECK (ctc_annual_paise > 0),
  ctc_breakup jsonb NOT NULL DEFAULT '[]',
  location text NOT NULL,
  joining_date date,
  probation_months int NOT NULL DEFAULT 6,
  terms text NOT NULL DEFAULT '',
  deadline_days int NOT NULL DEFAULT 7,
  signatory_name text NOT NULL,
  signatory_title text,
  signature_document_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, drive_id) REFERENCES campus_drives (tenant_id, id)
);

CREATE TABLE campus_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  registration_id uuid NOT NULL,
  template_id uuid NOT NULL,
  number text NOT NULL,
  version int NOT NULL DEFAULT 1,
  snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'accepted', 'declined', 'expired', 'withdrawn')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL,
  responded_at timestamptz,
  typed_name text,
  decline_reason text,
  withdraw_reason text,
  superseded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES campus_registrations (tenant_id, id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES campus_offer_templates (tenant_id, id)
);
CREATE UNIQUE INDEX campus_offers_current ON campus_offers (tenant_id, registration_id) WHERE superseded_at IS NULL;
