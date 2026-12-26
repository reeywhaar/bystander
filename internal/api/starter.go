package api

import (
	"context"
	"net/http"

	"bystander/internal/store"
)

// starterFeedBody is one feed a new account will start out following, as the interface sends
// and reads it: the import's own shape, less the priority and reach an import may carry.
type starterFeedBody struct {
	FeedURL  string     `json:"feed_url"`
	Title    string     `json:"title"`
	SiteURL  string     `json:"site_url"`
	TagPaths [][]string `json:"tag_paths"`
}

func starterFeedsOf(feeds []store.StarterFeed) []starterFeedBody {
	out := make([]starterFeedBody, 0, len(feeds))
	for _, feed := range feeds {
		paths := feed.TagPaths
		if paths == nil {
			paths = [][]string{}
		}
		out = append(out, starterFeedBody{
			FeedURL: feed.FeedURL, Title: feed.Title, SiteURL: feed.SiteURL, TagPaths: paths,
		})
	}
	return out
}

func storeStarterFeeds(feeds []starterFeedBody) []store.StarterFeed {
	out := make([]store.StarterFeed, 0, len(feeds))
	for _, feed := range feeds {
		out = append(out, store.StarterFeed{
			FeedURL: feed.FeedURL, Title: feed.Title, SiteURL: feed.SiteURL, TagPaths: feed.TagPaths,
		})
	}
	return out
}

// listStarterFeeds is the basic set every new invitation starts from.
func (s *Server) listStarterFeeds(w http.ResponseWriter, r *http.Request) {
	feeds, err := s.store.StarterFeeds(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, starterFeedsOf(feeds))
}

// setStarterFeeds replaces the basic set, whole, and answers with it as stored. Invitations
// already made keep the list they were made with.
func (s *Server) setStarterFeeds(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Feeds []starterFeedBody `json:"feeds"`
	}
	if !decode(w, r, &body) {
		return
	}
	saved, err := s.store.SetStarterFeeds(r.Context(), storeStarterFeeds(body.Feeds))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.log.Info("the starter feeds were changed", "by", principalOf(r).ID, "feeds", len(saved))
	writeJSON(w, http.StatusOK, starterFeedsOf(saved))
}

// startWithInvitedFeeds follows, for an account that has just been made, the feeds the
// invitation it came from was made with.
//
// After the account exists rather than inside the transaction that made it. A feed that will
// not subscribe is a reason to say so in the log, not to refuse somebody their account — and
// it can be followed by hand later, which a refused account cannot.
func (s *Server) startWithInvitedFeeds(ctx context.Context, principalID string) {
	feeds, err := s.store.InviteFeedsFor(ctx, principalID)
	if err != nil {
		s.log.Warn("could not read the feeds an invitation was made with", "principal", principalID, "err", err)
		return
	}
	if len(feeds) == 0 {
		return
	}
	wanted := make([]importFeed, 0, len(feeds))
	for _, feed := range feeds {
		wanted = append(wanted, importFeed{
			FeedURL: feed.FeedURL, Title: feed.Title, SiteURL: feed.SiteURL, TagPaths: feed.TagPaths,
		})
	}
	result, err := s.subscribeAll(ctx, principalID, wanted)
	if err != nil {
		s.log.Warn("could not follow the feeds an invitation was made with", "principal", principalID, "err", err)
		return
	}
	s.log.Info("a new account started with the feeds it was invited with",
		"principal", principalID, "added", result.Added, "skipped", result.Skipped, "failed", len(result.Failed))
}
