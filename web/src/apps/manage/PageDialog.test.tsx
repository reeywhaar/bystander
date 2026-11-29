import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { Page, Subscription, Tag } from "@app/api/types";
import { renderWith } from "@app/test/harness";

import { PageDialog } from "@app/apps/manage/PageDialog";

const NOW = Math.floor(Date.now() / 1000);

function page(overrides: Partial<Page> = {}): Page {
  return {
    id: "pg_music",
    name: "Music",
    slug: "music",
    is_main: false,
    is_saved: false,
    edition_interval: 86400,
    edition_size: 60,
    next_edition_at: NOW + 3600,
    max_article_age: 0,
    include_tag_ids: [],
    exclude_tag_ids: [],
    include_feed_ids: [],
    exclude_feed_ids: [],
    publish_slug: "",
    published: false,
    indexable: false,
    ...overrides,
  };
}

const tag = (id: string, name: string): Tag => ({
  id,
  name,
  parent_id: null,
  priority: 0,
  created_at: NOW,
});

function feed(id: string, title: string, note = ""): Subscription {
  return {
    id: `s_${id}`,
    feed_id: id,
    url: `https://example.com/${id}.xml`,
    site_url: "",
    title,
    feed_title: title,
    title_override: "",
    note,
    priority: 0,
    tag_ids: [],
    article_window: 0,
    created_at: NOW,
    last_success_at: NOW,
    last_status: 200,
    last_error: "",
    last_error_body: "",
    failure_count: 0,
  } as Subscription;
}

function open(edited: Page) {
  return renderWith(<PageDialog page={edited} open onClose={() => {}} />, {
    "GET /api/tags": { body: [tag("t_music", "Music"), tag("t_news", "News")] },
    "GET /api/feeds": {
      body: [
        feed("f_bushell", "D.Bushell", "CSS and the web platform, by hand"),
        feed("f_pitchfork", "Pitchfork"),
      ],
    },
  });
}

describe("PageDialog, what a page draws from", () => {
  // One list at a time, so the one showing has the room both of them used to share.
  it("shows the tags or the feeds, not both", async () => {
    open(page());
    const user = userEvent.setup();

    expect(await screen.findByText("News")).toBeInTheDocument();
    expect(screen.queryByText("Pitchfork")).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Feeds" }));
    expect(await screen.findByText("Pitchfork")).toBeInTheDocument();
    expect(screen.queryByText("News")).not.toBeInTheDocument();
  });

  // A name is often no help in deciding whether a feed belongs; why it is followed is.
  it("says why each feed is followed, where somebody wrote it down", async () => {
    open(page());
    const user = userEvent.setup();

    await user.click(await screen.findByRole("radio", { name: "Feeds" }));
    expect(
      await screen.findByText("CSS and the web platform, by hand"),
    ).toBeInTheDocument();
  });

  // The side that is out of sight still says it holds choices, so a feed pinned to the page
  // is not forgotten behind the other tab.
  it("counts the choices each side holds", async () => {
    open(
      page({
        include_tag_ids: ["t_music"],
        include_feed_ids: ["f_bushell"],
        exclude_feed_ids: ["f_pitchfork"],
      }),
    );

    expect(
      await screen.findByRole("radio", { name: "Tags · 1" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: "Feeds · 2" }),
    ).toBeInTheDocument();
  });
});
