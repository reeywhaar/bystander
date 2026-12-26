package store

import (
	"errors"
	"fmt"
	"testing"
)

func passkey(n int) Passkey {
	return Passkey{CredentialID: fmt.Sprintf("cred-%d", n), PublicKey: "key", Algorithm: -7}
}

// An account keeps one handle for all its passkeys, and a second first enrolment that raced
// the first with a different handle is refused rather than leaving its authenticator holding
// a handle nothing resolves.
func TestAPasskeyHandleIsOnePerAccount(t *testing.T) {
	s, p := personWithPages(t)
	ctx := t.Context()

	if _, err := s.AddPasskey(ctx, p.ID, "handle-one", passkey(1)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddPasskey(ctx, p.ID, "handle-one", passkey(2)); err != nil {
		t.Errorf("a second passkey under the same handle: %v", err)
	}
	if _, err := s.AddPasskey(ctx, p.ID, "handle-two", passkey(3)); !errors.Is(err, ErrConflict) {
		t.Errorf("a passkey under another handle = %v, want a conflict", err)
	}
	if owner, err := s.PasskeyOwner(ctx, "handle-one"); err != nil || owner != p.ID {
		t.Errorf("PasskeyOwner() = %q, %v", owner, err)
	}
	if _, err := s.AddPasskey(ctx, p.ID, "handle-one", passkey(1)); !errors.Is(err, ErrConflict) {
		t.Errorf("the same credential twice = %v, want a conflict", err)
	}
}

func TestAnAccountHasAtMostSoManyPasskeys(t *testing.T) {
	s, p := personWithPages(t)
	ctx := t.Context()
	for i := range MaxPasskeys {
		if _, err := s.AddPasskey(ctx, p.ID, "h", passkey(i)); err != nil {
			t.Fatalf("passkey %d: %v", i, err)
		}
	}
	if _, err := s.AddPasskey(ctx, p.ID, "h", passkey(MaxPasskeys)); !errors.Is(err, ErrConflict) {
		t.Errorf("one past the limit = %v, want a conflict", err)
	}
}
