/**
 * The shapes this API answers with.
 *
 * Written by hand against `internal/api`, and `snake_case` because that is what arrives —
 * the server's field names are its Go struct tags and its SQL columns, and renaming them
 * here would mean a field called one thing in the network tab and another in the code.
 */

export type Role = "admin" | "user";

/** How much of the page's sixteen tracks an article takes. See internal/store/editions.go. */
export type Slot =
  "lead" | "wide" | "feature" | "narrow" | "standard" | "brief";

export interface Me {
  id: string;
  username: string;
  role: Role;
  created_at: number;
}

/**
 * Your own account, as only you see it.
 *
 * Separate from [Me], which every island fetches on load and which stays small: a name, a
 * role, and whether to show the admin link. What an account *is* belongs to the one page
 * that shows it.
 */
/**
 * One live sign-in, as the person who made it sees it.
 *
 * Everything here is descriptive and nothing decides anything, which is what makes it
 * acceptable to show an address a proxy reported and a name a browser chose for itself: the
 * question this answers is "do I recognise this", and a person is a better judge of that
 * than any check would be.
 */
export interface Session {
  id: string;
  /**
   * Whether this is the session reading it — the one "sign out everywhere else" keeps, and
   * the one whose revoke button says something different.
   */
  current: boolean;
  /** When this sign-in happened, in seconds. */
  created_at: number;
  /**
   * When it was last seen, in seconds — to within an hour.
   *
   * The server records this on a throttle, so that a polling interface does not rewrite
   * the row on every request. An hour of vagueness on a window measured in days.
   */
  last_access: number;
  /** When it lapses on its own if nothing uses it again, in seconds. */
  expires_at: number;
  /** Where it was last used from, or empty for a session older than this being recorded. */
  ip: string;
  /** The browser's own description of itself, verbatim. */
  user_agent: string;
  /** A summary of that: a browser and a platform, or empty when it is not a familiar one. */
  device: string;
}

/** What came of asking for an account to be erased. */
export interface ScheduledDeletion {
  /** When the request was made, and when it takes effect. Seconds. */
  deleted_at: number;
  purge_at: number;
  /**
   * Whether a note went to the recovery address.
   *
   * Reported rather than assumed. The message is the safety net for the case this most
   * needs one — somebody else pressing it through a session they should not have — and an
   * account with no address on file has no safety net. The interface says which of the two
   * happened instead of implying the better one.
   */
  notified: boolean;
}

export interface Account {
  username: string;
  role: Role;
  created_at: number;
  /**
   * The name this account's published pages live under, or empty.
   *
   * Its own name and not the username, which is a credential half the world reuses:
   * publishing a page should not oblige anybody to announce theirs.
   */
  public_name: string;
  /**
   * When a request to erase this account was withdrawn, or 0.
   *
   * Only while it is recent — the server decides what recent means, so there is one
   * definition rather than two that can drift. A deletion is called off by signing in
   * rather than by pressing anything, which means it is called off silently, and somebody
   * who asked, forgot, and signed in a fortnight later is owed the news.
   */
  deletion_cancelled_at: number;
  /**
   * Whether this account is the only administrator left.
   *
   * The one account that cannot be deleted: there is no recovery from an instance with no
   * administrator that does not involve a shell on the host. Said plainly rather than left
   * to be discovered by typing a password into a danger button and being refused.
   */
  last_admin: boolean;
  /** An address this account has *proved* it can read, or empty. */
  recovery_email: string;
  /**
   * An address partway through being proved, or empty.
   *
   * So a page reopened mid-flow says which address it is waiting on rather than starting
   * somebody over on a code they are already holding.
   */
  recovery_pending: string;
  /**
   * Whether this instance publishes pages at all.
   *
   * Here for the same reason `mail_configured` is: a screen offering somebody a public name
   * on an instance that will never serve a public page is offering a thing that does not
   * exist. So the whole section is hidden rather than shown and refused.
   */
  public_pages: boolean;
  /**
   * Whether a published page may ask to be indexed here.
   *
   * The administrator's answer, and the interface does not argue with it: where this is false
   * the choice is absent from the publish dialog rather than shown and refused.
   */
  public_indexing: boolean;
  /**
   * Whether a relay is configured at all.
   *
   * A recovery address is worth nothing without one, and a page that invited somebody to
   * add an address while quietly being unable to send to it would be making a promise the
   * instance cannot keep.
   */
  mail_configured: boolean;
}

