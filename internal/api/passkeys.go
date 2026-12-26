package api

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"bystander/internal/aaguid"
	"bystander/internal/config"
	"bystander/internal/store"
)

// Passkeys: a second way to sign in, not a second factor.
//
// A passkey stands beside the password rather than on top of it, which is why user
// verification is preferred and not required — a hardware key with no PIN is a fine answer,
// exactly as it would be for the password it stands in for.
//
// Every endpoint behind a session acts on the caller's own passkeys only. There is no way to see
// or remove anybody else's; an administrator who wants somebody out disables the account, and
// a disabled account's passkeys stop working with it.

// newRelyingParty builds the library's configuration from the address this instance is at.
func newRelyingParty(p *config.Passkey) (*webauthn.WebAuthn, error) {
	return webauthn.New(&webauthn.Config{
		RPID:          p.RPID,
		RPDisplayName: config.RPDisplayName,
		// Exactly one, verbatim: the library compares the origin the browser signed against
		// this by equality. A pattern here is how an origin check rots.
		RPOrigins: []string{p.Origin},

		// "none". There is nothing to check an attestation statement against, so asking for
		// one would be theatre. The library still reads the attestation object for the public
		// key, which is the part that matters.
		AttestationPreference: protocol.PreferNoAttestation,

		AuthenticatorSelection: protocol.AuthenticatorSelection{
			// Discoverable, so signing in needs no name typed: the browser hands back a
			// credential and its user handle, and the handle says whose it is.
			ResidentKey:        protocol.ResidentKeyRequirementRequired,
			RequireResidentKey: protocol.ResidentKeyRequired(),
			UserVerification:   protocol.VerificationPreferred,
			// No attachment: Touch ID and a security key are both good answers.
		},
	})
}

// passkeyUser presents one account to the library.
//
// Not store.Principal: the library's id for a user is handed to the authenticator and kept on
// the device, so it is the random handle rather than anything that names the account.
type passkeyUser struct {
	handle      []byte
	username    string
	credentials []webauthn.Credential
}

func (u *passkeyUser) WebAuthnID() []byte                         { return u.handle }
func (u *passkeyUser) WebAuthnName() string                       { return u.username }
func (u *passkeyUser) WebAuthnDisplayName() string                { return u.username }
func (u *passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.credentials }

// passkeyBody is what the account page sees of one passkey.
//
// No field for the credential id, the public key or the user handle. None is a secret, but none
// is the browser's business, and a type with nowhere to put a value cannot leak it.
type passkeyBody struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Algorithm string `json:"algorithm"`

	// The provider the credential lives in — Apple Passwords, Bitwarden — and where to draw
	// its logo. Asserted by the authenticator about itself and verified by nothing, so it
	// labels the row and decides nothing. Logo is empty for the providers we hold no picture
	// for, most hardware keys among them, and LogoDark whenever one picture suits both themes.
	Provider string `json:"provider,omitempty"`
	Logo     string `json:"logo,omitempty"`
	LogoDark string `json:"logo_dark,omitempty"`

	// Synced is whether it is kept in a keychain that follows somebody between devices, rather
	// than on one device.
	Synced     bool   `json:"synced"`
	CreatedAt  int64  `json:"created_at"`
	LastUsedAt *int64 `json:"last_used_at"`
}

func passkeyOf(p *store.Passkey) passkeyBody {
	id := aaguidUUID(p.AAGUID)
	light, dark := aaguid.Logos(id)
	body := passkeyBody{
		ID:        p.ID,
		Label:     p.Label,
		Algorithm: algorithmName(p.Algorithm),
		Provider:  aaguid.Name(id),
		Logo:      logoURL(light),
		LogoDark:  logoURL(dark),
		Synced:    p.BackupState,
		CreatedAt: p.CreatedAt.Unix(),
	}
	if !p.LastUsedAt.IsZero() {
		at := p.LastUsedAt.Unix()
		body.LastUsedAt = &at
	}
	return body
}

// passkeyLogoPrefix is where the providers' logos are served. Outside /api, because they are
// static pictures identical for every visitor; see passkeyLogo.
const passkeyLogoPrefix = "/passkey-logos/"

func logoURL(filename string) string {
	if filename == "" {
		return ""
	}
	return passkeyLogoPrefix + filename
}

// aaguidUUID spells a stored authenticator id the way the provider list is keyed, or "" when
// there is nothing to look up. All zeros counts as nothing: asking for no attestation leaves a
// browser free to blank the id, and security keys usually arrive blanked.
func aaguidUUID(encoded string) string {
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil || len(raw) != 16 || bytes.Equal(raw, make([]byte, 16)) {
		return ""
	}
	return fmt.Sprintf("%x-%x-%x-%x-%x", raw[:4], raw[4:6], raw[6:8], raw[8:10], raw[10:])
}

