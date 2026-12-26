package api

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
)

// Pending passkey ceremonies.
//
// In memory, single use and capped. Nothing here is worth keeping: a challenge outlives its use
// in minutes, and losing one to a restart costs somebody a retry.
const (
	passkeyChallengeTTL = 3 * time.Minute

	// The sign-in page starts a ceremony on every load, before the visitor does anything, so
	// this table is the one thing an anonymous caller can fill. The oldest goes first, so a
	// flood costs somebody signing in a retry rather than the feature.
	maxPasskeyChallenges = 512

	challengeStateBytes = 16
)

type pendingChallenge struct {
	session webauthn.SessionData

	// principalID is empty for a sign-in, which by definition has nobody yet. For an enrolment
	// it is whoever began it, and take refuses anybody else — so one signed-in account cannot
	// finish another's enrolment.
	principalID string

	// handle is the user handle a first enrolment will store if it succeeds. Held here rather
	// than written at begin, so one abandoned halfway leaves nothing behind.
	handle string

	expiresAt time.Time
}

type challengeStore struct {
	mu  sync.Mutex
	m   map[string]pendingChallenge
	now func() time.Time
}

func newChallengeStore() *challengeStore {
	return &challengeStore{m: make(map[string]pendingChallenge), now: time.Now}
}

// issue keeps a ceremony and returns the opaque state the browser echoes back to finish it.
func (c *challengeStore) issue(sd *webauthn.SessionData, principalID, handle string) (string, error) {
	buf := make([]byte, challengeStateBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate a challenge: %w", err)
	}
	state := base64.RawURLEncoding.EncodeToString(buf)

	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	c.reapLocked(now)
	if len(c.m) >= maxPasskeyChallenges {
		c.evictOldestLocked()
	}
	c.m[state] = pendingChallenge{
		session:     *sd,
		principalID: principalID,
		handle:      handle,
		expiresAt:   now.Add(passkeyChallengeTTL),
	}
	return state, nil
}

// take spends a ceremony. It deletes on every path, so a finish sent twice fails here before
// any signature is looked at.
func (c *challengeStore) take(state, principalID string) (pendingChallenge, bool) {
	if state == "" {
		return pendingChallenge{}, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	p, ok := c.m[state]
	if !ok {
		return pendingChallenge{}, false
	}
	delete(c.m, state)
	if !c.now().Before(p.expiresAt) || p.principalID != principalID {
		return pendingChallenge{}, false
	}
	return p, true
}

func (c *challengeStore) reapLocked(now time.Time) {
	for k, p := range c.m {
		if !now.Before(p.expiresAt) {
			delete(c.m, k)
		}
	}
}

func (c *challengeStore) evictOldestLocked() {
	var (
		oldestKey string
		oldest    time.Time
		first     = true
	)
	for k, p := range c.m {
		if first || p.expiresAt.Before(oldest) {
			oldestKey, oldest, first = k, p.expiresAt, false
		}
	}
	if !first {
		delete(c.m, oldestKey)
	}
}
