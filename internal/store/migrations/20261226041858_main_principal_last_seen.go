package migrations

// When an account was last used, on the account rather than on its sessions.
//
// The sessions already know, and they are the wrong place to ask: a session is deleted when
// somebody signs out and swept when it lapses, so an account whose owner signed out and never
// came back would read as never seen — the one answer an administrator looking at the list of
// people most needs to be right.
//
// NULL is not seen since this was recorded. Filled here from whatever sessions are still alive,
// so the column starts as true as the sessions can make it rather than empty for everybody.
var mainPrincipalLastSeen = Migration{
	Name: "20261226041858_main_principal_last_seen",
	Up: exec(`
ALTER TABLE principals ADD COLUMN last_seen_at INTEGER;
UPDATE principals
   SET last_seen_at = (SELECT MAX(last_seen_at) FROM sessions
                        WHERE sessions.principal_id = principals.id);
`),
}
