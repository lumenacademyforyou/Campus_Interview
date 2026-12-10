-- Hiring years (11 Dec 2026): a campus hiring season groups its drives, like an academic year in the school app.

CREATE TABLE campus_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on > starts_on),
  status text NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'active', 'archived')),
  is_current boolean NOT NULL DEFAULT false,
  target_hires int CHECK (target_hires IS NULL OR target_hires > 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);
-- At most one current year per tenant.
CREATE UNIQUE INDEX campus_years_one_current ON campus_years (tenant_id) WHERE is_current;

ALTER TABLE campus_drives ADD COLUMN IF NOT EXISTS year_id uuid;
ALTER TABLE campus_drives ADD CONSTRAINT campus_drives_year FOREIGN KEY (tenant_id, year_id) REFERENCES campus_years (tenant_id, id);
CREATE INDEX campus_drives_year_idx ON campus_drives (tenant_id, year_id);

-- Existing drives move into one year per tenant: the June-to-May season their first drive falls in, named for the year it ends.
INSERT INTO campus_years (tenant_id, name, starts_on, ends_on, status, is_current)
SELECT tenant_id, 'Campus Hiring ' || (s + 1), make_date(s, 6, 1), make_date(s + 1, 5, 31), 'active', true
FROM (SELECT tenant_id, (extract(year FROM min(created_at)) - CASE WHEN extract(month FROM min(created_at)) < 6 THEN 1 ELSE 0 END)::int AS s
      FROM campus_drives GROUP BY tenant_id) first_drive;
UPDATE campus_drives d SET year_id = y.id FROM campus_years y WHERE y.tenant_id = d.tenant_id AND y.is_current AND d.year_id IS NULL;
