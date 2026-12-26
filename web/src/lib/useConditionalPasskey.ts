import { useCallback, useEffect, useRef, useState } from "react";

import { postPasskeySignInBegin } from "@app/api/actions/passkeys";
import { useApiCall } from "@app/api/provider";
import {
  abortPendingCeremony,
  conditionalMediationAvailable,
  getPasskeyAssertion,
  passkeyFailure,
  passkeysSupported,
  type PasskeyFailure,
} from "@app/lib/webauthn";

/**
 * Offers a passkey from the name field's autofill, without being asked.
 *
 * The fiddly part of the feature. A document may have one WebAuthn request in flight, so this
 * one has to be abortable, and anything else that wants the authenticator has to wait for it to
 * let go first — hence `stop`, which callers must **await**.
 *
 * Four things stop it: pressing the passkey button, submitting the password form, unmounting,
 * and the effect running again. Miss the second and a request that resolves later signs in as
 * whoever the autofill picked, racing a password sign-in that may be for somebody else.
 */
export function useConditionalPasskey({
  enabled,
  onAssertion,
}: {
  enabled: boolean;
  /** Handed a finished ceremony, for the caller to send to the server. */
  onAssertion: (result: { state: string; credential: unknown }) => void;
}): { stop: () => Promise<void>; failure: PasskeyFailure | null } {
  const callApi = useApiCall();
  const [failure, setFailure] = useState<PasskeyFailure | null>(null);

  // In a ref, so `stop` stays the same function and the effect does not run again when the
  // caller passes a new one.
  const onAssertionRef = useRef(onAssertion);
  onAssertionRef.current = onAssertion;

  const stop = useCallback(() => abortPendingCeremony(), []);

  useEffect(() => {
    if (!enabled || !passkeysSupported()) return;
    let cancelled = false;

    void (async () => {
      if (!(await conditionalMediationAvailable())) return;
      // Checked again after every await. StrictMode runs effects twice in development, and
      // without this the first run's continuation starts a request after its own cleanup —
      // which the browser answers with NotAllowedError, a mystery in the console.
      if (cancelled) return;
      try {
        const { state, options } = await callApi(postPasskeySignInBegin());
        if (cancelled) return;
        const credential = await getPasskeyAssertion(options, {
          conditional: true,
        });
        if (cancelled) return;
        onAssertionRef.current({ state, credential });
      } catch (error) {
        if (cancelled) return;
        const f = passkeyFailure(error);
        // Quiet for the ordinary outcomes. This request is rejected whenever somebody ignores
        // the suggestion and types a password, and saying "cancelled" under a form they are
        // happily filling in would be a bug rather than news.
        if (
          f.kind === "aborted" ||
          f.kind === "cancelled" ||
          f.kind === "unsupported"
        )
          return;
        setFailure(f);
      }
    })();

    return () => {
      cancelled = true;
      void abortPendingCeremony();
    };
  }, [enabled, callApi]);

  return { stop, failure };
}
