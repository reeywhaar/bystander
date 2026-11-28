import { useEffect, useState } from "react";

import { ApiError } from "@app/api/error";
import type { Page } from "@app/api/types";
import { useArrange } from "@app/apps/manage/arrange";
import { PageDialog } from "@app/apps/manage/PageDialog";
import { PublicNameDialog } from "@app/apps/manage/PublicNameDialog";
import { PublishDialog } from "@app/apps/manage/PublishDialog";
import { Alert } from "@app/components/ui/Alert";
import { Button } from "@app/components/ui/Button";
import { Modal } from "@app/components/ui/Modal";
import { Slider } from "@app/components/ui/Slider";
import { Spinner } from "@app/components/ui/Spinner";
import {
  ARTICLE_WINDOWS,
  EDITION_INTERVALS,
  EDITION_SIZE,
} from "@app/lib/constants";
import { until } from "@app/lib/time";
import {
  useAccount,
  useArrangePages,
  useDeletePage,
  usePages,
  usePublishPage,
  useRegenerate,
  useUpdatePage,
} from "@app/queries/hooks";

/** Where a page is read, which is also how it is addressed everywhere else. */
function addressOf(page: Page): string {
  return page.is_main ? "/" : `/f/${page.slug}`;
}

/**
 * The line where a dragged tab will land, on the edge of the tab it lands beside.
 *
 * Drawn on that tab rather than put between the two, because an element in the row would take
 * room and push the tabs along — the strip moving under the pointer, which is what the line is
 * there instead of. Centred in the gap: the tabs are half a rem apart, so five pixels out.
 *
 * Written out whole, because Tailwind only generates a class it can find spelled in the source.
 */
const DROP = {
  before:
    "before:absolute before:inset-y-0.5 before:-left-[5px] before:w-0.5 before:rounded-full before:bg-accent before:content-['']",
  after:
    "after:absolute after:inset-y-0.5 after:-right-[5px] after:w-0.5 after:rounded-full after:bg-accent after:content-['']",
};

/** A tab in the strip of pages, the one being looked at tinted. */
function tabClasses(selected: boolean): string {
  return `rounded-md px-3 py-1.5 text-sm ${
    selected ? "bg-accent/10 text-accent" : "text-ink-muted hover:text-ink"
  }`;
}

