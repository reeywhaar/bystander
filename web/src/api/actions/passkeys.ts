import { createApiAction, type ApiAction } from "@app/api/request";
import type {
  CredentialCreationOptionsJSON,
  CredentialRequestOptionsJSON,
  Passkey,
} from "@app/api/types";

/**
 * Your own passkeys, and the two steps of signing in with one.
 *
 * Two steps because WebAuthn is shaped that way: `begin` hands out a challenge the server keeps
 * for a few minutes, and `finish` sends back its opaque `state` with what the authenticator
 * made of it.
 */

/** `GET /api/account/passkeys` */
export function getAccountPasskeys(): ApiAction<Passkey[]> {
  return createApiAction((d) =>
    d.call({ method: "GET", path: "/api/account/passkeys" }),
  );
}

/** `POST /api/account/passkeys/begin` — no body; the session says whose. */
export function postAccountPasskeysBegin(): ApiAction<{
  state: string;
  options: CredentialCreationOptionsJSON;
}> {
  return createApiAction((d) =>
    d.call({ method: "POST", path: "/api/account/passkeys/begin" }),
  );
}

/** `POST /api/account/passkeys/finish` */
export function postAccountPasskeysFinish(
  state: string,
  credential: unknown,
): ApiAction<Passkey> {
  return createApiAction((d) =>
    d.call({
      method: "POST",
      path: "/api/account/passkeys/finish",
      body: { state, credential },
    }),
  );
}

/** `PATCH /api/account/passkeys/{id}` — empty takes the name away. */
export function patchAccountPasskey(
  id: string,
  label: string,
): ApiAction<Passkey> {
  return createApiAction((d) =>
    d.call({
      method: "PATCH",
      path: `/api/account/passkeys/${encodeURIComponent(id)}`,
      body: { label },
    }),
  );
}

/** `DELETE /api/account/passkeys/{id}` */
export function deleteAccountPasskey(id: string): ApiAction<null> {
  return createApiAction((d) =>
    d.call({
      method: "DELETE",
      path: `/api/account/passkeys/${encodeURIComponent(id)}`,
    }),
  );
}

/** `POST /api/passkeys/sign-in/begin` — no session: this is how you get one. */
export function postPasskeySignInBegin(): ApiAction<{
  state: string;
  options: CredentialRequestOptionsJSON;
}> {
  return createApiAction((d) =>
    d.call({ method: "POST", path: "/api/passkeys/sign-in/begin" }),
  );
}

/** `POST /api/passkeys/sign-in/finish` — sets the session cookie, as a password sign-in does. */
export function postPasskeySignInFinish(
  state: string,
  credential: unknown,
): ApiAction<void> {
  return createApiAction((d) =>
    d.call({
      method: "POST",
      path: "/api/passkeys/sign-in/finish",
      body: { state, credential },
    }),
  );
}
