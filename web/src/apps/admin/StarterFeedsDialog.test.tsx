import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { StarterFeed } from "@app/api/types";
import { renderWith } from "@app/test/harness";

import { StarterFeedsDialog } from "@app/apps/admin/StarterFeedsDialog";

const comics: StarterFeed = {
  feed_url: "https://comics.example/feed",
  title: "Comics Daily",
  site_url: "",
  tag_paths: [["Fun", "Comics"]],
};
const news: StarterFeed = {
  feed_url: "https://news.example/rss",
  title: "World News",
  site_url: "",
  tag_paths: [],
};

describe("StarterFeedsDialog", () => {
  // What is saved starts ticked, a feed the administrator no longer follows is still offered,
  // and saving sends the whole set.
  it("edits the basic set", async () => {
    const { transport } = renderWith(
      <StarterFeedsDialog open onClose={() => {}} />,
      {
        "GET /api/admin/starter-feeds": { body: [comics, news] },
        "GET /api/feeds": { body: [] },
        "GET /api/tags": { body: [] },
        "PUT /api/admin/starter-feeds": { body: [news] },
      },
    );
    const user = userEvent.setup();

    const comicsBox = await screen.findByRole("checkbox", {
      name: /Comics Daily/,
    });
    expect(comicsBox).toBeChecked();
    expect(screen.getByText("Fun / Comics")).toBeInTheDocument();
    await user.click(comicsBox);
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const put = transport.calls.find(
        (c) => c.method === "PUT" && c.path === "/api/admin/starter-feeds",
      );
      expect(put?.body).toEqual({ feeds: [news] });
    });
  });

  // A name alone does not say what a feed is. The site is linked, your own note is there, and
  // the eye shows its articles over this dialog — and none of that is sent: the note is yours,
  // and an invitation would hand it to somebody else.
  it("says what each feed is, and keeps your note to yourself", async () => {
    const { transport } = renderWith(
      <StarterFeedsDialog open onClose={() => {}} />,
      {
        "GET /api/admin/starter-feeds": { body: [] },
        "GET /api/feeds": {
          body: [
            {
              id: "s_1",
              feed_id: "f_1",
              url: "https://design.example/feed",
              site_url: "https://www.design.example/",
              title: "The Design Blog",
              note: "Studio portfolios, mostly branding",
              tag_ids: [],
            },
          ],
        },
        "GET /api/tags": { body: [] },
        "POST /api/feeds/preview": {
          body: {
            items: [
              {
                title: "A new identity",
                link: "https://x.example/1",
                summary: "",
                image_url: "",
                published_at: 0,
              },
            ],
          },
        },
        "PUT /api/admin/starter-feeds": { body: [] },
      },
    );
    const user = userEvent.setup();

    expect(
      await screen.findByRole("link", { name: "design.example" }),
    ).toHaveAttribute("href", "https://www.design.example/");
    expect(
      screen.getByText("Studio portfolios, mostly branding"),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Preview The Design Blog" }),
    );
    expect(await screen.findByText("A new identity")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));

    // The box is named by the feed alone, not by everything said about it.
    await user.click(screen.getByRole("checkbox", { name: "The Design Blog" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      const put = transport.calls.find((c) => c.method === "PUT");
      expect(put?.body).toEqual({
        feeds: [
          {
            feed_url: "https://design.example/feed",
            title: "The Design Blog",
            site_url: "https://www.design.example/",
            tag_paths: [],
          },
        ],
      });
    });
  });
});
