-- Go-live hardening (10 Dec 2026).

-- 1. Every foreign key gets an index. Postgres does not create one, so without it each lookup or cascade check on these
--    columns scans the table; found by querying pg_constraint for foreign keys no index covers.
CREATE INDEX IF NOT EXISTS campus_attempts_candidate_id_fk ON campus_attempts (tenant_id, candidate_id);
CREATE INDEX IF NOT EXISTS campus_attempts_paper_id_fk ON campus_attempts (tenant_id, paper_id);
CREATE INDEX IF NOT EXISTS campus_bookings_round_id_fk ON campus_bookings (tenant_id, round_id);
CREATE INDEX IF NOT EXISTS campus_candidates_college_id_fk ON campus_candidates (tenant_id, college_id);
CREATE INDEX IF NOT EXISTS campus_candidates_department_id_fk ON campus_candidates (tenant_id, department_id);
CREATE INDEX IF NOT EXISTS campus_candidates_user_id_fk ON campus_candidates (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS campus_drive_colleges_college_id_fk ON campus_drive_colleges (tenant_id, college_id);
CREATE INDEX IF NOT EXISTS campus_offer_templates_drive_id_fk ON campus_offer_templates (tenant_id, drive_id);
CREATE INDEX IF NOT EXISTS campus_offers_template_id_fk ON campus_offers (tenant_id, template_id);
CREATE INDEX IF NOT EXISTS campus_paper_questions_question_id_fk ON campus_paper_questions (tenant_id, question_id);
CREATE INDEX IF NOT EXISTS campus_paper_questions_question_version_id_fk ON campus_paper_questions (tenant_id, question_version_id);
CREATE INDEX IF NOT EXISTS campus_papers_drive_id_fk ON campus_papers (tenant_id, drive_id);
CREATE INDEX IF NOT EXISTS campus_registrations_candidate_id_fk ON campus_registrations (tenant_id, candidate_id);
CREATE INDEX IF NOT EXISTS campus_remark_log_tenant_id_fk ON campus_remark_log (tenant_id);
CREATE INDEX IF NOT EXISTS campus_round_decisions_round_id_fk ON campus_round_decisions (tenant_id, round_id);
CREATE INDEX IF NOT EXISTS campus_scorecard_versions_tenant_id_fk ON campus_scorecard_versions (tenant_id);
CREATE INDEX IF NOT EXISTS campus_session_candidates_session_id_fk ON campus_session_candidates (tenant_id, session_id);
CREATE INDEX IF NOT EXISTS campus_session_papers_paper_id_fk ON campus_session_papers (tenant_id, paper_id);
CREATE INDEX IF NOT EXISTS campus_session_proctors_user_id_fk ON campus_session_proctors (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS campus_sessions_drive_id_fk ON campus_sessions (tenant_id, drive_id);
CREATE INDEX IF NOT EXISTS campus_shortlist_runs_tenant_id_fk ON campus_shortlist_runs (tenant_id);
CREATE INDEX IF NOT EXISTS campus_slot_panelists_user_id_fk ON campus_slot_panelists (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS campus_slots_round_id_fk ON campus_slots (tenant_id, round_id);
CREATE INDEX IF NOT EXISTS consents_tenant_id_fk ON consents (tenant_id);
CREATE INDEX IF NOT EXISTS questions_passage_id_fk ON questions (tenant_id, passage_id);

-- The portal's message list and the retention job read notifications by candidate.
CREATE INDEX IF NOT EXISTS notifications_candidate ON notifications (tenant_id, candidate_id, created_at DESC) WHERE candidate_id IS NOT NULL;

-- 2. The message queue retries. A send that fails is tried again with growing gaps (1, 2, 4, 8 … minutes) up to
--    max attempts, and only then marked failed. last_error keeps the provider's answer for the support desk.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS provider_ref text;
DROP INDEX IF EXISTS notifications_queue;
CREATE INDEX notifications_queue ON notifications (next_attempt_at) WHERE status = 'queued';
-- SMS and WhatsApp providers in India send DLT-registered templates with named variables, not free text, so the
-- message keeps the variables it was rendered from. An OTP's variables and body are scrubbed once it is sent.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS vars jsonb;
