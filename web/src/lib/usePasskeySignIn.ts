import { useRef, useState } from "react";

import {
  postPasskeySignInBegin,
  postPasskeySignInFinish,
} from "@app/api/actions/passkeys";
import { useApiCall } from "@app/api/provider";
import { useConditionalPasskey } from "@app/lib/useConditionalPasskey";
import {
  getPasskeyAssertion,
  passkeyFailure,
  passkeysSupported,
  type PasskeyFailure,
} from "@app/lib/webauthn";

/**
 * Signing in with a passkey, for whatever holds the form: the sign-in page and the dialog.
 *
 * Two ways in through one hook. `start` is the button, and while `offered` is true the browser
 * may also offer a passkey from the name field, given `autoComplete` there.
 */
export function usePasskeySignIn({
  offered,
  onSignedIn,
}: {
  /** Whether to offer one now: the instance takes them, and the form is on screen. */
  offered: boolean;
  onSignedIn: () => void;
}) {
  const callApi = useApiCall();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = offered && passkeysSupported();
  // Read after an await, where the value the function closed over is out of date.
  const live = useRef(available);
  live.current = available;

  async function attempt(ceremony: () => Promise<Ceremony | null>) {
    setWaiting(true);
    setError(null);
    try {
      const made = await ceremony();
      if (!made) return;
      await callApi(postPasskeySignInFinish(made.state, made.credential));
      onSignedIn();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWaiting(false);
    }
  }

  const { stop, failure } = useConditionalPasskey({
    enabled: available,
    onAssertion: (made) => void attempt(async () => made),
  });

  return {
    available,
    /** For the name field: "webauthn" is what lets the browser offer a passkey from it. */
    autoComplete: available ? "username webauthn" : "username",
    waiting,
    error: error ?? (failure ? describe(failure) : null),
    start: () =>
      attempt(async () => {
        // The offer from the name field holds the authenticator, and its challenge is dead
        // once it lets go, so this asks for a fresh one.
        await stop();
        const { state, options } = await callApi(postPasskeySignInBegin());
        // The form may have closed meanwhile, and a prompt for it now would come from nowhere.
        if (!live.current) return null;
        return { state, credential: await getPasskeyAssertion(options) };
      }),
    /**
     * Withdraws any passkey request, and must be awaited before a password is sent: one that
     * resolved afterwards would sign in as whoever the autofill picked.
     */
    stop: async () => {
      setError(null);
      await stop();
    },
  };
}

type Ceremony = { state: string; credential: unknown };

/**
 * A passkey sign-in fails in the browser or at the server, and both land here. Null for one
 * this app withdrew itself — the form closed, or a password was sent — which is not news.
 */
function messageOf(error: unknown): string | null {
  if (error instanceof Error && !(error instanceof DOMException))
    return error.message;
  const failure = passkeyFailure(error);
  return failure.kind === "aborted" ? null : describe(failure);
}

function describe(failure: PasskeyFailure): string {
  switch (failure.kind) {
    case "cancelled":
      return "Cancelled, or your device took too long. Try again, or use your password.";
    case "misconfigured":
      return "Passkeys are not set up for the address you are using. Use your password.";
    case "unsupported":
      return "This browser cannot use passkeys.";
    case "unknown":
      return failure.message;
    default:
      return "That did not work. Try again, or use your password.";
  }
}
