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
});
