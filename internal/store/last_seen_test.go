package store

import (
	"testing"
	"time"
)

// An account is seen when it signs in and whenever one of its sessions slides forward, and
// it stays seen after the session is gone — signing out is not the same as never having come.
func TestAnAccountIsSeenAndStaysSeen(t *testing.T) {
	s, p := personWithPages(t)
	ctx := t.Context()

	got, err := s.PrincipalByID(ctx, p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !got.LastSeenAt.IsZero() {
		t.Fatalf("a new account was seen at %v before it signed in", got.LastSeenAt)
	}

	signedIn := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	at(t, s, signedIn)
	if err := s.CreateSession(ctx, "token-one", p.ID, signedIn.Add(30*24*time.Hour), Device{}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.PrincipalByID(ctx, p.ID); !got.LastSeenAt.Equal(signedIn) {
		t.Errorf("after signing in, seen at %v, want %v", got.LastSeenAt, signedIn)
	}

	touched := signedIn.Add(5 * time.Hour)
	at(t, s, touched)
	if err := s.TouchSession(ctx, "token-one", touched.Add(30*24*time.Hour), Device{}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.PrincipalByID(ctx, p.ID); !got.LastSeenAt.Equal(touched) {
		t.Errorf("after the session slid, seen at %v, want %v", got.LastSeenAt, touched)
	}

	if err := s.DeleteSession(ctx, "token-one"); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.PrincipalByID(ctx, p.ID); !got.LastSeenAt.Equal(touched) {
		t.Errorf("after signing out, seen at %v, want it kept at %v", got.LastSeenAt, touched)
	}
}

// One account's session sliding marks that account and no other.
func TestOnlyTheSessionsOwnerIsSeen(t *testing.T) {
	s, alice := personWithPages(t)
	ctx := t.Context()
	bob, err := s.CreatePrincipal(ctx, "bob", "correct-horse", RoleUser)
	if err != nil {
		t.Fatal(err)
	}

	when := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	at(t, s, when)
	if err := s.CreateSession(ctx, "alice-token", alice.ID, when.Add(time.Hour), Device{}); err != nil {
		t.Fatal(err)
	}
	at(t, s, when.Add(2*time.Hour))
	if err := s.TouchSession(ctx, "alice-token", when.Add(3*time.Hour), Device{}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.PrincipalByID(ctx, bob.ID); !got.LastSeenAt.IsZero() {
		t.Errorf("bob was seen at %v through alice's session", got.LastSeenAt)
	}
}
