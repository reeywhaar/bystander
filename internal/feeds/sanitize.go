package feeds

import (
	"net/url"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/net/html"
)

// MaxSummaryRunes is the most of a summary that is kept.
//
// A card on a front page shows a standfirst, not an article. Truncating here rather than
// in the interface means the bytes are never stored, never sent, and never have to be
// re-truncated by every renderer that meets them.
//
// A ceiling, not the place the cut is made. A summary that runs past it ends on the last
// whole sentence before it, or the last whole word when no sentence is near enough — see
// [shorten]. Cutting at exactly this many characters stopped wherever the count ran out:
// "liquefied na…", and the Guardian's own "Continue reading…" link cut down to "Cont…".
const MaxSummaryRunes = 500

// blocks are the allowed tags that bound a unit of prose. Whatever comes before one opens or
// closes is a whole paragraph or a whole item of a list, which is as good a place to stop as
// the end of a sentence, whether or not the publisher put a full stop there.
var blocks = map[string]bool{"p": true, "ul": true, "ol": true, "li": true, "blockquote": true}

// stop is a place a summary could end: how much of the output to keep, the tags open there,
// which are closed after it, and how much prose it keeps.
type stop struct {
	at    int
	open  []string
	runes int
}

// allowed is the entire set of tags a summary may contain.
//
// Small on purpose. These are the tags that make a paragraph of prose readable; everything
// else a publisher puts in a description — tables, headings, figures, their own styling —
// is either noise in a card or a way to break the layout.
var allowed = map[string]bool{
	"p": true, "br": true, "em": true, "i": true, "strong": true, "b": true,
	"a": true, "ul": true, "ol": true, "li": true, "blockquote": true, "code": true,
}

// void tags have no closing tag and must not be pushed onto the stack.
var void = map[string]bool{"br": true}

// dropped tags take their contents with them. Everything else that is not allowed is
// unwrapped — the tag goes, the words inside it stay — because a publisher wrapping a
// paragraph in a div should not cost the paragraph.
var dropped = map[string]bool{
	"script": true, "style": true, "iframe": true, "object": true, "embed": true,
	"noscript": true, "template": true, "svg": true, "math": true, "form": true,
}

// Sanitize turns a publisher's HTML into something safe to render.
//
// This runs at ingest, once, and what it produces is what goes in the database — so every
// reader of that table gets the safe form by construction, and a bug in a renderer cannot
// become an injection. Nothing downstream sanitizes again: a second sanitizer is a second
// thing to be wrong.
//
// base is the feed's own URL, used to resolve relative links. An unresolvable or
// non-http(s) href is dropped rather than kept, which takes javascript: with it.
func Sanitize(raw, base string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	baseURL, _ := url.Parse(base)

	var (
		out   strings.Builder
		open  []string
		runes int
		skip  string // the tag whose contents are being discarded
		depth int

		// The last places the summary could end on a whole sentence and on a whole word.
		sentence, word stop
		// The last few characters of prose written, which say whether a break ends a
		// sentence. Kept across tags, because "workers.</em> Next" ends one as well.
		tail []rune
	)

	// mark notes that the summary could end here, before whatever is about to be written.
	// whole says this is the edge of a paragraph or a list item.
	mark := func(whole bool) {
		if runes == 0 {
			return
		}
		here := stop{at: out.Len(), open: slices.Clone(open), runes: runes}
		word = here
		if whole || endsSentence(tail) {
			sentence = here
		}
	}

	tokenizer := html.NewTokenizer(strings.NewReader(raw))
	for {
		switch tokenizer.Next() {
		case html.ErrorToken:
			return finish(out.String(), open)

		case html.TextToken:
			if skip != "" {
				continue
			}
			for _, r := range string(tokenizer.Text()) {
				space := unicode.IsSpace(r)
				// A run of whitespace shows as one space, so it counts as one. The newlines
				// and indentation between a publisher's tags are not prose, and counted one
				// by one they spent the room before any of it was reached.
				again := space && endsInSpace(tail)
				if space && !again {
					mark(false)
				}
				if runes >= MaxSummaryRunes {
					// Space past the end cuts nothing yet: the summary may be over, and a
					// word that ended exactly on the limit is whole.
					if space {
						tail = trail(tail, r)
						continue
					}
					return shorten(out.String(), open, sentence, word)
				}
				out.WriteString(html.EscapeString(string(r)))
				tail = trail(tail, r)
				if !again {
					runes++
				}
			}

		case html.StartTagToken, html.SelfClosingTagToken:
			name, hasAttr := tokenizer.TagName()
			tag := string(name)

			if skip != "" {
				if tag == skip {
					depth++
				}
				continue
			}
			if dropped[tag] {
				skip, depth = tag, 1
				continue
			}
			if !allowed[tag] {
				continue // unwrap: drop the tag, keep what is inside it
			}

			// A new paragraph or item means the one before it is whole. A line break is a
			// break between words, and a sentence's end if one came before it.
			if blocks[tag] || tag == "br" {
				mark(blocks[tag])
				tail = trail(tail, '\n')
			}

			out.WriteString("<" + tag)
			if tag == "a" && hasAttr {
				if href := resolveHref(tokenizer, baseURL); href != "" {
					// rel is not decoration: these links point at strangers' sites, and
					// noopener is what stops the page they open reaching back.
					out.WriteString(` href="` + html.EscapeString(href) + `" rel="noopener noreferrer" target="_blank"`)
				}
			}
			out.WriteString(">")

			if !void[tag] {
				open = append(open, tag)
			}

		case html.EndTagToken:
			name, _ := tokenizer.TagName()
			tag := string(name)

			if skip != "" {
				if tag == skip {
					depth--
					if depth == 0 {
						skip = ""
					}
				}
				continue
			}
			// Close only if it matches what is actually open. A publisher's stray </div>
			// or mismatched </b> must not close a tag this function opened.
			if n := len(open); n > 0 && open[n-1] == tag {
				if blocks[tag] {
					mark(true)
					tail = trail(tail, '\n')
				}
				out.WriteString("</" + tag + ">")
				open = open[:n-1]
			}
		}
	}
}

