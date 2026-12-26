package api

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"testing"
	"time"

	"bystander/internal/store"
)

// Passkeys work on https and on localhost. The test server speaks plain http, so localhost is
// the address that both turns them on and lets the session cookie travel.
const (
	passkeyOrigin = "http://localhost"
	passkeyRPID   = "localhost"
)

func newPasskeyHarness(t *testing.T) *harness {
	t.Helper()
	return newHarnessAt(t, passkeyOrigin)
}

type ceremony struct {
	State   string `json:"state"`
	Options struct {
		Challenge string `json:"challenge"`
	} `json:"options"`
}

// begin starts a ceremony as client and returns its state and the challenge to sign.
func (h *harness) begin(client *http.Client, path string) ceremony {
	h.t.Helper()
	var c ceremony
	h.expect(h.doAs(client, http.MethodPost, path, nil), http.StatusOK, &c)
	if c.State == "" || c.Options.Challenge == "" {
		h.t.Fatalf("%s handed back %+v", path, c)
	}
	return c
}

// enrol adds a passkey to the account client is signed in as, and returns it as listed.
func (h *harness) enrol(client *http.Client, a *fakeAuthenticator) passkeyBody {
	h.t.Helper()
	c := h.begin(client, "/api/account/passkeys/begin")
	var made passkeyBody
	h.expect(h.doAs(client, http.MethodPost, "/api/account/passkeys/finish", map[string]any{
		"state":      c.State,
		"credential": json.RawMessage(a.register(h.t, "webauthn.create", c.Options.Challenge, passkeyOrigin, passkeyRPID)),
	}), http.StatusCreated, &made)
	return made
}

// handle is the user handle stored for an account, as the authenticator holds it.
func (h *harness) handle(principalID string) []byte {
	h.t.Helper()
	encoded, ok, err := h.store.PasskeyHandle(h.t.Context(), principalID)
	if err != nil || !ok {
		h.t.Fatalf("no passkey handle for %s: %v", principalID, err)
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		h.t.Fatal(err)
	}
	return raw
}

// device is a fresh browser: a jar of its own, so a session it is given is kept, and nothing
// in it yet.
func (h *harness) device() *http.Client {
	h.t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		h.t.Fatal(err)
	}
	return &http.Client{Jar: jar, Timeout: 10 * time.Second}
}

// signInWithPasskey runs a whole sign-in as client, with mangle given the chance to spoil the
// assertion, and returns the status it was answered with.
func (h *harness) signInWithPasskey(client *http.Client, a *fakeAuthenticator, handle []byte,
	origin, rpID string, mangle func(map[string]any)) int {
	h.t.Helper()
	c := h.begin(client, "/api/passkeys/sign-in/begin")
	res := h.doAs(client, http.MethodPost, "/api/passkeys/sign-in/finish", map[string]any{
		"state": c.State,
		"credential": json.RawMessage(a.assertion(h.t, "webauthn.get", c.Options.Challenge,
			origin, rpID, handle, mangle)),
	})
	res.Body.Close()
	return res.StatusCode
}

func signedIn(h *harness, client *http.Client) bool {
	h.t.Helper()
	res := h.doAs(client, http.MethodGet, "/api/me", nil)
	res.Body.Close()
	return res.StatusCode == http.StatusOK
}

// At an address passkeys cannot work at there is no sign of them: the sign-in page is told
// so, and their endpoints are not there.
func TestPasskeysAreOffWhereTheyCannotWork(t *testing.T) {
	h := newHarness(t) // plain http, not localhost
	var instance publicInstanceBody
	h.expect(h.do(http.MethodGet, "/api/instance", nil), http.StatusOK, &instance)
	if instance.Passkeys {
		t.Error("an instance on plain http says it takes passkeys")
	}
	h.expect(h.do(http.MethodPost, "/api/passkeys/sign-in/begin", nil), http.StatusNotFound, nil)

	on := newPasskeyHarness(t)
	h.expect(on.do(http.MethodGet, "/api/instance", nil), http.StatusOK, &instance)
	if !instance.Passkeys {
		t.Error("an instance on localhost says it does not take passkeys")
	}
}

