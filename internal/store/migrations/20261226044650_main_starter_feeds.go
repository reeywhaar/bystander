package migrations

// The feeds a newly invited account starts out following.
//
// Two lists of the same shape. `starter_feeds` is the instance's basic set, which every new
// invitation starts from; `invite_feeds` is what one invitation was actually made with — the
// basic set as it stood, with whatever the administrator ticked or unticked for this person.
// Accepting the invitation subscribes the new account to its own list, so changing the basic
// set later changes nothing about invitations already out.
//
// A feed is held as its address, title, site and tag paths rather than as a feeds row. A feed
// nobody follows is swept, and the basic set has to outlive that; and the shape is the one an
// import takes, which is what accepting an invitation is. Tag paths are JSON, an array of paths
// each an array of names, because the tags themselves belong to whoever follows the feed and
// the new account does not exist yet: they are made, by name, when it does.
var mainStarterFeeds = Migration{
	Name: "20261226044650_main_starter_feeds",
	Up: exec(`
CREATE TABLE starter_feeds (
  feed_url  TEXT    NOT NULL PRIMARY KEY,
  title     TEXT    NOT NULL DEFAULT '',
  site_url  TEXT    NOT NULL DEFAULT '',
  tag_paths TEXT    NOT NULL DEFAULT '[]',
  position  INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE invite_feeds (
  invite_id TEXT    NOT NULL REFERENCES invites(id) ON DELETE CASCADE,
  feed_url  TEXT    NOT NULL,
  title     TEXT    NOT NULL DEFAULT '',
  site_url  TEXT    NOT NULL DEFAULT '',
  tag_paths TEXT    NOT NULL DEFAULT '[]',
  position  INTEGER NOT NULL,
  PRIMARY KEY (invite_id, feed_url)
) STRICT, WITHOUT ROWID;
`),
}
