package migrations

// Passkeys: a second way to sign in, beside the password rather than on top of it.
//
// `passkey_handles` is the WebAuthn user handle for each account that has ever enrolled one —
// random bytes the authenticator stores alongside the credential and hands back at sign-in,
// which is how a sign-in with no username typed says whose it is. Not the account id: a handle
// is kept on somebody's device, and the spec asks that it carry nothing that identifies them.
// Stable per account, so enrolling a device a second time replaces its credential there rather
// than leaving two entries in somebody's keychain.
//
// `passkeys` is one enrolled credential each. Every column is public information — a public
// key, an identifier, some flags — and nothing here signs anything: the private key never left
// the authenticator, so a copy of this table lets nobody in. `label` is empty until somebody
// names it, and the account page calls an unnamed one after the provider it lives in.
var mainPasskeys = Migration{
	Name: "20261226050928_main_passkeys",
	Up: exec(`
CREATE TABLE passkey_handles (
  principal_id TEXT NOT NULL PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
  handle       TEXT NOT NULL UNIQUE                     -- base64url, 32 random bytes
) STRICT, WITHOUT ROWID;

CREATE TABLE passkeys (
  id               TEXT    NOT NULL PRIMARY KEY,           -- pk_…
  principal_id     TEXT    NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
  credential_id    TEXT    NOT NULL UNIQUE,                -- base64url
  public_key       TEXT    NOT NULL,                       -- base64url COSE key
  algorithm        INTEGER NOT NULL,                       -- COSE, e.g. -7 for ES256
  attestation_type TEXT    NOT NULL DEFAULT '',
  transports       TEXT    NOT NULL DEFAULT '[]',          -- JSON
  aaguid           TEXT    NOT NULL DEFAULT '',            -- base64url; names the provider
  sign_count       INTEGER NOT NULL DEFAULT 0,
  backup_eligible  INTEGER NOT NULL DEFAULT 0 CHECK (backup_eligible IN (0, 1)),
  backup_state     INTEGER NOT NULL DEFAULT 0 CHECK (backup_state IN (0, 1)),
  user_verified    INTEGER NOT NULL DEFAULT 0 CHECK (user_verified IN (0, 1)),
  label            TEXT    NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  last_used_at     INTEGER
) STRICT;
CREATE INDEX passkeys_principal ON passkeys(principal_id);
`),
}
