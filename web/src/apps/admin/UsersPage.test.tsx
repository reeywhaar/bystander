import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Me, User } from "@app/api/types";
import { renderWith } from "@app/test/harness";

import { UsersPage } from "@app/apps/admin/UsersPage";

const NOW = Math.floor(Date.now() / 1000);

const me: Me = {
  id: "p_me",
  username: "misha",
  role: "admin",
  created_at: NOW - 100 * 86400,
};

function user(overrides: Partial<User>): User {
  return {
    id: "p_1",
    username: "sasha",
    role: "user",
    created_at: NOW - 90 * 86400,
    disabled_at: null,
    feed_count: 22,
    last_seen_at: null,
    ...overrides,
  };
}

describe("UsersPage, last seen", () => {
  // Relative, with the date on hover; a dash where nothing was recorded, rather than "never",
  // which would be untrue of an account used before this was kept.
  it("says how long ago each account was last seen", async () => {
    renderWith(<UsersPage me={me} />, {
      "GET /api/admin/users": {
        body: [
          user({ id: "p_1", username: "sasha", last_seen_at: NOW - 3 * 86400 }),
          user({ id: "p_2", username: "oliko", last_seen_at: null }),
        ],
      },
    });

    expect(
      await screen.findByRole("columnheader", { name: "Last seen" }),
    ).toBeInTheDocument();
    const sasha = screen.getByText("sasha").closest("tr") as HTMLElement;
    expect(within(sasha).getByText("3 days ago")).toHaveAttribute("title");
    const oliko = screen.getByText("oliko").closest("tr") as HTMLElement;
    expect(within(oliko).getByText("—")).toHaveAttribute(
      "title",
      "Not seen since last-seen times began to be recorded",
    );
  });
});
