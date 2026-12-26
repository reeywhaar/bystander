import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Passkey } from "@app/api/types";
import { stubAuthenticator } from "@app/test/authenticator";
import { renderWith } from "@app/test/harness";

import { Passkeys } from "@app/apps/manage/Passkeys";

const NOW = Math.floor(Date.now() / 1000);

function passkey(overrides: Partial<Passkey> = {}): Passkey {
  return {
    id: "pk_1",
    label: "",
    algorithm: "ES256",
    provider: "iCloud Keychain",
    synced: true,
    created_at: NOW - 3 * 86400,
    last_used_at: NOW - 3600,
    ...overrides,
  };
}

const creationOptions = {
  challenge: "Y2hhbGxlbmdl",
  user: { id: "dXNlcg", name: "alice", displayName: "alice" },
  rp: { id: "localhost", name: "bystander" },
  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
};

function open(listed: Passkey[], passkeys = true) {
  return renderWith(<Passkeys />, {
    "GET /api/instance": { body: { recovery: false, passkeys } },
    "GET /api/account/passkeys": { body: listed },
    "POST /api/account/passkeys/begin": {
      body: { state: "s1", options: creationOptions },
    },
    "POST /api/account/passkeys/finish": { status: 201, body: passkey() },
    "PATCH /api/account/passkeys/pk_1": { body: passkey({ label: "Laptop" }) },
    "DELETE /api/account/passkeys/pk_1": { status: 204 },
  });
}

describe("Passkeys", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "credentials");
  });

  // Not a section explaining a feature the instance cannot have.
  it("is absent where the instance does not take passkeys", async () => {
    stubAuthenticator();
    const { transport, container } = open([], false);

    await waitFor(() =>
      expect(transport.calls.some((c) => c.path === "/api/instance")).toBe(
        true,
      ),
    );
    expect(container).toBeEmptyDOMElement();
    expect(
      transport.calls.some((c) => c.path === "/api/account/passkeys"),
    ).toBe(false);
  });

  // An unnamed passkey is called after the provider it lives in.
  it("lists them, called after their provider until named", async () => {
    stubAuthenticator();
    open([
      passkey(),
      passkey({
        id: "pk_2",
        label: "Work key",
        synced: false,
        last_used_at: null,
      }),
    ]);

    const list = await screen.findByRole("list", { name: "Passkeys" });
    const [first, second] = within(list).getAllByRole("listitem") as [
      HTMLElement,
      HTMLElement,
    ];
    expect(within(first).getByText("iCloud Keychain")).toBeInTheDocument();
    expect(within(first).getByText("synced")).toBeInTheDocument();
    expect(within(second).getByText("Work key")).toBeInTheDocument();
    expect(within(second).getByText(/not used yet/)).toBeInTheDocument();
  });

  // Straight to the device, and what it made goes back under the state handed out.
  it("adds one", async () => {
    const device = stubAuthenticator();
    const { transport } = open([]);

    await userEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }),
    );

    await waitFor(() => {
      const finish = transport.calls.find(
        (c) => c.path === "/api/account/passkeys/finish",
      );
      expect(finish?.body).toMatchObject({ state: "s1" });
    });
    expect(device.create).toHaveBeenCalledTimes(1);
  });

  // A passkey that cannot sign in with no name typed is said to be one, rather than left
  // looking like one that works.
  it("says so when the device made a passkey that cannot sign in by itself", async () => {
    stubAuthenticator({ residentKey: false });
    open([]);

    await userEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }),
    );
    expect(
      await screen.findByText(/cannot sign in without a name typed/),
    ).toBeInTheDocument();
  });

  it("names one, and asks before removing it", async () => {
    stubAuthenticator();
    const { transport } = open([passkey()]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Rename" }));
    await user.type(
      screen.getByLabelText("Name for iCloud Keychain"),
      "  Laptop ",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      const patch = transport.calls.find((c) => c.method === "PATCH");
      expect(patch?.body).toEqual({ label: "Laptop" });
    });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(transport.calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove it" }));
    await waitFor(() =>
      expect(transport.calls.some((c) => c.method === "DELETE")).toBe(true),
    );
  });
});
