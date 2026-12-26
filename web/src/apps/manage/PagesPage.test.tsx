import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Account, Page } from "@app/api/types";
import { renderWith } from "@app/test/harness";

import { PagesPage } from "@app/apps/manage/PagesPage";

function page(id: string, name: string, overrides: Partial<Page> = {}): Page {
  return {
    id,
    name,
    slug: name.toLowerCase(),
    is_main: false,
    is_saved: false,
    edition_interval: 86400,
    edition_size: 60,
    next_edition_at: Math.floor(Date.now() / 1000) + 3600,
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

const account: Account = {
  username: "alice",
  role: "user",
  created_at: Math.floor(Date.now() / 1000) - 86400 * 30,
  public_name: "",
  public_pages: false,
  public_indexing: false,
  recovery_email: "",
  recovery_pending: "",
  deletion_cancelled_at: 0,
  last_admin: false,
  mail_configured: true,
};

const main = page("pg_main", "Front Page", { is_main: true, slug: "" });
const comics = page("pg_comics", "Comics");
const culture = page("pg_culture", "Culture");
const tech = page("pg_tech", "Tech");

function open() {
  return renderWith(<PagesPage />, {
    "GET /api/pages": { body: [main, comics, culture, tech] },
    "GET /api/account": { body: account },
    "PUT /api/pages/order": { body: [main, culture, comics, tech] },
  });
}

/** The tabs, by name, as the strip draws them. */
async function tabs() {
  const strip = await screen.findByRole("navigation", {
    name: "Your front pages",
  });
  return within(strip)
    .getAllByRole("button")
    .map((tab) => tab.textContent);
}

/** Which tab carries the line, and on which edge. */
const drops = () =>
  [...document.querySelectorAll<HTMLElement>("[data-drop]")].map((tab) => [
    tab.textContent,
    tab.dataset.drop,
  ]);

const orders = (transport: {
  calls: { method: string; path: string; body?: unknown }[];
}) =>
  transport.calls
    .filter((c) => c.method === "PUT" && c.path === "/api/pages/order")
    .map((c) => c.body);

afterEach(() => vi.restoreAllMocks());

describe("PagesPage, arranging the tabs", () => {
  // Somebody who is not dragging moves a tab with Alt and an arrow, one place at a time.
  it("moves a tab with Alt and an arrow key, and keeps it focused", async () => {
    const { transport } = open();
    const user = userEvent.setup();

    const tab = await screen.findByRole("button", { name: "Culture" });
    tab.focus();
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");

    expect(await tabs()).toEqual(["Front Page", "Culture", "Comics", "Tech"]);
    await waitFor(() =>
      expect(orders(transport)).toEqual([
        { ids: ["pg_culture", "pg_comics", "pg_tech"] },
      ]),
    );
    expect(screen.getByRole("button", { name: "Culture" })).toHaveFocus();
  });

  // The main page is the page at /, and it stays the first tab.
  it("offers no way to move the main page, or anything in front of it", async () => {
    const { transport } = open();
    const user = userEvent.setup();

    const front = await screen.findByRole("button", { name: "Front Page" });
    expect(front).not.toHaveAttribute("data-arrange");

    screen.getByRole("button", { name: "Comics" }).focus();
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");

    expect(await tabs()).toEqual(["Front Page", "Comics", "Culture", "Tech"]);
    expect(orders(transport)).toEqual([]);
  });

  /*
   * A drag with a mouse. jsdom draws nothing, so each tab is given the box a browser would have
   * drawn it in — four on a row, a hundred wide — and the pointer is walked over them.
   *
   * Nothing moves until it is let go: the tab stays where it was picked up and a line on the
   * edge of a neighbour says where it will land.
   */
  it("drags a tab to where it is let go, and does not count the drag as a click", async () => {
    const { transport } = open();
    await tabs();
    const strip = screen.getByRole("navigation", { name: "Your front pages" });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const at = [...strip.querySelectorAll("button")].indexOf(
          this as HTMLButtonElement,
        );
        return {
          left: at * 110,
          right: at * 110 + 100,
          top: 0,
          bottom: 30,
          width: 100,
          height: 30,
          x: at * 110,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      },
    );
    // The server answers with the pages in the order it stored, and the strip is drawn from
    // that answer. Scripted to the order this drag makes: left at the keyboard test's order,
    // the answer could land before the check below and redraw the strip in another order.
    transport.recording["PUT /api/pages/order"] = {
      body: [main, comics, tech, culture],
    };

    const tab = screen.getByRole("button", { name: "Tech" });
    fireEvent.pointerDown(tab, {
      button: 0,
      pointerId: 1,
      clientX: 380,
      clientY: 15,
    });
    // Over its own place: letting go here would change nothing, so there is no line.
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 300, clientY: 15 });
    expect(drops()).toEqual([]);

    fireEvent.pointerMove(window, { pointerId: 1, clientX: 200, clientY: 15 });
    expect(await tabs()).toEqual(["Front Page", "Comics", "Culture", "Tech"]);
    expect(drops()).toEqual([["Culture", "before"]]);

    fireEvent.pointerUp(window, { pointerId: 1, clientX: 200, clientY: 15 });
    fireEvent.click(screen.getByRole("button", { name: "Tech" }));

    expect(await tabs()).toEqual(["Front Page", "Comics", "Tech", "Culture"]);
    expect(drops()).toEqual([]);
    await waitFor(() =>
      expect(orders(transport)).toEqual([
        { ids: ["pg_comics", "pg_tech", "pg_culture"] },
      ]),
    );
    // The page shown is still the one that was shown: letting go is not choosing.
    expect(
      screen.getByRole("heading", { level: 2, name: "Front Page" }),
    ).toBeInTheDocument();
  });

  it("puts a dragged tab back when Escape is pressed", async () => {
    const { transport } = open();
    await tabs();

    const tab = screen.getByRole("button", { name: "Comics" });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 100,
      top: 0,
      bottom: 30,
      width: 100,
      height: 30,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.pointerDown(tab, {
      button: 0,
      pointerId: 1,
      clientX: 50,
      clientY: 15,
    });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 400, clientY: 15 });
    expect(await tabs()).toEqual(["Front Page", "Comics", "Culture", "Tech"]);
    expect(drops()).toEqual([["Tech", "after"]]);

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 400, clientY: 15 });

    expect(await tabs()).toEqual(["Front Page", "Comics", "Culture", "Tech"]);
    expect(drops()).toEqual([]);
    expect(orders(transport)).toEqual([]);
  });
});