export function PagesPage() {
  const pages = usePages();
  const account = useAccount();
  const remove = useDeletePage();
  const publish = usePublishPage();

  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Page | null>(null);
  const [dialog, setDialog] = useState(false);
  // Publishing asks two questions, and the first one is only asked when it has to be: a
  // public name. Same dialog as the account page's, so the question looks the same wherever
  // it is met.
  const [publishing, setPublishing] = useState<Page | null>(null);
  const [naming, setNaming] = useState<Page | null>(null);
  const [takingDown, setTakingDown] = useState<Page | null>(null);

  const all = pages.data ?? [];
  // The main page until somebody chooses otherwise, and back to it if the chosen one goes.
  const current = all.find((page) => page.id === selected) ?? all[0];

  // Every tab but the main one can be moved. The main page is the page at /, and the first tab
  // is where somebody looks for it — so it is not offered as something to drag.
  const arrangePages = useArrangePages();
  const arrange = useArrange(
    all.filter((page) => !page.is_main).map((page) => page.id),
    (order) => arrangePages.mutate(order),
  );
  const byId = new Map(all.map((page) => [page.id, page]));
  const strip = [
    ...all.filter((page) => page.is_main),
    ...arrange.order.flatMap((id) => byId.get(id) ?? []),
  ];

  useEffect(() => {
    if (current && current.id !== selected) setSelected(current.id);
  }, [current, selected]);

  if (pages.isPending || account.isPending) return <Spinner />;
  if (pages.error) throw pages.error;
  if (account.error) throw account.error;
  if (!account.data) return <Spinner />;
  const me = account.data;
  if (!current) return <Spinner />;

  return (
    <div className="flex flex-col gap-10">
      {/*
        The list of pages, and the one control that acts on the list rather than on a page.
        
        Making a page belongs here, at the end of the pages, and not in the row of buttons
        below — those all act on whichever page is selected, and a New page sitting between
        Edit and Remove reads as another thing you are about to do to this one.
        
        The row is here even when there are no tabs in it, because that is the case where
        somebody most needs the control: one page, and the only thing to do is make a second.
      */}
      <div className="flex flex-wrap items-center gap-2 border-b border-rule pb-3">
        {/* One page is not a set of tabs. Somebody who has never made a second page should
            not have to look at a control for choosing between one thing — the button beside
            this is not a chooser, so it stays. */}
        {all.length > 1 ? (
          <nav
            ref={arrange.strip}
            aria-label="Your front pages"
            className="flex flex-wrap items-center gap-2"
          >
            {strip.map((page) =>
              page.is_main ? (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => setSelected(page.id)}
                  aria-current={page.id === current.id ? "page" : undefined}
                  className={tabClasses(page.id === current.id)}
                >
                  {page.name}
                </button>
              ) : (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => setSelected(page.id)}
                  aria-current={page.id === current.id ? "page" : undefined}
                  aria-describedby="arrange-hint"
                  {...arrange.handle(page.id)}
                  data-drop={
                    arrange.drop?.id === page.id ? arrange.drop.side : undefined
                  }
                  // Not selectable and no callout, because holding a tab is how a finger picks
                  // it up — and the phone's own answer to holding a word is to select it.
                  className={`relative ${tabClasses(page.id === current.id)} select-none [-webkit-touch-callout:none] ${
                    arrange.moving === page.id
                      ? "cursor-grabbing opacity-60 ring-1 ring-rule"
                      : ""
                  } ${
                    arrange.drop?.id === page.id ? DROP[arrange.drop.side] : ""
                  }`}
                >
                  {page.name}
                </button>
              ),
            )}
            {/* For somebody who cannot drag, said where the tab is rather than in a tooltip
                that only a pointer would find. */}
            <span id="arrange-hint" className="sr-only">
              Drag to move it, or press Alt and an arrow key.
            </span>
          </nav>
        ) : null}

        {/*
          Ghost, which is the weight of an unselected tab: a bordered button here would be the
          heaviest thing in a row of quiet ones and would read as the page to be on.
          
          And a plus, because at that weight it is otherwise indistinguishable from a tab —
          every other name in this row is a page you can switch to, and this one is not. The
          mark is the only thing separating "go here" from "make one", and it is cheaper than
          finding out by pressing it.
        */}
        <Button
          variant="ghost"
          onClick={() => {
            setEditing(null);
            setDialog(true);
          }}
        >
          + New page
        </Button>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl text-ink">{current.name}</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Read at{" "}
            <a
              href={addressOf(current)}
              className="text-accent underline underline-offset-2"
            >
              {addressOf(current)}
            </a>
            {" · "}
            {describe(current)}
          </p>

          {/* Said where the page is described rather than inside the dialog that made it,
              because after publishing this is the thing somebody comes back for. */}
          {current.published && me.public_name !== "" ? (
            <p className="mt-1 text-sm text-ink-muted">
              Published at{" "}
              <a
                href={`/p/${me.public_name}/${current.publish_slug}`}
                className="font-mono text-xs text-accent underline underline-offset-2"
              >
                /p/{me.public_name}/{current.publish_slug}
              </a>
              {current.indexable ? " · search engines may index it" : null}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              setEditing(current);
              setDialog(true);
            }}
          >
            Edit
          </Button>
          {/* Only where the instance publishes anything at all. Hidden rather than
              disabled: an administrator has said no, and a button that refuses is still
              advertising a thing that is not on offer. */}
          {me.public_pages ? (
            current.published ? (
              <Button onClick={() => setTakingDown(current)}>Take down</Button>
            ) : (
              <Button
                onClick={() =>
                  me.public_name === ""
                    ? setNaming(current)
                    : setPublishing(current)
                }
              >
                Publish
              </Button>
            )
          ) : null}

          {/* The main page has no Remove, rather than one that refuses. */}
          {current.is_main ? null : (
            <Button
              variant="danger"
              onClick={() => {
                setSelected(null);
                remove.mutate(current.id);
              }}
              disabled={remove.isPending}
            >
              Remove
            </Button>
          )}
        </div>
      </header>

      {remove.error ? <Alert>{remove.error.message}</Alert> : null}
      {arrangePages.error ? <Alert>{arrangePages.error.message}</Alert> : null}

      <PageControls page={current} />

      <PublishDialog
        page={publishing}
        account={me}
        open={publishing !== null}
        onClose={() => setPublishing(null)}
      />

      {/* Asked for a name only when publishing needs one, and then the publish dialog
          follows on. Two steps because they are two questions, and rolling them into one
          form would ask for a name in the middle of a sentence about a page. */}
      <PublicNameDialog
        account={me}
        open={naming !== null}
        onClose={(saved) => {
          const page = naming;
          setNaming(null);
          if (saved && page) setPublishing(page);
        }}
      />

      <Modal
        open={takingDown !== null}
        onClose={() => setTakingDown(null)}
        title={takingDown ? `Take down ${takingDown.name}` : "Take down"}
        footer={
          <>
            <Button onClick={() => setTakingDown(null)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={publish.isPending}
              onClick={() =>
                takingDown &&
                publish.mutate(
                  { id: takingDown.id },
                  { onSuccess: () => setTakingDown(null) },
                )
              }
            >
              {publish.isPending ? "Taking it down…" : "Take it down"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">
          The address stops working straight away. It is remembered, so
          publishing this page again offers the same one — but anybody holding
          the link will find nothing until you do.
        </p>
      </Modal>

      <PageDialog
        page={editing}
        open={dialog}
        onClose={(saved) => {
          setDialog(false);
          if (saved) setSelected(saved.id);
        }}
      />
    </div>
  );
}

/** What a page draws from, in a sentence, for the line under its name. */
function describe(page: Page): string {
  if (page.is_saved) return "what you have saved";
  const parts: string[] = [];
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  // The tags first, because they are the funnel and the feeds are corrections to what comes
  // out of it — which is also the order somebody set them in.
  if (page.include_tag_ids.length > 0)
    parts.push(count(page.include_tag_ids.length, "tag"));
  if (page.exclude_tag_ids.length > 0)
    parts.push(
      // "all but" only when nothing narrowed it first, or the sentence would claim the page
      // draws from everything right after saying which tags it draws from.
      page.include_tag_ids.length > 0
        ? `less ${count(page.exclude_tag_ids.length, "tag")}`
        : `all but ${count(page.exclude_tag_ids.length, "tag")}`,
    );
  if (page.include_feed_ids.length > 0)
    parts.push(`always ${count(page.include_feed_ids.length, "feed")}`);
  if (page.exclude_feed_ids.length > 0)
    parts.push(`never ${count(page.exclude_feed_ids.length, "feed")}`);

  const window = ARTICLE_WINDOWS.find(
    (option) => option.seconds === page.max_article_age,
  );
  if (page.max_article_age > 0 && window) {
    parts.push(`nothing older than ${window.label.toLowerCase()}`);
  }
  return parts.length === 0 ? "everything you follow" : parts.join(", ");
}

/**
 * The three controls every page has, whichever page is being looked at.
 *
 * Outside the dialog on purpose. Turning a page from daily to hourly is one decision with one
 * obvious effect, and it takes effect the moment it is pressed; a filter is a set of choices
 * that only make sense together, which is what a modal with a save button is for.
 */
function PageControls({ page }: { page: Page }) {
  const update = useUpdatePage();
  const regenerate = useRegenerate(page.is_main ? "" : page.slug);

  const change = (changes: Parameters<typeof update.mutate>[0]["changes"]) =>
    update.mutate({ id: page.id, changes });

  return (
    <>
      <section>
        <h3 className="font-serif text-xl text-ink">
          How often a new page is made
        </h3>
        <p className="mt-1 mb-4 text-sm text-ink-muted">
          When the next page arrives, the one before it is gone for good —
          articles and read marks alike. The next is due{" "}
          {until(page.next_edition_at)}.
        </p>

        <div className="flex flex-wrap gap-2">
          {EDITION_INTERVALS.map((interval) => {
            const on = interval.seconds === page.edition_interval;
            return (
              <button
                key={interval.seconds}
                type="button"
                onClick={() => change({ edition_interval: interval.seconds })}
                disabled={update.isPending}
                className={`rounded-md border px-3 py-2 text-sm ${
                  on
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-rule text-ink-muted hover:text-ink"
                }`}
              >
                {interval.label}
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="font-serif text-xl text-ink">How much is on it</h3>
        <p className="mt-1 mb-4 text-sm text-ink-muted">
          A ceiling, not a quota. If your feeds have published less than this,
          the page is shorter — it is never padded with things you have already
          seen.
        </p>

        <Slider
          value={page.edition_size}
          min={EDITION_SIZE.min}
          max={EDITION_SIZE.max}
          step={EDITION_SIZE.step}
          onCommit={(size) => change({ edition_size: size })}
          label="Articles on a page"
          stacked
          format={(size) => `${size} articles`}
        />
      </section>

      {/* Not on the page of saved articles: it draws from what was saved, however old, and
          the server refuses a window there. */}
      {page.is_saved ? null : (
        <section>
          <h3 className="font-serif text-xl text-ink">How current it is</h3>
          <p className="mt-1 mb-4 text-sm text-ink-muted">
            Over the top of each feed&rsquo;s own reach, and the tighter of the
            two wins. A page about what is happening today wants a day; one you
            read at the weekend can reach back further.
          </p>

          <div className="flex flex-wrap gap-2">
            {ARTICLE_WINDOWS.map((window) => {
              const on = window.seconds === page.max_article_age;
              return (
                <button
                  key={window.seconds}
                  type="button"
                  onClick={() => change({ max_article_age: window.seconds })}
                  disabled={update.isPending}
                  className={`rounded-md border px-3 py-2 text-sm ${
                    on
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-rule text-ink-muted hover:text-ink"
                  }`}
                >
                  {window.label}
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section>
        <h3 className="font-serif text-xl text-ink">Make a page now</h3>
        <p className="mt-1 mb-4 text-sm text-ink-muted">
          Rather than waiting for the next one. Priorities are probabilities, so
          composing again gives a different arrangement of what your feeds have
          published — press it as often as you like while you settle on them.
          Nothing you have not read is lost; only the scheduled page turn spends
          what it shows.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            onClick={() => regenerate.mutate()}
            disabled={regenerate.isPending}
          >
            {regenerate.isPending ? "Composing…" : "Compose a page"}
          </Button>
          {regenerate.isSuccess && !regenerate.isPending ? (
            <a
              href={addressOf(page)}
              className="text-sm text-accent underline underline-offset-2"
            >
              Ready — go and read it
            </a>
          ) : null}
        </div>

        {regenerate.error ? (
          <div className="mt-3">
            {/* A conflict is a statement about the world — everything read, nothing new —
                rather than something that went wrong, and it should not look alarming. */}
            <Alert
              tone={
                regenerate.error instanceof ApiError &&
                regenerate.error.conflict
                  ? "note"
                  : "error"
              }
            >
              {regenerate.error.message}
            </Alert>
          </div>
        ) : null}
      </section>

      {update.error ? <Alert>{update.error.message}</Alert> : null}
    </>
  );
}
