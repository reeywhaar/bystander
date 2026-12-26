package api

import (
	"net/http"
	"net/http/cookiejar"
	"strings"
	"testing"
	"time"

	"bystander/internal/store"
)

// acceptLink accepts an invitation by the link the API handed back, in a jar of its own, and
// returns the client now holding the new account's session.
func (h *harness) acceptLink(link, username string) *http.Client {
	h.t.Helper()
	token := link[strings.LastIndex(link, "/")+1:]

	jar, err := cookiejar.New(nil)
	if err != nil {
		h.t.Fatalf("cookiejar.New(): %v", err)
	}
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second}
	res := h.doAs(client, http.MethodPost, "/api/invites/"+token+"/accept",
		map[string]string{"username": username, "password": harnessPassword})
	defer res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		h.t.Fatalf("accepting as %s answered %d", username, res.StatusCode)
	}
	return client
}

type invitedFeed struct {
	URL    string   `json:"url"`
	TagIDs []string `json:"tag_ids"`
}

type invitedTag struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	ParentID *string `json:"parent_id"`
}

// The basic set is what an invitation starts with when it names nothing, and an invitation
// that names its own list gets exactly that. The new account follows its invitation's feeds,
// filed under tags made for it by name, nested as they were.
func TestAnInvitedAccountStartsWithItsInvitationsFeeds(t *testing.T) {
	h := newHarness(t)
	h.signIn(store.RoleAdmin, "alice")

	var basic []starterFeedBody
	h.expect(h.do(http.MethodPut, "/api/admin/starter-feeds", map[string]any{"feeds": []map[string]any{
		{"feed_url": "https://comics.example/feed", "title": "Comics", "tag_paths": [][]string{{"Fun", "Comics"}}},
		{"feed_url": "https://news.example/rss", "title": "News", "tag_paths": [][]string{{"News"}}},
	}}), http.StatusOK, &basic)
	if len(basic) != 2 {
		t.Fatalf("basic set = %+v, want two feeds", basic)
	}

	var plain adminInviteBody
	h.expect(h.do(http.MethodPost, "/api/admin/invites", map[string]any{"role": "user"}),
		http.StatusCreated, &plain)
	if plain.FeedCount != 2 {
		t.Errorf("an invitation naming no feeds carries %d, want the basic set's 2", plain.FeedCount)
	}

	var chosen adminInviteBody
	h.expect(h.do(http.MethodPost, "/api/admin/invites", map[string]any{
		"role": "user",
		"feeds": []map[string]any{
			{"feed_url": "https://comics.example/feed", "title": "Comics", "tag_paths": [][]string{{"Fun", "Comics"}}},
		},
	}), http.StatusCreated, &chosen)
	if chosen.FeedCount != 1 || chosen.URL == nil {
		t.Fatalf("invitation = %+v, want one feed and a link", chosen)
	}

	var none adminInviteBody
	h.expect(h.do(http.MethodPost, "/api/admin/invites", map[string]any{"role": "user", "feeds": []any{}}),
		http.StatusCreated, &none)
	if none.FeedCount != 0 {
		t.Errorf("an invitation asking for no feeds carries %d", none.FeedCount)
	}

	bob := h.acceptLink(*chosen.URL, "bob")
	var feeds []invitedFeed
	h.expect(h.doAs(bob, http.MethodGet, "/api/feeds", nil), http.StatusOK, &feeds)
	if len(feeds) != 1 || feeds[0].URL != "https://comics.example/feed" || len(feeds[0].TagIDs) != 1 {
		t.Fatalf("bob follows %+v, want only the comics feed, tagged", feeds)
	}
	var tags []invitedTag
	h.expect(h.doAs(bob, http.MethodGet, "/api/tags", nil), http.StatusOK, &tags)
	byID := map[string]invitedTag{}
	for _, tag := range tags {
		byID[tag.ID] = tag
	}
	leaf := byID[feeds[0].TagIDs[0]]
	if leaf.Name != "Comics" || leaf.ParentID == nil || byID[*leaf.ParentID].Name != "Fun" {
		t.Errorf("bob's comics feed is filed under %+v, want Comics inside Fun", leaf)
	}

	// The list shows what each invitation was made with.
	var listed []adminInviteBody
	h.expect(h.do(http.MethodGet, "/api/admin/invites", nil), http.StatusOK, &listed)
	counts := map[string]int{}
	for _, inv := range listed {
		counts[inv.ID] = inv.FeedCount
	}
	if counts[plain.ID] != 2 || counts[chosen.ID] != 1 || counts[none.ID] != 0 {
		t.Errorf("listed feed counts = %v", counts)
	}
}

// Changing the basic set does not reach an invitation already out.
func TestTheBasicSetDoesNotReachInvitationsAlreadyMade(t *testing.T) {
	h := newHarness(t)
	h.signIn(store.RoleAdmin, "alice")

	h.expect(h.do(http.MethodPut, "/api/admin/starter-feeds", map[string]any{"feeds": []map[string]any{
		{"feed_url": "https://news.example/rss", "title": "News", "tag_paths": [][]string{}},
	}}), http.StatusOK, nil)
	var inv adminInviteBody
	h.expect(h.do(http.MethodPost, "/api/admin/invites", map[string]any{"role": "user"}),
		http.StatusCreated, &inv)
	h.expect(h.do(http.MethodPut, "/api/admin/starter-feeds", map[string]any{"feeds": []any{}}),
		http.StatusOK, nil)

	carol := h.acceptLink(*inv.URL, "carol")
	var feeds []invitedFeed
	h.expect(h.doAs(carol, http.MethodGet, "/api/feeds", nil), http.StatusOK, &feeds)
	if len(feeds) != 1 {
		t.Errorf("carol follows %+v, want the one feed her invitation was made with", feeds)
	}
}

// Only an administrator sets the basic set, and only to addresses that are feeds' addresses.
func TestTheBasicSetIsAnAdministratorsAndHoldsAddresses(t *testing.T) {
	h := newHarness(t)
	h.signIn(store.RoleAdmin, "alice")

	h.expect(h.do(http.MethodPut, "/api/admin/starter-feeds", map[string]any{"feeds": []map[string]any{
		{"feed_url": "javascript:alert(1)", "title": "x"},
	}}), http.StatusBadRequest, nil)

	user := h.signInAsSomebodyElse("dave")
	h.expect(h.doAs(user, http.MethodGet, "/api/admin/starter-feeds", nil), http.StatusForbidden, nil)
}