/** A link that hands somebody a list of feeds. */
export interface ShareLink {
  /** The whole URL. It is about to leave this browser, so a path would be no use. */
  url: string;
  count: number;
  expires_at: number;
}

/** What a shared link holds, once opened. */
export interface SharedList {
  /** Who made it. A list of feeds is a recommendation, and one with no name on it is a
   *  list of URLs. */
  from: string;
  expires_at: number;
  /** The same shape a pasted file produces, so the same picker reads it. */
  feeds: PlannedFeed[];
}

/** What an invitation link is, before anybody types a password into it. */
export interface Invite {
  role: Role;
  expires_at: number;
  usable: boolean;
  accepted: boolean;
  expired: boolean;
  /**
   * The address this invitation was sent to, or empty for one handed over.
   *
   * It becomes the account's recovery address on acceptance, so the person about to accept is
   * told what their account is being attached to.
   */
  email: string;
}

/** What a recovery link is, before anybody types a password into it. */
export interface Recovery {
  /**
   * Whose account this opens.
   *
   * Shown to whoever holds the token, who could take the account with it, so it gives up
   * nothing — and it is the one thing that makes the page checkable: a name you do not
   * recognise means the link was not meant for you.
   */
  username: string;
  expires_at: number;
  usable: boolean;
  used: boolean;
  /** Another link for the same account was used while this one was outstanding. */
  voided: boolean;
  expired: boolean;
}

/** A recovery link an administrator just minted. The URL is readable here and nowhere else. */
export interface RecoveryLink {
  url: string;
  expires_at: number;
  /** Whose account it opens, echoed back so the dialog can say so beside the link. */
  username: string;
}

/** What a stranger at the front door is allowed to know about this instance. */
export interface PublicInstance {
  /**
   * Whether somebody who has forgotten their password can be mailed a link — which is to
   * say, whether a relay is configured. Where this is false the login form offers nothing,
   * and being locked out means asking whoever runs the instance.
   */
  recovery: boolean;
  /**
   * Whether this instance takes passkeys, which is whether its address is one a browser
   * allows them at: https, or localhost. The sign-in form offers one only where it is true.
   */
  passkeys: boolean;
}

/**
 * One of your passkeys, as the account page shows it. Nothing here is the credential itself —
 * no id of the authenticator's, no key.
 */
export interface Passkey {
  id: string;
  /** Empty until somebody names it; the page calls an unnamed one after its provider. */
  label: string;
  algorithm: string;
  /**
   * The keychain it lives in — "Apple Passwords", "Bitwarden" — and where to draw its logo.
   * Absent where the authenticator kept its identity to itself, which security keys usually
   * do. `logo_dark` only for the providers with a second picture for dark mode.
   */
  provider?: string;
  logo?: string;
  logo_dark?: string;
  /** Kept in a keychain that follows you between devices, rather than on one device. */
  synced: boolean;
  created_at: number;
  last_used_at: number | null;
}

/**
 * The WebAuthn option objects, as the server sends them.
 *
 * Every buffer is base64url here and a BufferSource in the browser's own types, which is the
 * whole reason these are not the DOM's interfaces. Only the fields that need decoding are
 * named; the rest pass through untouched. See lib/webauthn.ts.
 */
export interface CredentialDescriptorJSON {
  id: string;
  type: string;
  transports?: string[];
}

export interface CredentialCreationOptionsJSON {
  challenge: string;
  user: { id: string; name: string; displayName: string };
  excludeCredentials?: CredentialDescriptorJSON[];
  [key: string]: unknown;
}

export interface CredentialRequestOptionsJSON {
  challenge: string;
  allowCredentials?: CredentialDescriptorJSON[];
  [key: string]: unknown;
}

export interface FeedStub {
  id: string;
  title: string;
  site_url: string;
  /**
   * How to act on the feed behind a card — the subscription's id, not the feed's, because
   * that is what every endpoint that changes a feed is keyed on.
   *
   * Empty where there is nothing to act on: an article whose subscription went while the page
   * was live, and every article on somebody else's published page.
   */
  subscription_id: string;
  /** How often this feed is drawn, so showing more or less of it can be said in words. */
  priority: number;
}

