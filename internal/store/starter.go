package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
)

// MaxStarterFeeds bounds one list of starter feeds — the basic set, or one invitation's. The
// same as an import's ceiling, because accepting an invitation is an import.
const MaxStarterFeeds = 500

// StarterFeed is one feed a newly invited account will start out following: the feed, and
// the tags it is filed under, by name. Names rather than ids, because tags belong to whoever
// follows a feed and the account these are for does not exist yet.
type StarterFeed struct {
	FeedURL string
	Title   string
	SiteURL string
	// TagPaths are the tags to file it under, each a path of names from the top: ["Art",
	// "Design"] is Design inside Art. Made for the new account when it is made.
	TagPaths [][]string
}

// checkStarterFeeds tidies a list before it is stored: addresses that are links to a page,
// each once, paths without empty names, and no more of them than an import would take.
func checkStarterFeeds(feeds []StarterFeed) ([]StarterFeed, error) {
	if len(feeds) > MaxStarterFeeds {
		return nil, Invalid("that is more than %d feeds", MaxStarterFeeds)
	}
	out := make([]StarterFeed, 0, len(feeds))
	seen := map[string]bool{}
	for _, feed := range feeds {
		address := strings.TrimSpace(feed.FeedURL)
		u, err := url.Parse(address)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return nil, Invalid("%q is not the address of a feed", feed.FeedURL)
		}
		if seen[address] {
			continue
		}
		seen[address] = true

		paths := make([][]string, 0, len(feed.TagPaths))
		for _, path := range feed.TagPaths {
			names := make([]string, 0, len(path))
			for _, name := range path {
				if name = strings.TrimSpace(name); name != "" {
					names = append(names, name)
				}
			}
			if len(names) > 0 {
				paths = append(paths, names)
			}
		}
		out = append(out, StarterFeed{
			FeedURL:  address,
			Title:    strings.TrimSpace(feed.Title),
			SiteURL:  strings.TrimSpace(feed.SiteURL),
			TagPaths: paths,
		})
	}
	return out, nil
}

// StarterFeeds is the instance's basic set: what every new invitation starts out offering, in
// the order it was saved.
func (s *Store) StarterFeeds(ctx context.Context) ([]StarterFeed, error) {
	return queryStarterFeeds(ctx, s.main,
		`SELECT feed_url, title, site_url, tag_paths FROM starter_feeds ORDER BY position`)
}

// SetStarterFeeds replaces the basic set and answers with it as stored. Invitations already
// made keep the list they were made with.
func (s *Store) SetStarterFeeds(ctx context.Context, feeds []StarterFeed) ([]StarterFeed, error) {
	feeds, err := checkStarterFeeds(feeds)
	if err != nil {
		return nil, err
	}
	tx, err := s.main.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, `DELETE FROM starter_feeds`); err != nil {
		return nil, err
	}
	for i, feed := range feeds {
		paths, err := json.Marshal(feed.TagPaths)
		if err != nil {
			return nil, err
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO starter_feeds (feed_url, title, site_url, tag_paths, position)
			 VALUES (?, ?, ?, ?, ?)`,
			feed.FeedURL, feed.Title, feed.SiteURL, string(paths), i+1); err != nil {
			return nil, fmt.Errorf("save the starter feeds: %w", err)
		}
	}
	return feeds, tx.Commit()
}

// InviteFeedsFor is the list the invitation an account came from was made with — what it
// should start out following — or nothing, for an account nobody invited with any.
func (s *Store) InviteFeedsFor(ctx context.Context, principalID string) ([]StarterFeed, error) {
	return queryStarterFeeds(ctx, s.main,
		`SELECT f.feed_url, f.title, f.site_url, f.tag_paths
		   FROM invite_feeds f JOIN invites i ON i.id = f.invite_id
		  WHERE i.principal_id = ?
		  ORDER BY f.position`, principalID)
}

// InviteFeedCounts is how many feeds each invitation was made with, by invitation id. Absent
// is none.
func (s *Store) InviteFeedCounts(ctx context.Context) (map[string]int, error) {
	rows, err := s.main.QueryContext(ctx,
		`SELECT invite_id, count(*) FROM invite_feeds GROUP BY invite_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var (
			id string
			n  int
		)
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = n
	}
	return out, rows.Err()
}

// insertInviteFeeds records the list an invitation is made with, inside the transaction that
// makes it.
func insertInviteFeeds(ctx context.Context, tx *sql.Tx, inviteID string, feeds []StarterFeed) error {
	for i, feed := range feeds {
		paths, err := json.Marshal(feed.TagPaths)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO invite_feeds (invite_id, feed_url, title, site_url, tag_paths, position)
			 VALUES (?, ?, ?, ?, ?, ?)`,
			inviteID, feed.FeedURL, feed.Title, feed.SiteURL, string(paths), i+1); err != nil {
			return fmt.Errorf("save the invitation's feeds: %w", err)
		}
	}
	return nil
}

func queryStarterFeeds(ctx context.Context, db *sql.DB, query string, args ...any) ([]StarterFeed, error) {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []StarterFeed{}
	for rows.Next() {
		var (
			feed  StarterFeed
			paths string
		)
		if err := rows.Scan(&feed.FeedURL, &feed.Title, &feed.SiteURL, &paths); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(paths), &feed.TagPaths); err != nil {
			return nil, fmt.Errorf("read the tags of %s: %w", feed.FeedURL, err)
		}
		if feed.TagPaths == nil {
			feed.TagPaths = [][]string{}
		}
		out = append(out, feed)
	}
	return out, rows.Err()
}
