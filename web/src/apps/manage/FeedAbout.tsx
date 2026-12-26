import { useState } from "react";

import { EyeIcon } from "@app/components/icons/EyeIcon";
import { plainly } from "@app/lib/plainly";

import { PreviewDialog } from "@app/apps/manage/PreviewDialog";

/**
 * What a feed is, under its name, in any list that asks somebody to choose between feeds.
 *
 * A name does not say. "The Design Blog", "Unsung" and "Blueprint" are three rows out of
 * fifty, and somebody who cannot place one has to abandon the dialog they are in, find it in
 * their feeds and come back. So wherever feeds are picked by name, this goes with the name: a
 * link to the site, and why it is followed where somebody wrote that down. `FeedPreview`
 * beside it shows what it has been publishing, for the many with no note.
 *
 * Never inside the `<label>` of a tick box. A link there is a link that is also part of the
 * box's name, and on a list this long that is what a screen reader reads out for every row.
 */
export function FeedAbout({
  feedURL,
  siteURL,
  note,
  className = "",
}: {
  feedURL: string;
  /** Empty for a feed that names no site, and then its own address is shown and not linked. */
  siteURL: string;
  note?: string;
  className?: string;
}) {
  return (
    <span className={`block min-w-0 ${className}`}>
      {siteURL ? (
        <a
          href={siteURL}
          target="_blank"
          rel="noopener noreferrer"
          title={siteURL}
          className="block truncate text-xs text-ink-faint hover:text-ink-muted
            hover:underline hover:decoration-dotted hover:underline-offset-2"
        >
          {plainly(siteURL)}
        </a>
      ) : (
        <span className="block truncate text-xs text-ink-faint">
          {plainly(feedURL)}
        </span>
      )}
      {note ? (
        <span className="mt-0.5 block font-serif text-xs leading-snug text-ink-muted">
          {note}
        </span>
      ) : null}
    </span>
  );
}

/** What a feed has published lately, over whatever dialog asked about it. */
export function FeedPreview({
  title,
  feedURL,
}: {
  title: string;
  feedURL: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Preview ${title}`}
        title={`Preview ${title}`}
        className="shrink-0 p-0.5 text-base text-ink-faint hover:text-ink"
      >
        <EyeIcon />
      </button>
      {open ? (
        <PreviewDialog
          feed={{ title, feed_url: feedURL }}
          open
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** One feed to tick: its name, what it is, and the tags it is filed under. */
export function FeedChoice({
  title,
  feedURL,
  siteURL,
  note,
  tags,
  checked,
  onChange,
}: {
  title: string;
  feedURL: string;
  siteURL: string;
  note?: string;
  /** Already spelled out, or empty. */
  tags: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const name = title || plainly(feedURL);
  return (
    <li className="flex items-start gap-3 border-b border-rule px-3 py-2 text-sm last:border-b-0">
      <div className="min-w-0 flex-1">
        <label className="flex cursor-pointer items-start gap-2">
          {/* Sized here, because what is under the name is indented past it by a fixed
              amount: 16 for the box and 8 of gap is the pl-6 below. */}
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => onChange(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
          />
          <span className="min-w-0 wrap-anywhere text-ink">{name}</span>
        </label>
        <FeedAbout
          feedURL={feedURL}
          siteURL={siteURL}
          note={note}
          className="pl-6"
        />
      </div>
      {tags ? (
        <span className="max-w-[35%] pt-0.5 text-right text-xs text-ink-faint">
          {tags}
        </span>
      ) : null}
      <FeedPreview title={name} feedURL={feedURL} />
    </li>
  );
}