export interface Article {
  id: string;
  rank: number;
  slot: Slot;
  read_at: number | null;
  /** When whoever is looking kept this for later, or null. Theirs, like `read_at`. */
  saved_at: number | null;
  title: string;
  link: string;
  author: string;
  /** Sanitized on the server, at ingest. Never sanitized again here — see the reader. */
  summary: string;
  image_url: string;
  /** The picture's real size, or zero when nothing has measured it yet — see internal/jobs. */
  image_width: number;
  image_height: number;
  published_at: number;
  feed: FeedStub;
}

export interface Edition {
  id: string;
  generated_at: number;
  next_edition_at: number;
  size: number;
  items: Article[];
}

/** A feed as its follower sees it: what they chose, plus what the fetcher learned. */
/** A subscription list, ready to be copied or saved. */
export interface Export {
  opml: string;
  filename: string;
  count: number;
}

/** One tag on a feed in a pasted list, and which of yours it matched. */
export interface PlannedTag {
  path: string[];
  /** The path rendered for reading: "News / World". */
  name: string;
  /**
   * The tag you already have that this path names, or empty when you have none.
   *
   * The id rather than a flag, because the dialog offers every tag you own under every
   * feed and has to know which of them to tick. Working that out in the browser would be a
   * second implementation of path matching, with its own opinion about case and about the
   * escaping.
   */
  tag_id: string;
}

/** One feed in a pasted list, as it would land here. */
export interface PlannedFeed {
  title: string;
  feed_url: string;
  site_url: string;
  priority: number;
  /** How far back the list says this feed is worth reading, in seconds. */
  reach: number;
  already_subscribed: boolean;
  tags: PlannedTag[];
}

export interface ImportPlan {
  feeds: PlannedFeed[];
}

/** What the interface decided to keep. Unticking something is not sending it. */
export interface ImportSelection {
  feed_url: string;
  title: string;
  site_url: string;
  priority: number;
  /** Seconds. Carried back so a list's reaches arrive with its feeds. */
  reach: number;
  tag_paths: string[][];
}

export interface ImportResult {
  added: number;
  skipped: number;
  failed: { feed_url: string; error: string }[];
  tags_created: string[];
}

/**
 * Something already read, as remembered after its page is gone.
 *
 * Not an article on a page: it has no slot and no rank, because it is not on one.
 *
 * Kept for as long as its feed is followed, rather than for a month. The record has a second
 * job beyond this list — an article already read is never offered to any of your pages as new
 * again — and that job has no expiry. Unfollow the feed and everything read there goes with
 * it, because the reason to keep it went with it.
 */
export interface ReadArticle {
  item_id: string;
  title: string;
  link: string;
  published_at: number;
  read_at: number;
  /** Empty `id` once the feed is no longer followed — the title survives, the source does not. */
  feed: FeedStub;
}

export interface Subscription {
  id: string;
  /** The feed itself, which is what a page's feed filter names. */
  feed_id: string;
  url: string;
  site_url: string;
  /** What to call it here: the override if there is one, the publisher's otherwise. */
  title: string;
  /** What the publisher calls it, always — so a rename can show what it overrides. */
  feed_title: string;
  title_override: string;
  /**
   * Why this feed is followed, in the follower's own words — not the publisher's description
   * of itself. Empty for almost every feed, which is what makes the ones that have it worth
   * reading.
   */
  note: string;
  priority: number;
  tag_ids: string[];
  /** Seconds. How old an article from this feed may be and still appear; 0 is no limit. */
  article_window: number;
  created_at: number;
  last_success_at: number | null;
  /** What the server answered with, or 0 when the request never reached one. */
  last_status: number;
  last_error: string;
  /** What the server said when it refused, bounded. Empty when nothing answered. */
  last_error_body: string;
  failure_count: number;
}

export interface Tag {
  id: string;
  name: string;
  parent_id: string | null;
  priority: number;
  created_at: number;
}

/**
 * One front page: what it is called, where it lives, and what it draws from.
 *
 * Everybody has at least one — the main page, served at `/`, whose name and address are fixed
 * and which cannot be removed. The rest live at `/f/:slug`.
 */
export interface Page {
  id: string;
  name: string;
  /** Empty for the main page, which is at `/` rather than at `/f/:slug`. */
  slug: string;
  is_main: boolean;
  /**
   * The page of saved articles, made by the first save. It draws from what was saved rather
   * than from feeds, so it has no filter and no window.
   */
  is_saved: boolean;

