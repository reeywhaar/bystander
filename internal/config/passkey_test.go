package config

import (
	"net/url"
	"testing"
)

func TestPasskeysFollowThePublicURL(t *testing.T) {
	for _, c := range []struct {
		public       string
		origin, rpid string // empty: off
	}{
		{"https://read.example.com", "https://read.example.com", "read.example.com"},
		{"https://read.example.com:443/news", "https://read.example.com", "read.example.com"},
		{"https://read.example.com:8443", "https://read.example.com:8443", "read.example.com"},
		{"http://localhost:5173", "http://localhost:5173", "localhost"},
		{"http://bystander.localhost:3004", "http://bystander.localhost:3004", "bystander.localhost"},
		{"http://read.example.com", "", ""},
		{"https://192.168.1.4", "", ""},
		{"https://[::1]:8443", "", ""},
	} {
		u, err := url.Parse(c.public)
		if err != nil {
			t.Fatal(err)
		}
		got, why := passkeyFor(u)
		if c.origin == "" {
			if got != nil || why == "" {
				t.Errorf("%s: passkeys = %+v, %q; want off, with a reason", c.public, got, why)
			}
			continue
		}
		if got == nil || got.Origin != c.origin || got.RPID != c.rpid {
			t.Errorf("%s: passkeys = %+v (%q), want origin %s and rp id %s", c.public, got, why, c.origin, c.rpid)
		}
	}
}
