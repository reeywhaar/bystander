package store

import (
	"errors"
	"testing"
)

// names is the strip as a person sees it.
func names(t *testing.T, s *Store, principalID string) []string {
	t.Helper()
	pages, err := s.Pages(t.Context(), principalID)
	if err != nil {
		t.Fatalf("Pages(): %v", err)
	}
	out := make([]string, 0, len(pages))
	for _, page := range pages {
		out = append(out, page.Name)
	}
	return out
}

func sameStrip(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("strip = %q, want %q", got, want)
	}
	for i := range got {
		if got[i] != want[i] {
			t.Fatalf("strip = %q, want %q", got, want)
		}
	}
}

// The main page first, then the order given, whichever way round it was given. And a page made
// after an arranging lands at the end rather than wherever its age would put it.
func TestPagesKeepTheOrderTheyWereArrangedIn(t *testing.T) {
	s, p := personWithPages(t)
	ctx := t.Context()
	comics, err := s.CreatePage(ctx, p.ID, "Comics", "comics")
	if err != nil {
		t.Fatal(err)
	}
	tech, err := s.CreatePage(ctx, p.ID, "Tech", "tech")
	if err != nil {
		t.Fatal(err)
	}

	if err := s.ArrangePages(ctx, p.ID, []string{tech.ID, comics.ID}); err != nil {
		t.Fatalf("ArrangePages(): %v", err)
	}
	sameStrip(t, names(t, s, p.ID), MainPageName, "Tech", "Comics")

	if err := s.ArrangePages(ctx, p.ID, []string{comics.ID, tech.ID}); err != nil {
		t.Fatalf("ArrangePages(): %v", err)
	}
	sameStrip(t, names(t, s, p.ID), MainPageName, "Comics", "Tech")

	if _, err := s.CreatePage(ctx, p.ID, "Culture", "culture"); err != nil {
		t.Fatal(err)
	}
	sameStrip(t, names(t, s, p.ID), MainPageName, "Comics", "Tech", "Culture")
}

// An order made in one tab and sent after another tab changed the pages is not an order of the
// pages there are now. A conflict, so the interface asks again rather than half-applying it.
func TestAnOrderHasToNameEveryOtherPageOnce(t *testing.T) {
	s, p := personWithPages(t)
	ctx := t.Context()
	a, err := s.CreatePage(ctx, p.ID, "A", "a")
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.CreatePage(ctx, p.ID, "B", "b")
	if err != nil {
		t.Fatal(err)
	}
	other, err := s.CreatePrincipal(ctx, "bob", "correct-horse", RoleUser)
	if err != nil {
		t.Fatal(err)
	}
	theirs, err := s.CreatePage(ctx, other.ID, "Theirs", "theirs")
	if err != nil {
		t.Fatal(err)
	}
	// Arranged first, so what the refusals below must not disturb is an order, not a tie
	// between two pages made in the same second.
	if err := s.ArrangePages(ctx, p.ID, []string{b.ID, a.ID}); err != nil {
		t.Fatalf("ArrangePages(): %v", err)
	}

	for _, c := range []struct {
		name  string
		order []string
		want  error
	}{
		{"one left out", []string{a.ID}, ErrConflict},
		{"one that is gone", []string{a.ID, b.ID, "pg_gone"}, ErrConflict},
		{"somebody else's", []string{a.ID, theirs.ID}, ErrConflict},
		{"one twice", []string{a.ID, a.ID}, ErrInvalid},
		{"the main page", []string{MainPageID(p.ID), a.ID, b.ID}, ErrInvalid},
	} {
		if err := s.ArrangePages(ctx, p.ID, c.order); !errors.Is(err, c.want) {
			t.Errorf("%s: ArrangePages() = %v, want %v", c.name, err, c.want)
		}
	}
	// Nothing was half-applied by any of them.
	sameStrip(t, names(t, s, p.ID), MainPageName, "B", "A")
}