// algorithmName spells a COSE identifier for the account page. Never used to choose a verifier.
func algorithmName(alg int) string {
	switch alg {
	case -7:
		return "ES256"
	case -8:
		return "Ed25519"
	case -35:
		return "ES384"
	case -36:
		return "ES512"
	case -257:
		return "RS256"
	default:
		return "COSE " + strconv.Itoa(alg)
	}
}

// toLibraryCredential rebuilds what verifying an assertion needs from what is stored.
func toLibraryCredential(p *store.Passkey) (webauthn.Credential, error) {
	id, err := base64.RawURLEncoding.DecodeString(p.CredentialID)
	if err != nil {
		return webauthn.Credential{}, err
	}
	key, err := base64.RawURLEncoding.DecodeString(p.PublicKey)
	if err != nil {
		return webauthn.Credential{}, err
	}
	aaguidBytes, err := base64.RawURLEncoding.DecodeString(p.AAGUID)
	if err != nil {
		aaguidBytes = nil
	}
	transports := make([]protocol.AuthenticatorTransport, 0, len(p.Transports))
	for _, t := range p.Transports {
		transports = append(transports, protocol.AuthenticatorTransport(t))
	}
	return webauthn.Credential{
		ID:              id,
		PublicKey:       key,
		AttestationType: p.AttestationType,
		Transport:       transports,
		Flags: webauthn.CredentialFlags{
			UserPresent:    true,
			UserVerified:   p.UserVerified,
			BackupEligible: p.BackupEligible,
			BackupState:    p.BackupState,
		},
		Authenticator: webauthn.Authenticator{AAGUID: aaguidBytes, SignCount: p.SignCount},
	}, nil
}

// fromLibraryCredential is what is kept of a credential that has just verified.
//
// No name. Nobody can be asked for one before the ceremony, because nobody yet knows which
// authenticator will answer; afterwards the account page can already call it after that
// authenticator, and the pencil beside it is for anybody who wants better.
func fromLibraryCredential(c *webauthn.Credential) store.Passkey {
	transports := make([]string, 0, len(c.Transport))
	for _, t := range c.Transport {
		if t != "" {
			transports = append(transports, string(t))
		}
	}
	out := store.Passkey{
		CredentialID:    base64.RawURLEncoding.EncodeToString(c.ID),
		PublicKey:       base64.RawURLEncoding.EncodeToString(c.PublicKey),
		Algorithm:       int(c.Attestation.PublicKeyAlgorithm),
		AttestationType: c.AttestationType,
		Transports:      transports,
		SignCount:       c.Authenticator.SignCount,
		BackupEligible:  c.Flags.BackupEligible,
		BackupState:     c.Flags.BackupState,
		UserVerified:    c.Flags.UserVerified,
	}
	if len(c.Authenticator.AAGUID) > 0 {
		out.AAGUID = base64.RawURLEncoding.EncodeToString(c.Authenticator.AAGUID)
	}
	// A COSE key always says its algorithm; the attestation object is where the library
	// reports it, and ES256 is what every platform authenticator makes.
	if out.Algorithm == 0 {
		out.Algorithm = -7
	}
	return out
}

// passkeyUserFor is the library's view of an account and its credentials. A stored credential
// that will not decode cannot verify anything either, so it is skipped rather than locking the
// account out over one bad row.
func (s *Server) passkeyUserFor(r *http.Request, p *store.Principal, handle string) (*passkeyUser, error) {
	raw, err := base64.RawURLEncoding.DecodeString(handle)
	if err != nil {
		return nil, err
	}
	stored, err := s.store.Passkeys(r.Context(), p.ID)
	if err != nil {
		return nil, err
	}
	creds := make([]webauthn.Credential, 0, len(stored))
	for _, c := range stored {
		lc, err := toLibraryCredential(c)
		if err != nil {
			s.log.Error("a stored passkey could not be read and was skipped", "passkey", c.ID, "error", err)
			continue
		}
		creds = append(creds, lc)
	}
	return &passkeyUser{handle: raw, username: p.Username, credentials: creds}, nil
}

// ---- behind a session ----