  /** Seconds. One of the four in `EDITION_INTERVALS`. */
  edition_interval: number;
  edition_size: number;
  next_edition_at: number;
  /** Seconds; zero is no limit. One of `ARTICLE_WINDOWS`. */
  max_article_age: number;

  /**
   * What this page does with each tag and each feed it has an opinion about. Anything on
   * neither side it has no opinion about, which is the ordinary case.
   *
   * The tags are a funnel: any `include_tag_ids` holds the page to subscriptions carrying one
   * of them, and `exclude_tag_ids` then drops what it matches. An empty include side means the
   * page was never narrowed this way, not that it is narrowed to nothing.
   *
   * The feeds override the result in both directions: `include_feed_ids` are on the page
   * whatever the tags decided, `exclude_feed_ids` are off it whatever they decided.
   */
  include_tag_ids: string[];
  exclude_tag_ids: string[];
  include_feed_ids: string[];
  exclude_feed_ids: string[];

  /**
   * Where this page lives on the open web, under its owner's public name:
   * `/p/<their name>/<this>`. Kept when a page is taken down, so publishing it again offers
   * the address the links already point at.
   */
  publish_slug: string;
  /** Whether that address answers. */
  published: boolean;
  /** Whether a search engine may keep it, after both the owner and the instance were asked. */
  indexable: boolean;
}

export interface User {
  id: string;
  username: string;
  role: Role;
  created_at: number;
  disabled_at: number | null;
  feed_count: number;
  /**
   * When the account last signed in or used the reader, in seconds, to within an hour; null
   * if it has not been seen since that was recorded.
   */
  last_seen_at: number | null;
}

export interface AdminInvite {
  id: string;
  role: Role;
  created_at: number;
  expires_at: number;
  /** The address it was sent to, or empty for one minted to be handed over. */
  email: string;
  accepted_at: number | null;
  /** Who the invitation became, once accepted. */
  username: string;
  /**
   * Present only in the response that minted a link to hand over, and never readable again.
   *
   * An emailed invitation never carries it, deliberately: accepting one binds that address to
   * the new account as a proved recovery address, and the proof is that the link went to that
   * inbox and nowhere else.
   */
  url?: string;
  /** How many feeds the account it makes will start out following. */
  feed_count: number;
}

/**
 * A feed a newly invited account starts out following: the feed, and the tags to file it under
 * by name, each a path from the top. Names rather than ids, because the account they are for
 * does not exist yet; its tags are made when it is.
 */
export interface StarterFeed {
  feed_url: string;
  title: string;
  site_url: string;
  tag_paths: string[][];
}

/** How a relay's connection is protected. There is no third option on purpose. */
export type SmtpTls = "starttls" | "implicit";

/** The relay as the interface may show it: everything except the password. */
export interface SmtpConfig {
  /** False when nothing has been set up. The rest are then the form's defaults. */
  configured: boolean;
  host: string;
  port: number;
  tls: SmtpTls;
  username: string;
  /** What recipients see in From, which is routinely not the username. */
  from_address: string;
  /** Blank means the server's own default rather than an empty name. */
  sender_name: string;
  updated_at: number;
}

/** The relay as it is written back. The password is the only field that is write-only. */
export interface SmtpForm {
  host: string;
  port: number;
  tls: SmtpTls;
  username: string;
  /** Empty leaves the stored password alone; required only the first time. */
  password: string;
  from_address: string;
  sender_name: string;
}

/**
 * How a relay is spoken to.
 *
 * `proxio` rewrites the request's URL and sends it over the ordinary client; `socks5` leaves
 * the request alone and makes the connection somewhere else. They are different layers, which
 * is why the form asks for different fields.
 */
export type ProxyKind = "proxio" | "socks5";

/** A relay as the interface may show it: everything except the token. */
export interface Proxy {
  id: string;
  kind: ProxyKind;
  /** What to call it in a list. Empty is normal — the address is already a name. */
  label: string;
  /** The endpoint's own address, with no path: the path is the kind's business. */
  url: string;
  /** Empty for kinds that authenticate with a secret alone, which is proxio. */
  username: string;
  /** 0..100, highest tried first. Zero means tried last, not never — `enabled` is never. */
  priority: number;
  /** Off without being forgotten, so a failing relay can be parked rather than deleted. */
  enabled: boolean;
  /** Says a token is stored without saying what it is. */
  has_token: boolean;
  /** How many publishers are currently reached through this relay. */
  routes: number;
  created_at: number;
  updated_at: number;
}

