import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { stubAuthenticator } from "@app/test/authenticator";
import { renderWith } from "@app/test/harness";

import { LoginPage } from "@app/apps/login/LoginPage";

const forgotten = { name: "Forgotten your password?" };

describe("LoginPage", () => {
  it("offers a way back in where this instance can mail one", async () => {
    renderWith(<LoginPage />, {
      "GET /api/instance": { body: { recovery: true } },
    });
    expect(await screen.findByRole("link", forgotten)).toBeInTheDocument();
  });

  /*
   * The gate, and the reason the instance is asked at all.
   *
   * Recovery by mail needs a relay. Offering the link anyway would send somebody who is
   * already locked out to a form that takes an address, says "check your inbox", and is
   * lying — and they would wait on it. Where there is no relay the only way back in is
   * whoever runs the instance handing over a link, so the form says nothing rather than
   * something untrue.
   */
  it("offers nothing where it cannot", async () => {
    renderWith(<LoginPage />, {
      "GET /api/instance": { body: { recovery: false } },
    });

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
    expect(screen.queryByRole("link", forgotten)).not.toBeInTheDocument();
  });

  // The form is what almost everybody came for, so it must not wait on that question —
  // and a refusal must not leave it holding a link to a page that will not work.
  it("still signs people in when the question cannot be answered", async () => {
    renderWith(<LoginPage />, {
      "GET /api/instance": { status: 500, body: { error: "no" } },
    });

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("link", forgotten)).not.toBeInTheDocument();
    });
  });
});

const requestOptions = {
  challenge: "Y2hhbGxlbmdl",
  rpId: "localhost",
  userVerification: "preferred",
};

function withPasskeys(passkeys: boolean) {
  return renderWith(<LoginPage />, {
    "GET /api/instance": { body: { recovery: false, passkeys } },
    "POST /api/passkeys/sign-in/begin": {
      body: { state: "s1", options: requestOptions },
    },
    "POST /api/passkeys/sign-in/finish": { status: 204 },
    "POST /api/login": { status: 204 },
  });
}

const passkeyButton = { name: "Sign in with a passkey" };

describe("LoginPage, passkeys", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "credentials");
  });

  // Offered only where the instance takes them and the browser can make one.
  it("offers no passkey where the instance does not take them", async () => {
    stubAuthenticator();
    withPasskeys(false);

    expect(await screen.findByLabelText("Name")).toHaveAttribute(
      "autocomplete",
      "username",
    );
    expect(screen.queryByRole("button", passkeyButton)).not.toBeInTheDocument();
  });

  it("offers no passkey to a browser that cannot use one", async () => {
    // jsdom has no WebAuthn, which is the case this is.
    const { transport } = withPasskeys(true);

    await waitFor(() =>
      expect(transport.calls.some((c) => c.path === "/api/instance")).toBe(
        true,
      ),
    );
    expect(screen.queryByRole("button", passkeyButton)).not.toBeInTheDocument();
  });

  // The button asks the device and sends back what it made of the challenge, under the state
  // the server handed out.
  it("signs in with a passkey from the button", async () => {
    vi.stubGlobal("location", { ...window.location, href: "", search: "" });
    const device = stubAuthenticator();
    const { transport } = withPasskeys(true);

    await userEvent.click(await screen.findByRole("button", passkeyButton));

    await waitFor(() => expect(window.location.href).toBe("/"));
    expect(device.get).toHaveBeenCalledTimes(1);
    const finish = transport.calls.find(
      (c) => c.path === "/api/passkeys/sign-in/finish",
    );
    expect(finish?.body).toMatchObject({ state: "s1" });
    expect(
      (finish?.body as { credential: { response: { signature: string } } })
        .credential.response.signature,
    ).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  // Where the browser can, the passkey is offered from the name field itself, with nothing
  // pressed — and taking it signs in.
  it("offers a passkey from the name field's autofill", async () => {
    vi.stubGlobal("location", { ...window.location, href: "", search: "" });
    const device = stubAuthenticator({ conditional: true });
    withPasskeys(true);

    // The field is there before the instance has answered, so this waits for the answer.
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveAttribute(
        "autocomplete",
        "username webauthn",
      ),
    );
    await waitFor(() => expect(window.location.href).toBe("/"));
    expect(device.get).toHaveBeenCalledWith(
      expect.objectContaining({ mediation: "conditional" }),
    );
  });

  // A password sign-in first lets go of the offer, or it could resolve later and sign in as
  // whoever the autofill picked.
  it("stops offering a passkey when a password is sent", async () => {
    vi.stubGlobal("location", { ...window.location, href: "", search: "" });
    const device = stubAuthenticator({ conditional: true, getHangs: true });
    withPasskeys(true);
    const user = userEvent.setup();

    await waitFor(() => expect(device.get).toHaveBeenCalled());
    await user.type(screen.getByLabelText("Name"), "alice");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(window.location.href).toBe("/"));
    expect(device.signals[0]?.aborted).toBe(true);
  });
});