func (s *Server) listPasskeys(w http.ResponseWriter, r *http.Request) {
	stored, err := s.store.Passkeys(r.Context(), principalOf(r).ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	out := make([]passkeyBody, 0, len(stored))
	for _, p := range stored {
		out = append(out, passkeyOf(p))
	}
	writeJSON(w, http.StatusOK, out)
}

type passkeyCeremony struct {
	State   string `json:"state"`
	Options any    `json:"options"`
}

func (s *Server) beginPasskeyEnrolment(w http.ResponseWriter, r *http.Request) {
	p := principalOf(r)

	// Stable per account, so enrolling a device that already holds one of this account's
	// passkeys replaces it there rather than adding a second.
	handle, ok, err := s.store.PasskeyHandle(r.Context(), p.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !ok {
		if handle, err = store.NewPasskeyHandle(); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	user, err := s.passkeyUserFor(r, p, handle)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if len(user.credentials) >= store.MaxPasskeys {
		writeError(w, http.StatusConflict, fmt.Sprintf(
			"you already have %d passkeys, which is the most there can be; remove one first", store.MaxPasskeys))
		return
	}

	// Excluding what they already have is what makes the browser say "this device already
	// has a passkey" rather than quietly making a second.
	exclude := make([]protocol.CredentialDescriptor, 0, len(user.credentials))
	for _, c := range user.credentials {
		exclude = append(exclude, c.Descriptor())
	}
	creation, sd, err := s.webauthn.BeginRegistration(user, webauthn.WithExclusions(exclude))
	if err != nil {
		s.fail(w, r, fmt.Errorf("start a passkey enrolment: %w", err))
		return
	}
	state, err := s.challenges.issue(sd, p.ID, handle)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, passkeyCeremony{State: state, Options: creation.Response})
}

type finishPasskeyRequest struct {
	State string `json:"state"`
	// Raw, so the envelope still refuses fields it does not know while the browser's
	// credential — which carries fields nobody here enumerates, and gains more — passes whole.
	Credential json.RawMessage `json:"credential"`
}

func (s *Server) finishPasskeyEnrolment(w http.ResponseWriter, r *http.Request) {
	p := principalOf(r)
	var body finishPasskeyRequest
	if !decode(w, r, &body) {
		return
	}

	// Keyed on the account, so one signed-in account cannot finish another's.
	pending, ok := s.challenges.take(body.State, p.ID)
	if !ok {
		writeError(w, http.StatusBadRequest, "that enrolment expired or was never started; add the passkey again")
		return
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(body.Credential)
	if err != nil {
		// The caller is signed in and looking at their own browser, so the library's sentence
		// is help here rather than a disclosure.
		writeError(w, http.StatusBadRequest, "that is not a passkey this can use: "+err.Error())
		return
	}
	user, err := s.passkeyUserFor(r, p, pending.handle)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	cred, err := s.webauthn.CreateCredential(user, pending.session, parsed)
	if err != nil {
		s.log.Warn("a passkey enrolment failed to verify", "principal", p.ID, "error", err)
		writeError(w, http.StatusBadRequest, "that passkey could not be verified: "+err.Error())
		return
	}
	stored, err := s.store.AddPasskey(r.Context(), p.ID, pending.handle, fromLibraryCredential(cred))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Our short id only, never the credential's own or its key.
	s.log.Info("a passkey was added", "principal", p.ID, "passkey", stored.ID,
		"algorithm", algorithmName(stored.Algorithm))
	writeJSON(w, http.StatusCreated, passkeyOf(stored))
}

func (s *Server) renamePasskey(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Label string `json:"label"`
	}
	if !decode(w, r, &body) {
		return
	}
	updated, err := s.store.RenamePasskey(r.Context(), principalOf(r).ID, r.PathValue("id"), body.Label)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, passkeyOf(updated))
}

func (s *Server) removePasskey(w http.ResponseWriter, r *http.Request) {
	p := principalOf(r)
	id := r.PathValue("id")
	if err := s.store.RemovePasskey(r.Context(), p.ID, id); err != nil {
		s.fail(w, r, err)
		return
	}
	// Nothing special about the last one, or the one this session came from: the password
	// still works, and a session does not depend on the credential that made it.
	s.log.Info("a passkey was removed", "principal", p.ID, "passkey", id)
	w.WriteHeader(http.StatusNoContent)
}

// ---- signing in ----

// passkeyRefusal is the one answer to every way a passkey sign-in can fail: an unknown
// credential, a bad signature and a disabled account alike, for the reason the password form
// does not say which half of a sign-in was wrong.
const passkeyRefusal = "that passkey was not accepted"

func (s *Server) beginPasskeySignIn(w http.ResponseWriter, r *http.Request) {
	// Its own bucket, and a generous one. The sign-in page asks for a challenge on every load
	// so the browser can offer a passkey from the name field, and spending the password's
	// bucket on that would let a handful of page loads lock out somebody typing a password.
	if !s.passkeyStarts.allow("") {
		writeError(w, http.StatusTooManyRequests, "too many attempts; wait a minute")
		return
	}
	assertion, sd, err := s.webauthn.BeginDiscoverableMediatedLogin(protocol.MediationConditional)
	if err != nil {
		s.fail(w, r, fmt.Errorf("start a passkey sign-in: %w", err))
		return
	}
	state, err := s.challenges.issue(sd, "", "")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, passkeyCeremony{State: state, Options: assertion.Response})
}

