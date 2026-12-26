import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { stubAuthenticator } from "@app/test/authenticator";
import { renderWith } from "@app/test/harness";

import { SignInDialog } from "@app/components/SignInDialog";

const forgotten = { name: "Forgotten your password?" };

describe("SignInDialog", () => {
  it("offers a way back in where this instance can mail one", async () => {
    renderWith(<SignInDialog open onClose={() => {}} />, {
      "GET /api/instance": { body: { recovery: true } },
    });

    // Out of the island rather than into a route: /forgot is the login document, and this
    // dialog opens over the landing page or somebody's published page.
    const link = await screen.findByRole("link", forgotten);
    expect(link).toHaveAttribute("href", "/forgot");
  });

  it("offers nothing where it cannot", async () => {
    renderWith(<SignInDialog open onClose={() => {}} />, {
      "GET /api/instance": { body: { recovery: false } },
    });

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
    expect(screen.queryByRole("link", forgotten)).not.toBeInTheDocument();
  });

  /*
   * Both callers mount this permanently and toggle `open`, so an ungated query would ask
   * this on every published page a stranger opens — for a question nobody has asked yet.
   */
  it("asks nothing while it is shut", async () => {
    const { transport } = renderWith(
      <SignInDialog open={false} onClose={() => {}} />,
      { "GET /api/instance": { body: { recovery: true } } },
    );
    await waitFor(() => {
      expect(transport.calls).toEqual([]);
    });
  });
});

describe("SignInDialog, passkeys", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "credentials");
  });

  const recording = {
    "GET /api/instance": { body: { recovery: false, passkeys: true } },
    "POST /api/passkeys/sign-in/begin": {
      body: {
        state: "s1",
        options: { challenge: "Y2hhbGxlbmdl", rpId: "localhost" },
      },
    },
    "POST /api/passkeys/sign-in/finish": { status: 204 },
  };
  const button = { name: "Sign in with a passkey" };

  it("signs in with a passkey, and tells the page it did", async () => {
    stubAuthenticator();
    const onClose = vi.fn();
    const { transport } = renderWith(
      <SignInDialog open onClose={onClose} />,
      recording,
    );

    await userEvent.click(await screen.findByRole("button", button));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(
      transport.calls.find((c) => c.path === "/api/passkeys/sign-in/finish")
        ?.body,
    ).toMatchObject({ state: "s1" });
  });

  // Withdrawn rather than left behind: the device would go on asking about a dialog that has
  // gone, and answering it would sign somebody in after they had said no.
  it("lets go of the device when it closes, without calling that an error", async () => {
    const device = stubAuthenticator({ getHangs: true });
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Again
          </button>
          <SignInDialog open={open} onClose={() => setOpen(false)} />
        </>
      );
    }
    renderWith(<Page />, recording);

    await userEvent.click(await screen.findByRole("button", button));
    await waitFor(() => expect(device.get).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(device.signals[0]?.aborted).toBe(true));

    await userEvent.click(screen.getByRole("button", { name: "Again" }));
    expect(await screen.findByRole("button", button)).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
