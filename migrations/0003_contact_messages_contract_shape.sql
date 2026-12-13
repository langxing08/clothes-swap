-- shipsite_contact_messages must match the Studio inbox contract exactly:
--   id TEXT PRIMARY KEY  ("msg_" + 16 lowercase hex),
--   path TEXT            (the page the message was sent from),
--   payload TEXT         (a JSON object with name, email, message and any other field),
--   created_at TEXT      (ISO time).
-- 0002 created an earlier shape (email/message columns). The site has not
-- launched and holds no messages, so the table is rebuilt in place; rows in
-- the old shape would never reach the owner's inbox.
DROP TABLE IF EXISTS shipsite_contact_messages;
CREATE TABLE shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL DEFAULT '/',
  payload TEXT NOT NULL,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_contact_created ON shipsite_contact_messages (created_at);
