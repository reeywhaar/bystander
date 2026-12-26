import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { getPublicInstance, postLogin } from "@app/api/actions/auth";
import { useApiCall } from "@app/api/provider";
import { Alert } from "@app/components/ui/Alert";
import { Button } from "@app/components/ui/Button";
import { Field } from "@app/components/ui/Field";
import { safeNext } from "@app/lib/redirect";
import { usePasskeySignIn } from "@app/lib/usePasskeySignIn";
import { qk } from "@app/queries/keys";

import { Frame } from "@app/apps/login/Frame";

/** A whole-document navigation, not a route: the reader is a different bundle, which is the
 *  entire point of shipping this one on its own. */
function arrive() {
  window.location.href = safeNext(window.location.search);
}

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

  const passkey = usePasskeySignIn({
    offered: instance.data?.passkeys ?? false,
    onSignedIn: arrive,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    await passkey.stop();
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

  const shown = error ?? passkey.error;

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
          autoComplete={passkey.autoComplete}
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
        <Button
          type="submit"
          variant="primary"
          disabled={busy || passkey.waiting}
        >
          {busy ? "Signing in…" : "Sign in"}
        </Button>

        {passkey.available ? (
          <Button
            type="button"
            disabled={busy || passkey.waiting}
            onClick={() => {
              setError(null);
              void passkey.start();
            }}
          >
            {passkey.waiting
              ? "Waiting for your device…"
              : "Sign in with a passkey"}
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
