-- Schema: the SKILL.md section 17 schema plus the columns the product needs.
-- Additions over the reference schema are marked "ADDED".
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','premium')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  host_secret_hash text NOT NULL,
  password_hash text,
  waiting_room boolean NOT NULL DEFAULT true,
  locked boolean NOT NULL DEFAULT false,
  e2ee boolean NOT NULL DEFAULT false,
  max_participants int NOT NULL DEFAULT 8 CHECK (max_participants BETWEEN 2 AND 500),
  max_minutes int NOT NULL DEFAULT 60 CHECK (max_minutes BETWEEN 1 AND 1440),  -- ADDED: plan time limit
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','active','ended','expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,                                                       -- ADDED: first admission
  expires_at timestamptz NOT NULL,   -- unused: creation + 24 h. Once active: start + max_minutes
  ended_at timestamptz
);
CREATE INDEX meetings_due ON meetings (status, expires_at) WHERE status IN ('created','active'); -- ADDED
CREATE TABLE participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),          -- also the LiveKit identity
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
  role text NOT NULL CHECK (role IN ('host','cohost','guest')),
  state text NOT NULL CHECK (state IN ('waiting','admitted','denied','removed','left')),
  rejoin_hash text NOT NULL,
  session_sid text,
  session_at bigint NOT NULL DEFAULT 0,
  reserved_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX participants_rejoin ON participants (meeting_id, rejoin_hash);
CREATE UNIQUE INDEX participants_one_host ON participants (meeting_id) WHERE role = 'host';
CREATE INDEX participants_state ON participants (meeting_id, state);
CREATE INDEX participants_session ON participants (session_sid) WHERE session_sid IS NOT NULL; -- ADDED: reconcile
CREATE TABLE media_events (
  id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_events_age ON media_events (received_at);                                    -- ADDED: housekeeping
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('remove_participant','delete_room','mute_participant','set_role')), -- ADDED two actions
  room text NOT NULL,   -- deliberately not a foreign key: cleanup must survive meeting deletion
  identity text,
  attempts int NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  last_error text
);
CREATE INDEX outbox_due ON outbox (run_after) WHERE done_at IS NULL;
CREATE INDEX outbox_done ON outbox (done_at) WHERE done_at IS NOT NULL;                         -- ADDED: housekeeping