// The whole of it: enrolled while signed in, named after the provider it lives in, and then
// a way in with no name or password typed.
func TestAPasskeyIsEnrolledAndSignsIn(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	alice := h.me(t)
	a := newFakeAuthenticator(t)

	made := h.enrol(h.client, a)
	// The fake carries Chrome on a Mac's authenticator id, so the provider resolves.
	if made.Label != "" || made.Provider != "Chrome on Mac" || made.Algorithm != "ES256" {
		t.Errorf("enrolled passkey = %+v, want no name, the provider, ES256", made)
	}
	if made.LastUsedAt != nil {
		t.Errorf("a passkey just enrolled has been used, at %v", *made.LastUsedAt)
	}

	device := h.device()
	if got := h.signInWithPasskey(device, a, h.handle(alice), passkeyOrigin, passkeyRPID, nil); got != http.StatusNoContent {
		t.Fatalf("passkey sign-in answered %d, want 204", got)
	}
	if !signedIn(h, device) {
		t.Fatal("signing in with a passkey left no session")
	}

	var listed []passkeyBody
	h.expect(h.doAs(device, http.MethodGet, "/api/account/passkeys", nil), http.StatusOK, &listed)
	if len(listed) != 1 || listed[0].ID != made.ID || listed[0].LastUsedAt == nil {
		t.Errorf("listed = %+v, want the one passkey, used", listed)
	}
}

// Every way a sign-in can be wrong is refused the same way, and leaves no session.
func TestAPasskeySignInThatIsWrongIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	alice := h.me(t)
	a := newFakeAuthenticator(t)
	h.enrol(h.client, a)
	handle := h.handle(alice)

	for _, c := range []struct {
		name         string
		origin, rpID string
		auth         *fakeAuthenticator
		handle       []byte
		mangle       func(map[string]any)
	}{
		{"another site's origin", "https://evil.example", passkeyRPID, a, handle, nil},
		{"another relying party", passkeyOrigin, "evil.example", a, handle, nil},
		{"a signature that does not match", passkeyOrigin, passkeyRPID, a, handle,
			func(m map[string]any) { flipLastByte(t, m, "signature") }},
		{"an authenticator nobody enrolled", passkeyOrigin, passkeyRPID, newFakeAuthenticator(t), handle, nil},
		{"a handle nobody has", passkeyOrigin, passkeyRPID, a, []byte("nobody-has-this-handle-at-all!!"), nil},
	} {
		device := h.device()
		if got := h.signInWithPasskey(device, c.auth, c.handle, c.origin, c.rpID, c.mangle); got != http.StatusUnauthorized {
			t.Errorf("%s: answered %d, want 401", c.name, got)
		}
		if signedIn(h, device) {
			t.Errorf("%s: left a session", c.name)
		}
	}
}

// A challenge is good once.
func TestAPasskeyChallengeIsSpentByUsingIt(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	alice := h.me(t)
	a := newFakeAuthenticator(t)
	h.enrol(h.client, a)

	device := h.device()
	c := h.begin(device, "/api/passkeys/sign-in/begin")
	body := map[string]any{
		"state": c.State,
		"credential": json.RawMessage(a.assertion(t, "webauthn.get", c.Options.Challenge,
			passkeyOrigin, passkeyRPID, h.handle(alice), nil)),
	}
	h.expect(h.doAs(device, http.MethodPost, "/api/passkeys/sign-in/finish", body), http.StatusNoContent, nil)
	h.expect(h.doAs(h.device(), http.MethodPost, "/api/passkeys/sign-in/finish", body), http.StatusUnauthorized, nil)
}

// Disabling an account shuts this door as well as the password one.
func TestADisabledAccountsPasskeyIsRefused(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	alice := h.me(t)
	a := newFakeAuthenticator(t)
	h.enrol(h.client, a)

	if err := h.store.SetDisabled(t.Context(), alice, true); err != nil {
		t.Fatal(err)
	}
	device := h.device()
	if got := h.signInWithPasskey(device, a, h.handle(alice), passkeyOrigin, passkeyRPID, nil); got != http.StatusUnauthorized {
		t.Errorf("a disabled account's passkey answered %d, want 401", got)
	}
}

// Signing in withdraws a request to erase the account, however somebody signs in.
func TestSigningInWithAPasskeyCallsOffADeletion(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	alice := h.me(t)
	a := newFakeAuthenticator(t)
	h.enrol(h.client, a)

	h.expect(h.do(http.MethodPost, "/api/account/deletion", map[string]any{"password": harnessPassword}),
		http.StatusOK, nil)

	device := h.device()
	if got := h.signInWithPasskey(device, a, h.handle(alice), passkeyOrigin, passkeyRPID, nil); got != http.StatusNoContent {
		t.Fatalf("passkey sign-in answered %d, want 204", got)
	}
	p, err := h.store.PrincipalByID(t.Context(), alice)
	if err != nil {
		t.Fatal(err)
	}
	if p.ScheduledForDeletion() {
		t.Error("the account is still to be erased after signing in with a passkey")
	}
}