/** A relay as it is written back. The token is the only field that is write-only. */
export interface ProxyForm {
  kind: ProxyKind;
  label: string;
  url: string;
  username: string;
  /** Empty leaves the stored token alone; required only the first time. */
  token: string;
  priority: number;
  enabled: boolean;
}

/** What came of asking a relay to fetch something. */
export interface ProxyTestResult {
  ok: boolean;
  /** What the target answered, when the relay got that far. */
  status?: number;
  /** What was actually fetched, which is this instance's own address when none was given. */
  url?: string;
  /** Why not, and whose fault it was, when it did not. */
  error?: string;
}

/** One article in a feed nobody has subscribed to yet. */
export interface PreviewItem {
  title: string;
  link: string;
  /**
   * The same picture a card would carry, and for some feeds the entire article: a comic's
   * summary is an `<img>` and nothing else, and the sanitizer drops images. Without this a
   * comics feed previews as a list of titles and dates — which is the kind of feed somebody
   * most needs to look at before following.
   */
  image_url: string;
  /**
   * Sanitized on the server, at parse, by the pass every stored summary goes through — an
   * allowlist of a dozen tags with every script and every attribute but a resolved href
   * removed. What is looked at here is what would arrive.
   */
  summary: string;
  published_at: number;
}

/** What a feed has published, for somebody deciding whether to follow it. */
export interface FeedPreview {
  title: string;
  site_url: string;
  feed_url: string;
  /** The most recent first, capped by the server. */
  items: PreviewItem[];
}

/** One reason pictures are unmeasured, and how many. */
export interface ImageFailure {
  /**
   * Empty for pictures nothing has asked about yet — a queue that has not caught up rather
   * than a failure. The others are the categories the measurer records: gone, refused, busy,
   * unreachable, undecodable, empty.
   */
  reason: string;
  count: number;
}

/** One picture behind a reason on the images screen. */
export interface UnmeasuredImage {
  url: string;
  reason: string;
  /** When the queue will ask again, in Unix seconds. Zero means it is already due. */
  retry_at: number;
  /** How many articles are waiting on this one picture. */
  articles: number;
  /** The newest of those articles, because a bare CDN address names no publisher. */
  title: string;
}

/** How the pictures on this instance are getting on. */
export interface ImageTally {
  /** Distinct pictures, because one is measured once however many articles use it. */
  pictures: number;
  measured: number;
  unmeasured: number;
  /** Largest group first: it is the answer more often than not. */
  failures: ImageFailure[];
}

/**
 * Somebody's published page.
 *
 * Whose it is appears in the address and nowhere else: the public name is the only identity
 * its owner chose to expose, and putting a username beside it would expose one they did not.
 *
 * The read marks on it are *yours*, never the owner's — whether they have read something is a
 * fact about them, and publishing a page is not an offer to publish that too. A stranger has
 * none, so every article arrives unmarked.
 */
export interface PublicPage {
  /**
   * The edition's id, which is what every card's appearance is drawn from.
   *
   * The page has to be seeded with it and nothing else, or the same edition renders
   * differently for a stranger than for the person who published it.
   */
  id: string;
  name: string;
  generated_at: number;
  /**
   * Whether whoever asked has an account here.
   *
   * Decides whether a way to mark anything read is offered at all: a control that exists and
   * refuses is worse than one that is not there, and a stranger has no read state to act on.
   */
  signed_in: boolean;
  /** Whether a search engine may keep this, after both the owner and the instance were asked. */
  indexable: boolean;
  items: Article[];
}

/**
 * The answers that belong to the instance rather than to anybody on it.
 *
 * Both off until an administrator says otherwise, and the asymmetry between them is the point:
 * publishing is reversible and indexing is not. Taking a page down is a switch; taking it out
 * of somebody else's search index is a request nobody controls.
 */
export interface InstanceSettings {
  /** Whether anybody here may publish a page. Off takes every published page down. */
  public_pages: boolean;
  /** A ceiling on the per-page choice, not a default for it. */
  public_indexing: boolean;
  /**
   * Whether "/" greets somebody without an account with the page that says what this is.
   *
   * The only one of these that starts as yes: the other two are exposure, and this decides
   * what the front door says.
   */
  landing: boolean;
}
