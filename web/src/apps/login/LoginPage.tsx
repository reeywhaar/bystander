import { useQuery } from "@tanstack/react-query";
import { useCallback, useState, type FormEvent } from "react";

import { getPublicInstance, postLogin } from "@app/api/actions/auth";
import {
  postPasskeySignInBegin,
  postPasskeySignInFinish,
} from "@app/api/actions/passkeys";
import { useApiCall } from "@app/api/provider";
import { Alert } from "@app/components/ui/Alert";
import { Button } from "@app/components/ui/Button";
import { Field } from "@app/components/ui/Field";
import { safeNext } from "@app/lib/redirect";
import { useConditionalPasskey } from "@app/lib/useConditionalPasskey";
import {
  getPasskeyAssertion,
  passkeyFailure,
  passkeysSupported,
  type PasskeyFailure,
} from "@app/lib/webauthn";
import { qk } from "@app/queries/keys";

import { Frame } from "@app/apps/login/Frame";

export function LoginPage() {
  const callApi = useApiCall();
  // Whether this instance can mail a way back into an account, and whether it takes passkeys.
  // Each is offered only where it can work: a link to a form that says "check your inbox" on
  // an instance with no relay is a promise it cannot keep, and a passkey button at an address
  // browsers refuse passkeys at is a button that always fails.
  //
  // The form does not wait for the answer. Signing in is what almost everybody came for, and
  // one extra request must not hold it up — the extras appear when the answer arrives.
  const instance = useQuery({
    queryKey: qk.publicInstance,
    queryFn: ({ signal }) => callApi(getPublicInstance(), signal),
    retry: false,
  });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const passkeys = (instance.data?.passkeys ?? false) && passkeysSupported();

  // A whole-document navigation, not a route: the reader is a different bundle, which is the
  // entire point of shipping this one on its own.
  const arrive = () => {
    window.location.href = safeNext(window.location.search);
  };

  const finishPasskey = useCallback(
    async (state: string, credential: unknown) => {
      setWaiting(true);
      setError(null);
      try {
        await callApi(postPasskeySignInFinish(state, credential));
        arrive();
      } catch (failure) {
        setError(passkeyMessage(failure));
        setWaiting(false);
      }
    },
    [callApi],
  );

  // The browser offers a passkey from the name field as somebody starts to type, where it can.
  const { stop, failure: offered } = useConditionalPasskey({
    enabled: passkeys,
    onAssertion: ({ state, credential }) =>
      void finishPasskey(state, credential),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    // First of all. The passkey offered from the name field may still be outstanding, and if
    // it resolved after this it would sign in as whoever the autofill picked.
    await stop();
    setBusy(true);
    setError(null);
    try {
      await callApi(postLogin(username, password));
      arrive();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "that did not work",
      );
      setBusy(false);
    }
  }

  async function withPasskey() {
    // The offer from the name field holds the authenticator, and its challenge is dead once
    // it is let go — so it is stopped, and this asks for a fresh one.
    await stop();
    setWaiting(true);
    setError(null);
    try {
      const { state, options } = await callApi(postPasskeySignInBegin());
      const credential = await getPasskeyAssertion(options);
      await finishPasskey(state, credential);
    } catch (failure) {
      setError(passkeyMessage(failure));
      setWaiting(false);
    }
  }

  const shown = error ?? (offered ? describe(offered) : null);

  return (
    <Frame title="Sign in">
      <form
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
      >
        {shown ? <Alert>{shown}</Alert> : null}

        <Field
          label="Name"
          value={username}
          // "webauthn" is what lets the browser offer a passkey from this field.
          autoComplete={passkeys ? "username webauthn" : "username"}
          autoFocus
          required
          onChange={(event) => setUsername(event.target.value)}
        />
        <Field
          label="Password"
          type="password"
          value={password}
          autoComplete="current-password"
          required
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={busy || waiting}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>

        {passkeys ? (
          <Button
            type="button"
            disabled={busy || waiting}
            onClick={() => void withPasskey()}
          >
            {waiting ? "Waiting for your device…" : "Sign in with a passkey"}
          </Button>
        ) : null}

        {instance.data?.recovery ? (
          <p className="text-sm text-ink-muted">
            <a className="text-accent underline" href="/forgot">
              Forgotten your password?
            </a>
          </p>
        ) : null}
      </form>
    </Frame>
  );
}

/**
 * A passkey sign-in fails either in the browser or at the server, and both land here. The
 * server says only that the passkey was not accepted, never which part was wrong.
 */
function passkeyMessage(error: unknown): string {
  if (error instanceof DOMException) return describe(passkeyFailure(error));
  if (error instanceof Error && error.message) return error.message;
  return describe(passkeyFailure(error));
}

function describe(f: PasskeyFailure): string {
  switch (f.kind) {
    case "cancelled":
      return "Cancelled, or your device took too long. Try again, or use your password.";
    case "aborted":
      return "That was interrupted. Try again.";
    case "misconfigured":
      return "Passkeys are not set up for the address you are using. Use your password.";
    case "unsupported":
      return "This browser cannot use passkeys.";
    case "already-registered":
      return "That device already has a passkey here.";
    default:
      return f.message;
  }
}