func (s *Server) finishPasskeySignIn(w http.ResponseWriter, r *http.Request) {
	if !s.logins.allow("") {
		writeError(w, http.StatusTooManyRequests, "too many attempts; wait a minute")
		return
	}
	var body finishPasskeyRequest
	if !decode(w, r, &body) {
		return
	}
	pending, ok := s.challenges.take(body.State, "")
	if !ok {
		writeError(w, http.StatusUnauthorized, passkeyRefusal)
		return
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(body.Credential)
	if err != nil {
		// No detail: whoever this is has not signed in.
		writeError(w, http.StatusBadRequest, "that is not a passkey sign-in")
		return
	}

	// Set inside the handler below, so the outer scope learns who this is although the library
	// hands back a user of its own.
	var resolved *store.Principal
	handler := func(rawID, userHandle []byte) (webauthn.User, error) {
		handle := base64.RawURLEncoding.EncodeToString(userHandle)
		principalID, err := s.store.PasskeyOwner(r.Context(), handle)
		if err != nil {
			return nil, errors.New("no account has that passkey handle")
		}
		p, err := s.store.PrincipalByID(r.Context(), principalID)
		if err != nil {
			return nil, errors.New("that passkey's account no longer exists")
		}
		// Disabling an account is how an administrator shuts somebody out, and it has to shut
		// this door too — the password one checks the same thing.
		if p.Disabled() {
			return nil, errors.New("that passkey's account is disabled")
		}
		user, err := s.passkeyUserFor(r, p, handle)
		if err != nil {
			return nil, err
		}
		// The credential presented has to be one of this account's, so a handle paired with
		// somebody else's credential fails here with a plain line in the log rather than deep
		// inside the library.
		wanted := base64.RawURLEncoding.EncodeToString(rawID)
		found := false
		for _, c := range user.credentials {
			if base64.RawURLEncoding.EncodeToString(c.ID) == wanted {
				found = true
				break
			}
		}
		if !found {
			return nil, errors.New("that passkey does not belong to that handle")
		}
		resolved = p
		return user, nil
	}

	_, cred, err := s.webauthn.ValidatePasskeyLogin(handler, pending.session, parsed)
	if err != nil || resolved == nil {
		s.log.Warn("a passkey sign-in was refused", "error", err)
		writeError(w, http.StatusUnauthorized, passkeyRefusal)
		return
	}

	// Logged, not refused: a credential synced between two devices can set its counter back
	// without having been copied.
	if cred.Authenticator.CloneWarning {
		s.log.Warn("a passkey's signature counter went backwards, which can mean a copied authenticator",
			"principal", resolved.ID, "sign_count", cred.Authenticator.SignCount)
	}
	if err := s.store.RecordPasskeyUse(r.Context(),
		base64.RawURLEncoding.EncodeToString(cred.ID), cred.Authenticator.SignCount, cred.Flags.BackupState); err != nil {
		// The signature has already verified. Refusing a good sign-in over a bookkeeping write
		// is the wrong end of that trade.
		s.log.Error("could not record a passkey's use", "principal", resolved.ID, "error", err)
	}

	// From here on, exactly what a password sign-in does — including calling off a request to
	// erase the account, which signing in in any way is what withdraws.
	cancelled, err := s.store.CancelDeletion(r.Context(), resolved.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if cancelled {
		s.log.Info("a request to erase an account was withdrawn by signing in",
			"principal", resolved.ID, "username", resolved.Username)
	}
	if err := s.sessions.Issue(r.Context(), w, r, resolved.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	s.log.Info("signed in with a passkey", "principal", resolved.ID, "username", resolved.Username)
	writeJSON(w, http.StatusNoContent, nil)
}

// passkeyLogo serves one provider's logo.
//
// Outside /api and outside any session: these are public pictures, the same for everybody, and
// putting them behind a session would only make the account page draw broken images while it
// authenticated them. The filename carries a hash of the file, so it can be cached for good.
func (s *Server) passkeyLogo(w http.ResponseWriter, r *http.Request) {
	body, ok := aaguid.File(r.PathValue("file"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	etag := etagOf(body)
	h := w.Header()
	h.Set("Content-Type", "image/svg+xml")
	h.Set("ETag", etag)
	h.Set("Cache-Control", "public, max-age=31536000, immutable")
	// An SVG opened directly is a document, and these are other people's. The generator
	// already refuses any with script in them; this is the second lock.
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
	if match := r.Header.Get("If-None-Match"); match != "" && etagMatches(match, etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	_, _ = w.Write(body)
}
