package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"bystander/internal/ids"
)

const (
	// MaxPasskeys covers a laptop, a phone, a hardware key and a spare, with room over. A cap
	// at all because enrolling is cheap and a list nobody can read is a list nobody prunes.
	MaxPasskeys = 10
	// MaxPasskeyLabel is a name for a row on the account page, not a description.
	MaxPasskeyLabel = 64

	// handleBytes is the WebAuthn user handle's entropy. The spec allows up to 64; 32 is past
	// guessing and leaves the handle short on the device that keeps it.
	handleBytes = 32
)

// Passkey is one enrolled authenticator, as stored.
//
// Every field is public information. The private key never left the authenticator, so nothing
// here can sign an assertion, and a copy of it lets nobody in.
type Passkey struct {
	ID          string
	PrincipalID string
	// CredentialID and PublicKey are base64url, as the browser sends them.
	CredentialID string
	PublicKey    string
	// Algorithm is the COSE identifier, -7 for ES256. For display; the key itself says which
	// verifier it needs.
	Algorithm       int
	AttestationType string
	Transports      []string
	// AAGUID is base64url, or empty. It names the provider the credential lives in — Apple
	// Passwords, Bitwarden — and is asserted by the authenticator about itself, so it labels
	// a row and decides nothing.
	AAGUID string

	SignCount      uint32
	BackupEligible bool
	// BackupState is whether the credential is synced between devices rather than kept on one.
	BackupState  bool
	UserVerified bool

	// Label is empty until somebody names it.
	Label      string
	CreatedAt  time.Time
	LastUsedAt time.Time // zero until first used to sign in
}

// PasskeyHandle is the account's WebAuthn user handle, if it has ever enrolled a passkey.
func (s *Store) PasskeyHandle(ctx context.Context, principalID string) (string, bool, error) {
	var handle string
	err := s.main.QueryRowContext(ctx,
		`SELECT handle FROM passkey_handles WHERE principal_id = ?`, principalID).Scan(&handle)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return handle, true, nil
}

