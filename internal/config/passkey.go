package config

import (
	"fmt"
	"net"
	"net/url"
	"strings"
)

// RPDisplayName is what an authenticator shows in its prompt. Not configurable: a passkey
// manager already shows the domain beside it.
const RPDisplayName = "bystander"

// Passkey is the WebAuthn relying party this instance is.
type Passkey struct {
	// Origin is compared byte for byte against the origin the browser signs into every
	// ceremony, so it is spelled the way a browser spells one: scheme and host, lowercase, a
	// port only when it is not the scheme's own. No path, even when the public URL has one —
	// an origin never does.
	Origin string

	// RPID is the origin's hostname, and is baked into every credential an authenticator
	// stores. Changing the address bystander is reached at therefore orphans every passkey.
	RPID string
}

// passkeyFor derives the relying party from the public URL, or says why there can be none.
//
// Derived rather than configured beside it, for two reasons. The public URL is already the one
// address this instance is told it lives at, and asking for it twice is asking for the two to
// disagree. And a derived RP ID cannot be set wider than the origin it is served from, which is
// the one way such a setting could be dangerously wrong.
//
// Not an error when it cannot be had: passkeys are a second way in beside the password, and an
// instance on plain http behind a private proxy is a legitimate way to run this. Startup says
// why they are off, and the sign-in page simply does not offer them.
func passkeyFor(public *url.URL) (*Passkey, string) {
	host := strings.ToLower(public.Hostname())

	// An RP ID is a domain, and the spec has no notion of an IP one: browsers refuse the
	// ceremony outright, so this would present as passkeys that never work.
	if net.ParseIP(host) != nil {
		return nil, fmt.Sprintf("%s names an IP address, and passkeys need a domain", PublicURLEnv)
	}
	if err := validRPID(host); err != nil {
		return nil, fmt.Sprintf("%s: %v", PublicURLEnv, err)
	}
	// WebAuthn needs a secure context. Browsers make one exception, for localhost, which is
	// what makes trying this on a laptop possible at all.
	if public.Scheme == "http" && !loopback(host) {
		return nil, fmt.Sprintf("%s is plain http, and browsers allow passkeys only over https or on localhost", PublicURLEnv)
	}
	return &Passkey{Origin: origin(public), RPID: host}, ""
}

// origin is how a browser serialises the origin of a URL: no path, and no default port.
func origin(u *url.URL) string {
	host := strings.ToLower(u.Hostname())
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	port := u.Port()
	if port == "" || (u.Scheme == "https" && port == "443") || (u.Scheme == "http" && port == "80") {
		return u.Scheme + "://" + host
	}
	return u.Scheme + "://" + host + ":" + port
}

func loopback(host string) bool {
	return host == "localhost" || strings.HasSuffix(host, ".localhost")
}

// validRPID refuses a hostname a browser would not take as a relying party id.
func validRPID(host string) error {
	if len(host) > 253 {
		return fmt.Errorf("the hostname is longer than 253 bytes")
	}
	if strings.HasPrefix(host, ".") || strings.HasSuffix(host, ".") || strings.Contains(host, "..") {
		return fmt.Errorf("the hostname has an empty label")
	}
	for _, r := range host {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '-', r == '.':
		default:
			// An internationalised domain reaches the browser as punycode, and that is the form
			// it signs, so it is the form the public URL has to be written in.
			return fmt.Errorf("%q cannot be part of a passkey's domain; write an internationalised domain in its punycode form", r)
		}
	}
	return nil
}
