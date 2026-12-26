import { useMemo } from "react";

import type { StarterFeed, Subscription, Tag } from "@app/api/types";
import { Button } from "@app/components/ui/Button";
import { tagPath } from "@app/lib/tags";
import { useFeeds, useStarterFeeds, useTags } from "@app/queries/hooks";

/**
 * What can be offered to a new account: every feed the administrator follows, filed as they
 * file it, and anything in the basic set they do not follow — put there by another
 * administrator, or by this one before they unfollowed it.
 *
 * One list for both the basic set and an invitation, so the two choose from the same thing.
 * A feed in both is taken as the administrator follows it today, tags and title, because that
 * is the list they are looking at.
 */
export function useStarterChoices() {
  const feeds = useFeeds();
  const tags = useTags();
  const basic = useStarterFeeds();

  const choices = useMemo(() => {
    if (!feeds.data || !tags.data || !basic.data) return undefined;
    const byURL = new Map<string, StarterFeed>();
    for (const sub of feeds.data) {
      byURL.set(sub.url, fromSubscription(sub, tags.data));
    }
    for (const feed of basic.data) {
      if (!byURL.has(feed.feed_url)) byURL.set(feed.feed_url, feed);
    }
    return [...byURL.values()].sort((a, b) =>
      (a.title || a.feed_url).localeCompare(b.title || b.feed_url, undefined, {
        sensitivity: "base",
      }),
    );
  }, [feeds.data, tags.data, basic.data]);

  return {
    choices,
    basic: basic.data,
    error: feeds.error ?? tags.error ?? basic.error ?? null,
  };
}

function fromSubscription(sub: Subscription, tags: Tag[]): StarterFeed {
  return {
    feed_url: sub.url,
    title: sub.title,
    site_url: sub.site_url,
    tag_paths: sub.tag_ids
      .map((id) => tagPath(tags, id))
      .filter((path) => path.length > 0),
  };
}

/**
 * A list of feeds to tick, with All and None, and the tags each will be filed under.
 *
 * No height of its own: it sits in a dialog whose body scrolls, and a second scroller inside
 * that one is two boxes taking turns with one gesture.
 */
export function StarterChecklist({
  feeds,
  chosen,
  onChange,
  label,
}: {
  feeds: StarterFeed[];
  /** The chosen feeds, by address. */
  chosen: Set<string>;
  onChange: (next: Set<string>) => void;
  /** What the list is for, read out before it. */
  label: string;
}) {
  const count = feeds.filter((feed) => chosen.has(feed.feed_url)).length;

  if (feeds.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        You follow no feeds yet, so there is nothing here to offer. Follow some,
        and they will be listed here.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() => onChange(new Set(feeds.map((feed) => feed.feed_url)))}
          disabled={count === feeds.length}
        >
          All
        </Button>
        <Button onClick={() => onChange(new Set())} disabled={count === 0}>
          None
        </Button>
        <span className="ml-auto text-xs text-ink-faint">
          {count} of {feeds.length}
        </span>
      </div>
      <ul aria-label={label} className="rounded-md border border-rule">
        {feeds.map((feed) => (
          <li
            key={feed.feed_url}
            className="border-b border-rule last:border-b-0"
          >
            <label className="flex cursor-pointer items-baseline gap-2 px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={chosen.has(feed.feed_url)}
                onChange={(event) => {
                  const next = new Set(chosen);
                  if (event.target.checked) next.add(feed.feed_url);
                  else next.delete(feed.feed_url);
                  onChange(next);
                }}
              />
              <span className="min-w-0 wrap-anywhere text-ink">
                {feed.title || feed.feed_url}
              </span>
              {feed.tag_paths.length > 0 ? (
                <span className="ml-auto shrink-0 text-xs text-ink-faint">
                  {feed.tag_paths.map((path) => path.join(" / ")).join(", ")}
                </span>
              ) : null}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The chosen feeds, in the list's order — what gets sent. */
export function chosenFeeds(
  feeds: StarterFeed[],
  chosen: Set<string>,
): StarterFeed[] {
  return feeds.filter((feed) => chosen.has(feed.feed_url));
}