// NewPasskeyHandle mints a user handle. It is not stored: an enrolment carries it until it
// succeeds and AddPasskey writes it, so one abandoned halfway leaves nothing behind.
func NewPasskeyHandle() (string, error) {
	b := make([]byte, handleBytes)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("generate a passkey handle: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// PasskeyOwner is the account a user handle belongs to, or ErrNotFound.
func (s *Store) PasskeyOwner(ctx context.Context, handle string) (string, error) {
	var principalID string
	err := s.main.QueryRowContext(ctx,
		`SELECT principal_id FROM passkey_handles WHERE handle = ?`, handle).Scan(&principalID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", NotFound("no such passkey")
	}
	return principalID, err
}

// Passkeys lists one account's passkeys, oldest first.
func (s *Store) Passkeys(ctx context.Context, principalID string) ([]*Passkey, error) {
	rows, err := s.main.QueryContext(ctx,
		`SELECT `+passkeyColumns+` FROM passkeys WHERE principal_id = ? ORDER BY created_at, id`,
		principalID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []*Passkey{}
	for rows.Next() {
		p, err := scanPasskey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// AddPasskey records a credential that has just been verified, and the account's user handle
// with it if this is its first.
//
// A handle that differs from the one already stored is a conflict: two first enrolments raced,
// and the authenticator of the loser has already stored a handle nothing will now resolve.
func (s *Store) AddPasskey(ctx context.Context, principalID, handle string, p Passkey) (*Passkey, error) {
	tx, err := s.main.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var count int
	if err := tx.QueryRowContext(ctx,
		`SELECT count(*) FROM passkeys WHERE principal_id = ?`, principalID).Scan(&count); err != nil {
		return nil, err
	}
	if count >= MaxPasskeys {
		return nil, Conflict("you already have %d passkeys, which is the most there can be; remove one first", MaxPasskeys)
	}

	var stored string
	err = tx.QueryRowContext(ctx,
		`SELECT handle FROM passkey_handles WHERE principal_id = ?`, principalID).Scan(&stored)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO passkey_handles (principal_id, handle) VALUES (?, ?)`,
			principalID, handle); err != nil {
			return nil, fmt.Errorf("save the passkey handle: %w", err)
		}
	case err != nil:
		return nil, err
	case stored != handle:
		return nil, Conflict("another passkey was being added at the same time; try again")
	}

	transports, err := json.Marshal(orEmptyStrings(p.Transports))
	if err != nil {
		return nil, err
	}
	p.ID = ids.New(ids.Passkey)
	p.PrincipalID = principalID
	p.CreatedAt = s.Now().UTC().Truncate(time.Second)
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO passkeys (id, principal_id, credential_id, public_key, algorithm,
		                       attestation_type, transports, aaguid, sign_count,
		                       backup_eligible, backup_state, user_verified, label, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
		p.ID, principalID, p.CredentialID, p.PublicKey, p.Algorithm, p.AttestationType,
		string(transports), p.AAGUID, int64(p.SignCount),
		p.BackupEligible, p.BackupState, p.UserVerified, unix(p.CreatedAt)); err != nil {
		if isUnique(err) {
			return nil, Conflict("that passkey is already enrolled")
		}
		return nil, fmt.Errorf("save the passkey: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	p.Label = ""
	return &p, nil
}

// RenamePasskey names one of an account's passkeys. Empty takes the name away, and the account
// page goes back to calling it after its provider.
func (s *Store) RenamePasskey(ctx context.Context, principalID, id, label string) (*Passkey, error) {
	label = strings.TrimSpace(label)
	if len([]rune(label)) > MaxPasskeyLabel {
		return nil, Invalid("a passkey's name can be at most %d characters", MaxPasskeyLabel)
	}
	for _, r := range label {
		if r < ' ' || r == 0x7f {
			return nil, Invalid("a passkey's name cannot contain control characters")
		}
	}
	res, err := s.main.ExecContext(ctx,
		`UPDATE passkeys SET label = ? WHERE id = ? AND principal_id = ?`, label, id, principalID)
	if err != nil {
		return nil, err
	}
	if err := expectOne(res, NotFound("no passkey %s", id)); err != nil {
		return nil, err
	}
	return scanPasskey(s.main.QueryRowContext(ctx,
		`SELECT `+passkeyColumns+` FROM passkeys WHERE id = ?`, id))
}

// RemovePasskey takes one of an account's passkeys away. Somebody else's is not found, the same
// answer as one that never existed.
func (s *Store) RemovePasskey(ctx context.Context, principalID, id string) error {
	res, err := s.main.ExecContext(ctx,
		`DELETE FROM passkeys WHERE id = ? AND principal_id = ?`, id, principalID)
	if err != nil {
		return err
	}
	return expectOne(res, NotFound("no passkey %s", id))
}

// RecordPasskeyUse notes a sign-in with a credential: its counter, whether it is synced now,
// and when.
func (s *Store) RecordPasskeyUse(ctx context.Context, credentialID string, signCount uint32, backupState bool) error {
	res, err := s.main.ExecContext(ctx,
		`UPDATE passkeys SET sign_count = ?, backup_state = ?, last_used_at = ? WHERE credential_id = ?`,
		int64(signCount), backupState, unix(s.Now()), credentialID)
	if err != nil {
		return err
	}
	return expectOne(res, NotFound("no passkey with that credential"))
}

const passkeyColumns = `id, principal_id, credential_id, public_key, algorithm, attestation_type,
	transports, aaguid, sign_count, backup_eligible, backup_state, user_verified, label,
	created_at, last_used_at`

func scanPasskey(row interface{ Scan(...any) error }) (*Passkey, error) {
	var (
		p          Passkey
		transports string
		signCount  int64
		created    int64
		used       sql.NullInt64
	)
	if err := row.Scan(&p.ID, &p.PrincipalID, &p.CredentialID, &p.PublicKey, &p.Algorithm,
		&p.AttestationType, &transports, &p.AAGUID, &signCount, &p.BackupEligible,
		&p.BackupState, &p.UserVerified, &p.Label, &created, &used); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, NotFound("no such passkey")
		}
		return nil, err
	}
	if err := json.Unmarshal([]byte(transports), &p.Transports); err != nil {
		return nil, fmt.Errorf("read passkey %s's transports: %w", p.ID, err)
	}
	p.SignCount = uint32(signCount)
	p.CreatedAt = time.Unix(created, 0).UTC()
	p.LastUsedAt = timeFrom(used)
	return &p, nil
}

func orEmptyStrings(list []string) []string {
	if list == nil {
		return []string{}
	}
	return list
}
