package store

import "testing"

// A list is stored tidy: each address once, names trimmed, empty names and paths gone.
func TestStarterFeedsAreStoredTidy(t *testing.T) {
	s := testStore(t)
	saved, err := s.SetStarterFeeds(t.Context(), []StarterFeed{
		{FeedURL: " https://a.example/feed ", Title: " A ", TagPaths: [][]string{{" Art ", "", "Design"}, {""}}},
		{FeedURL: "https://a.example/feed", Title: "A again"},
		{FeedURL: "https://b.example/rss"},
	})
	if err != nil {
		t.Fatalf("SetStarterFeeds(): %v", err)
	}
	got, err := s.StarterFeeds(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(saved) != 2 || len(got) != 2 {
		t.Fatalf("saved %d and read %d feeds, want 2 each", len(saved), len(got))
	}
	first := got[0]
	if first.FeedURL != "https://a.example/feed" || first.Title != "A" ||
		len(first.TagPaths) != 1 || len(first.TagPaths[0]) != 2 ||
		first.TagPaths[0][0] != "Art" || first.TagPaths[0][1] != "Design" {
		t.Errorf("first feed = %+v", first)
	}
	if got[1].FeedURL != "https://b.example/rss" || got[1].TagPaths == nil {
		t.Errorf("second feed = %+v, want its address and an empty list of paths", got[1])
	}
}

// A withdrawn invitation takes the list it was made with along with it.
func TestAWithdrawnInvitationTakesItsFeeds(t *testing.T) {
	s := testStore(t)
	inv, _, err := s.CreateInviteWithFeeds(t.Context(), RoleUser, "", "",
		[]StarterFeed{{FeedURL: "https://a.example/feed"}})
	if err != nil {
		t.Fatal(err)
	}
	if counts, _ := s.InviteFeedCounts(t.Context()); counts[inv.ID] != 1 {
		t.Fatalf("counts = %v, want one feed on the invitation", counts)
	}
	if err := s.DeleteInvite(t.Context(), inv.ID); err != nil {
		t.Fatal(err)
	}
	if counts, _ := s.InviteFeedCounts(t.Context()); len(counts) != 0 {
		t.Errorf("counts = %v after withdrawing, want none", counts)
	}
}
