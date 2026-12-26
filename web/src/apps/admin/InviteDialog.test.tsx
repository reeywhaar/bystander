import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type {
  AdminInvite,
  SmtpConfig,
  StarterFeed,
  Subscription,
  Tag,
} from "@app/api/types";
import { renderWith } from "@app/test/harness";

import { InviteDialog } from "@app/apps/admin/InviteDialog";

const relay: SmtpConfig = {
  configured: true,
  host: "smtp.example.com",
  port: 587,
  tls: "starttls",
  username: "operator",
  from_address: "paper@example.com",
  sender_name: "",
  updated_at: 0,
};

function invite(overrides: Partial<AdminInvite> = {}): AdminInvite {
  return {
    id: "i_1",
    role: "user",
    created_at: 0,
    expires_at: 0,
    email: "",
    accepted_at: null,
    username: "",
    feed_count: 0,
    ...overrides,
  };
}

function open(smtp: SmtpConfig, made: AdminInvite) {
  return renderWith(<InviteDialog open onClose={() => {}} />, {
    "GET /api/admin/smtp": { body: smtp },
    "POST /api/admin/invites": { body: made },
  });
}

describe("InviteDialog", () => {
  // The link and the address are exclusive, and this is the half that hands a link back.
  it("hands back the link when the invitation is one to pass on", async () => {
    const { transport } = open(
      relay,
      invite({ url: "https://read.example.com/invite/abc" }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(
      await screen.findByText("https://read.example.com/invite/abc"),
    ).toBeInTheDocument();
    const sent = transport.calls.find((c) => c.path === "/api/admin/invites");
    expect(sent?.body).toEqual({ role: "user", email: "" });
  });

  it("carries the role the segmented control is on", async () => {
    const { transport } = open(relay, invite({ role: "admin", url: "x" }));

    await userEvent.click(screen.getByRole("radio", { name: "Administrator" }));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      const sent = transport.calls.find((c) => c.path === "/api/admin/invites");
      expect(sent?.body).toEqual({ role: "admin", email: "" });
    });
  });

  // The other half: an address goes up, and no link comes back. That omission is what makes
  // accepting the invitation proof of the address.
  it("sends to an address, and shows no link afterwards", async () => {
    const { transport } = open(relay, invite({ email: "them@example.com" }));

    await userEvent.click(screen.getByRole("radio", { name: "Email" }));
    await userEvent.type(
      screen.getByLabelText("Send it to"),
      "them@example.com",
    );
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByText(/Sent to/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Copy" }),
    ).not.toBeInTheDocument();

    const sent = transport.calls.find((c) => c.path === "/api/admin/invites");
    expect(sent?.body).toEqual({ role: "user", email: "them@example.com" });
  });

  // Reached by choosing to send, not by finding the control dead. A greyed button that says
  // nothing leaves somebody looking for the reason in the wrong place.
  it("says why it cannot send when no relay is configured", async () => {
    open({ ...relay, configured: false }, invite());

    // Nothing about mail until somebody asks for it.
    expect(screen.queryByText(/No mail relay/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Email" }));

    expect(
      await screen.findByText(/No mail relay is configured/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  });
});

const comics: StarterFeed = {
  feed_url: "https://comics.example/feed",
  title: "Comics Daily",
  site_url: "",
  tag_paths: [["Fun", "Comics"]],
};

function followed(url: string, title: string, tagIDs: string[]): Subscription {
  return {
    id: `s_${title}`,
    feed_id: `f_${title}`,
    url,
    site_url: "",
    title,
    feed_title: title,
    title_override: "",
    note: "",
    priority: 0,
    tag_ids: tagIDs,
    article_window: 0,
    created_at: 0,
    last_success_at: 0,
    last_status: 200,
    last_error: "",
    last_error_body: "",
    failure_count: 0,
  } as Subscription;
}

const news: Tag = {
  id: "t_news",
  name: "News",
  parent_id: null,
  priority: 0,
  created_at: 0,
};

/** With the basic set and the administrator's own feeds to choose from. */
function openWithFeeds() {
  return renderWith(<InviteDialog open onClose={() => {}} />, {
    "GET /api/admin/smtp": { body: relay },
    "POST /api/admin/invites": { body: invite({ url: "x" }) },
    "GET /api/admin/starter-feeds": { body: [comics] },
    "GET /api/feeds": {
      body: [followed("https://news.example/rss", "World News", ["t_news"])],
    },
    "GET /api/tags": { body: [news] },
  });
}

describe("InviteDialog, the feeds they start with", () => {
  // The basic set unless somebody changes it, and it is what gets sent.
  it("starts them with the basic set", async () => {
    const { transport } = openWithFeeds();

    expect(await screen.findByText("1 feed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      const sent = transport.calls.find((c) => c.path === "/api/admin/invites");
      expect(sent?.body).toEqual({ role: "user", email: "", feeds: [comics] });
    });
  });

  // Changed for this person: anything the administrator follows can be added, filed as
  // they file it, and anything in the basic set taken off.
  it("lets one invitation start with something else", async () => {
    const { transport } = openWithFeeds();

    await userEvent.click(
      await screen.findByRole("button", { name: "Change" }),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: /World News/ }));
    await userEvent.click(
      screen.getByRole("checkbox", { name: /Comics Daily/ }),
    );
    expect(screen.getByText("1 feed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      const sent = transport.calls.find((c) => c.path === "/api/admin/invites");
      expect(sent?.body).toEqual({
        role: "user",
        email: "",
        feeds: [
          {
            feed_url: "https://news.example/rss",
            title: "World News",
            site_url: "",
            tag_paths: [["News"]],
          },
        ],
      });
    });
  });
});