// Somebody's passkeys are theirs: another account cannot rename or remove them, or finish an
// enrolment somebody else began.
func TestPasskeysAreTheirOwners(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	made := h.enrol(h.client, newFakeAuthenticator(t))
	bob := h.signInAsSomebodyElse("bob")

	h.expect(h.doAs(bob, http.MethodPatch, "/api/account/passkeys/"+made.ID, map[string]any{"label": "mine"}),
		http.StatusNotFound, nil)
	h.expect(h.doAs(bob, http.MethodDelete, "/api/account/passkeys/"+made.ID, nil), http.StatusNotFound, nil)

	c := h.begin(h.client, "/api/account/passkeys/begin")
	h.expect(h.doAs(bob, http.MethodPost, "/api/account/passkeys/finish", map[string]any{
		"state": c.State,
		"credential": json.RawMessage(newFakeAuthenticator(t).register(t, "webauthn.create",
			c.Options.Challenge, passkeyOrigin, passkeyRPID)),
	}), http.StatusBadRequest, nil)
}

// Named, the name taken away again, and removed — after which it no longer signs in.
func TestAPasskeyIsRenamedAndRemoved(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	alice := h.me(t)
	a := newFakeAuthenticator(t)
	made := h.enrol(h.client, a)

	var renamed passkeyBody
	h.expect(h.do(http.MethodPatch, "/api/account/passkeys/"+made.ID, map[string]any{"label": "  Laptop  "}),
		http.StatusOK, &renamed)
	if renamed.Label != "Laptop" {
		t.Errorf("label = %q, want it trimmed to Laptop", renamed.Label)
	}
	h.expect(h.do(http.MethodPatch, "/api/account/passkeys/"+made.ID, map[string]any{"label": "a\\tb"}),
		http.StatusOK, nil)
	h.expect(h.do(http.MethodPatch, "/api/account/passkeys/"+made.ID, map[string]any{"label": "a\tb"}),
		http.StatusBadRequest, nil)

	h.expect(h.do(http.MethodDelete, "/api/account/passkeys/"+made.ID, nil), http.StatusNoContent, nil)
	if got := h.signInWithPasskey(h.device(), a, h.handle(alice), passkeyOrigin, passkeyRPID, nil); got != http.StatusUnauthorized {
		t.Errorf("a removed passkey answered %d, want 401", got)
	}
}

// The device that already holds a passkey for this account is named to the browser, which is
// what makes it say so rather than make a second.
func TestEnrolmentNamesThePasskeysAlreadyHeld(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	a := newFakeAuthenticator(t)
	h.enrol(h.client, a)

	var c struct {
		Options struct {
			ExcludeCredentials []struct {
				ID string `json:"id"`
			} `json:"excludeCredentials"`
			AuthenticatorSelection struct {
				ResidentKey string `json:"residentKey"`
			} `json:"authenticatorSelection"`
		} `json:"options"`
	}
	h.expect(h.do(http.MethodPost, "/api/account/passkeys/begin", nil), http.StatusOK, &c)
	if len(c.Options.ExcludeCredentials) != 1 || c.Options.ExcludeCredentials[0].ID != b64(a.credID) {
		t.Errorf("excludeCredentials = %+v, want the one enrolled", c.Options.ExcludeCredentials)
	}
	if c.Options.AuthenticatorSelection.ResidentKey != "required" {
		t.Errorf("residentKey = %q, want required, so it can sign in with no name typed",
			c.Options.AuthenticatorSelection.ResidentKey)
	}
}

// A provider's logo is a static picture anybody may fetch, cached for good and unable to run
// script if opened directly.
func TestPasskeyLogosAreServed(t *testing.T) {
	h := newPasskeyHarness(t)
	h.signIn(store.RoleUser, "alice")
	made := h.enrol(h.client, newFakeAuthenticator(t))
	if made.Logo == "" {
		t.Skip("no logo for the fake's provider in the list")
	}
	res := h.doAs(h.device(), http.MethodGet, made.Logo, nil)
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "image/svg+xml" ||
		res.Header.Get("Content-Security-Policy") == "" {
		t.Errorf("logo answered %d, %q, CSP %q", res.StatusCode, res.Header.Get("Content-Type"),
			res.Header.Get("Content-Security-Policy"))
	}
	h.expect(h.do(http.MethodGet, "/passkey-logos/../../etc/passwd.svg", nil), http.StatusNotFound, nil)
}