// shorten ends a summary that has run past [MaxSummaryRunes], given everything written so
// far, what is open at its end, and the last places it could stop.
//
// On the last whole sentence, when that keeps at least half of what fits: a standfirst that
// ends on a full stop reads as finished, and needs no mark to say there was more — the
// headline above it is the way to the rest. A sentence further back than that would throw
// away most of the room for the sake of a full stop, so then it ends on the last whole word
// and says it was cut. And at the limit itself only when there is no space in five hundred
// characters to cut at, which is not prose.
func shorten(out string, open []string, sentence, word stop) string {
	switch {
	case sentence.runes*2 >= MaxSummaryRunes:
		return finish(strings.TrimRightFunc(out[:sentence.at], unicode.IsSpace), sentence.open)
	case word.runes > 0:
		return finish(strings.TrimRightFunc(out[:word.at], unicode.IsSpace)+"…", word.open)
	default:
		return finish(out+"…", open)
	}
}

// finish closes whatever is still open, innermost first, so the result is balanced however
// the input ended or wherever truncation landed.
func finish(out string, open []string) string {
	var b strings.Builder
	b.WriteString(out)
	for i := len(open) - 1; i >= 0; i-- {
		b.WriteString("</" + open[i] + ">")
	}
	return strings.TrimSpace(b.String())
}

// tailLength is how much of the prose [endsSentence] looks back over: enough for a closing
// quote after a full stop, and for the "U.S." it has to tell apart from one.
const tailLength = 8

func trail(tail []rune, r rune) []rune {
	tail = append(tail, r)
	if len(tail) > tailLength {
		tail = tail[len(tail)-tailLength:]
	}
	return tail
}

func endsInSpace(tail []rune) bool {
	return len(tail) > 0 && unicode.IsSpace(tail[len(tail)-1])
}

// endsSentence says whether the prose so far ends a sentence: a full stop, a question mark
// or an exclamation mark, with any closing quotes or brackets after it.
//
// A full stop is not always one. Not the last of an ellipsis, which trails off rather than
// ends; not the last of "U.S."; and not a capital's on its own, which is an initial — "J. K.
// Rowling" is one sentence. "Mr." still passes for an end, and costs at worst a summary that
// stops on a name.
func endsSentence(tail []rune) bool {
	i := len(tail) - 1
	for i >= 0 && unicode.IsSpace(tail[i]) {
		i--
	}
	for i >= 0 && strings.ContainsRune(`"'”’»)]`, tail[i]) {
		i--
	}
	if i < 0 {
		return false
	}
	switch tail[i] {
	case '!', '?':
		return true
	case '.':
		if i >= 1 && tail[i-1] == '.' {
			return false
		}
		if i >= 2 && tail[i-2] == '.' {
			return false
		}
		if i >= 1 && unicode.IsUpper(tail[i-1]) && (i == 1 || !unicode.IsLetter(tail[i-2])) {
			return false
		}
		return true
	}
	return false
}

// resolveHref returns an absolute http(s) or mailto href, or "".
func resolveHref(tokenizer *html.Tokenizer, base *url.URL) string {
	for {
		key, value, more := tokenizer.TagAttr()
		if string(key) == "href" {
			return safeURL(string(value), base)
		}
		if !more {
			return ""
		}
	}
}

// safeURL resolves a link and refuses every scheme that is not a link to a page.
//
// An allowlist rather than a javascript: blocklist: data:, vbscript: and whatever comes
// next are all refused by not being on it.
func safeURL(raw string, base *url.URL) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	if base != nil {
		u = base.ResolveReference(u)
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https", "mailto":
		return u.String()
	default:
		return ""
	}
}

// Text strips a fragment of HTML to plain words, for the places a summary has to be
// compared or measured rather than rendered.
func Text(raw string) string {
	tokenizer := html.NewTokenizer(strings.NewReader(raw))
	var out strings.Builder
	for {
		switch tokenizer.Next() {
		case html.ErrorToken:
			return strings.Join(strings.Fields(out.String()), " ")
		case html.TextToken:
			out.Write(tokenizer.Text())
			out.WriteByte(' ')
		}
	}
}
