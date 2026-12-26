import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { getSharesByToken, postShares } from "@app/api/actions/shares";
import {
  deleteAccountRecovery,
  deleteAccountSession,
  deleteAccountSessions,
  getAccount,
  getAccountSessions,
  postAccountDeletion,
  postAccountPassword,
  postAccountRecovery,
  postAccountRecoveryConfirm,
  putAccountPublicName,
} from "@app/api/actions/account";
import {
  deleteAdminInvitesById,
  deleteAdminUsersById,
  deleteAdminProxiesById,
  deleteAdminSmtp,
  getAdminInvites,
  getAdminProxies,
  getAdminSmtp,
  getAdminStarterFeeds,
  getAdminUsers,
  patchAdminUsersById,
  postAdminInvites,
  postAdminSmtpTest,
  postAdminUsersByIdRecovery,
  postAdminProxies,
  postAdminProxyReset,
  postAdminProxyTest,
  putAdminProxiesById,
  putAdminSmtp,
  putAdminStarterFeeds,
} from "@app/api/actions/admin";
import { getMe, getPublicInstance } from "@app/api/actions/auth";
import {
  deleteEditionItemsByIdRead,
  deleteEditionItemsByIdSaved,
  deleteEditionItemsByIdSavedRead,
  getEdition,
  postEditionRegenerate,
  putEditionItemsByIdRead,
  putEditionItemsByIdSaved,
  putEditionItemsByIdSavedRead,
} from "@app/api/actions/edition";
import {
  deleteFeedsById,
  deleteFeedsByIdRead,
  getFeeds,
  patchFeedsById,
  postFeeds,
  postFeedsByIdRead,
  type MarkSpan,
} from "@app/api/actions/feeds";
import { postFeedsDiscover, postFeedsPreview } from "@app/api/actions/discover";
import {
  getImages,
  getImagesUnmeasured,
  postImagesRetry,
} from "@app/api/actions/images";
import { getInstance, putInstance } from "@app/api/actions/instance";
import {
  postFeedsExport,
  postFeedsImport,
  postFeedsImportPreview,
} from "@app/api/actions/opml";
import { getRead } from "@app/api/actions/read";
import {
  deleteTagsById,
  getTags,
  patchTagsById,
  postTags,
} from "@app/api/actions/tags";
import {
  deleteAccountPasskey,
  getAccountPasskeys,
  patchAccountPasskey,
  postAccountPasskeysBegin,
  postAccountPasskeysFinish,
} from "@app/api/actions/passkeys";
import { useApiCall } from "@app/api/provider";
import { createPasskey } from "@app/lib/webauthn";
import type {
  InstanceSettings,
  Article,
  Edition,
  ImportSelection,
  Page,
  ProxyForm,
  Role,
  Session,
  SmtpForm,
  StarterFeed,
} from "@app/api/types";
import {
  deletePage,
  deletePagePublish,
  getPages,
  patchPage,
  postPage,
  putPagePublish,
  putPagesOrder,
  type PageChanges,
} from "@app/api/actions/pages";
import { qk } from "@app/queries/keys";

/**
 * One hook per thing this interface reads or writes.
 *
 * Declared here rather than at each `useQuery`, because the same read happens in several
 * places — the tag list is wanted by three components — and three declarations of one
 * query are three chances for them to disagree about the key, the request or the options.
 *
 * Every read threads TanStack's AbortSignal through to the request, so a superseded fetch
 * stops rather than racing the fetch that replaced it.
 */

export function useMe() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.me,
    queryFn: ({ signal }) => callApi(getMe(), signal),
    // Who you are does not change while you are looking at a page, and every island asks
    // on mount. Retrying a 401 would just be four requests to learn the same thing.
    retry: false,
  });
}

/**
 * One page's live edition. Empty names the main page.
 *
 * Cached per page, so moving between tabs does not throw away the one being left — a reader
 * comes back to a front page expecting to find it where they left it, and re-fetching would
 * also mean re-drawing the seeded layout from scratch.
 */
/**
 * The page as it was when this tab loaded it, and it stays that way.
 *
 * Deliberately not polled, and not refetched on focus — see the defaults in mount.tsx. The
 * server composes a new edition when a page comes due, so a tab left open across a page turn
 * is showing an edition that is no longer the current one. That is the intended behaviour: a
 * page arriving under somebody mid-read would rearrange what they are looking at and take
 * their read marks with it, since a read mark belongs to the composition it was made on. The
 * whole premise of this reader is that nothing on the page moves.
 *
 * So a page turns when it is next loaded. Reloading is the gesture, and it is the reader's.
 *
 * Regenerating is the exception and not a counter-example: the response *is* the new page and
 * it is written straight into the cache — but somebody asked for it, which is the difference.
 */
export function useEdition(page = "") {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.editionOf(page),
    queryFn: ({ signal }) => callApi(getEdition(page), signal),
  });
}

export function useRegenerate(page = "") {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(postEditionRegenerate(page)),
    onSuccess: (edition) => {
      // The response *is* the new page, so write it straight into the cache rather than
      // invalidating and asking for what we are already holding.
      client.setQueryData(qk.editionOf(page), edition);
      // Composing moves that page's clock, and the strip shows when each is next due.
      void client.invalidateQueries({ queryKey: qk.pages });
    },
  });
}

/**
 * Marks an article read or unread, optimistically.
 *
 * Optimistic because the whole gesture is "I have finished with this one", and a card that
 * waits for a round trip before greying makes that feel like a request rather than a
 * statement. On failure the previous page is put back, which is the only honest thing to
 * do with an optimistic update that did not happen.
 */
/**
 * The slug of the page of saved articles, if the strip has been loaded and there is one.
 *
 * That page keeps a read mark of its own, apart from every other page's, so an optimistic write
 * has to know which cached edition is it — see store.SetSavedRead.
 */
function savedSlug(client: QueryClient): string | undefined {
  return client.getQueryData<Page[]>(qk.pages)?.find((page) => page.is_saved)
    ?.slug;
}

/** Changes one article in the cached editions `touch` picks, and returns what was there before. */
function markHeld(
  client: QueryClient,
  id: string,
  change: Partial<Article>,
  touch: (onSavedPage: boolean) => boolean,
) {
  const previous = client.getQueriesData<Edition>({ queryKey: qk.edition });
  const saved = savedSlug(client);
  for (const [key, current] of previous) {
    if (!current || !touch(saved !== undefined && key[1] === saved)) continue;
    client.setQueryData<Edition>(key, {
      ...current,
      items: current.items.map((article: Article) =>
        article.id === id ? { ...article, ...change } : article,
      ),
    });
  }
  return previous;
}

export function useSetRead() {
  const callApi = useApiCall();
  const client = useQueryClient();

  return useMutation({
    mutationFn: ({ id, read }: { id: string; read: boolean }) =>
      callApi(
        read ? putEditionItemsByIdRead(id) : deleteEditionItemsByIdRead(id),
      ),

    onMutate: async ({ id, read }) => {
      // Stop an in-flight refetch from landing on top of the optimistic write.
      await client.cancelQueries({ queryKey: qk.edition });
      // Every page held, not just the one being looked at.
      //
      // Reading is a fact about a person and an article, and the server marks it on every page
      // the article is on. An optimistic update that touched only the visible page would
      // disagree with the server the moment somebody switched tabs — and would then be
      // silently corrected on the next fetch, which is the confusing way round.
      //
      // Every page but the saved one, which keeps its own mark: see useSetSavedRead.
      const previous = markHeld(
        client,
        id,
        { read_at: read ? Math.floor(Date.now() / 1000) : null },
        (onSavedPage) => !onSavedPage,
      );
      return { previous };
    },

    onError: (_error, _variables, context) => {
      for (const [key, edition] of context?.previous ?? []) {
        client.setQueryData(key, edition);
      }
    },

    // The page is written optimistically above; the month-long record behind it is not,
    // because its ordering and its retention are the server's to decide.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: qk.read });
    },
  });
}

/**
 * Keeps an article for later, or lets it go, optimistically and on every page held — the same
 * shape as [useSetRead], because saving is the same kind of fact: about a person and an article.
 *
 * Saving also reads it, as the server does: greyed on every page held but the saved page, which
 * keeps its own mark — see useSetSavedRead. Unsaving leaves reading alone.
 */
export function useSetSaved() {
  const callApi = useApiCall();
  const client = useQueryClient();

  return useMutation({
    mutationFn: ({ id, saved }: { id: string; saved: boolean }) =>
      callApi(
        saved ? putEditionItemsByIdSaved(id) : deleteEditionItemsByIdSaved(id),
      ),

    onMutate: async ({ id, saved }) => {
      await client.cancelQueries({ queryKey: qk.edition });
      const now = Math.floor(Date.now() / 1000);
      const previous = markHeld(
        client,
        id,
        { saved_at: saved ? now : null },
        () => true,
      );
      if (saved) markHeld(client, id, { read_at: now }, (onSaved) => !onSaved);
      return { previous };
    },

    onError: (_error, _variables, context) => {
      for (const [key, edition] of context?.previous ?? []) {
        client.setQueryData(key, edition);
      }
    },

    // The first save makes a page, and the strip should have its tab. Saving reads, which
    // Recently read lists. And the server composes the saved page afresh after a save, so the
    // copy held of it is a page that no longer exists.
    onSettled: (_data, _error, { saved }) => {
      void client.invalidateQueries({ queryKey: qk.pages });
      void client.invalidateQueries({ queryKey: qk.read });
      const slug = savedSlug(client);
      if (saved && slug !== undefined) {
        void client.invalidateQueries({
          queryKey: qk.editionOf(slug),
          exact: true,
        });
      }
    },
  });
}

/**
 * Marks an article read or unread on the page of saved articles, and only there — the mark that
 * page keeps apart from every other page's, so reading something there does not grey it on the
 * Front Page, and having read it on the Front Page does not grey it here.
 */
export function useSetSavedRead() {
  const callApi = useApiCall();
  const client = useQueryClient();

  return useMutation({
    mutationFn: ({ id, read }: { id: string; read: boolean }) =>
      callApi(
        read
          ? putEditionItemsByIdSavedRead(id)
          : deleteEditionItemsByIdSavedRead(id),
      ),

    onMutate: async ({ id, read }) => {
      await client.cancelQueries({ queryKey: qk.edition });
      const previous = markHeld(
        client,
        id,
        { read_at: read ? Math.floor(Date.now() / 1000) : null },
        (onSavedPage) => onSavedPage,
      );
      return { previous };
    },

    onError: (_error, _variables, context) => {
      for (const [key, edition] of context?.previous ?? []) {
        client.setQueryData(key, edition);
      }
    },
  });
}

export function useReadArticles() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.read,
    queryFn: ({ signal }) => callApi(getRead(), signal),
  });
}

export function useFeeds() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.feeds,
    queryFn: ({ signal }) => callApi(getFeeds(), signal),
  });
}

/**
 * Asks what a URL is. A mutation rather than a query because it makes the server fetch
 * somebody else's site — that is an action with a cost, not a cached read.
 */
export function useDiscoverFeeds() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (url: string) => callApi(postFeedsDiscover(url)),
  });
}

/**
 * Asks what a feed has published, without following it.
 *
 * A mutation for the same reason discovery is one: it makes the server fetch somebody else's
 * site, which is an action with a cost rather than a cached read. It also means pressing
 * Preview a second time asks again, which is what somebody who left the dialog open for a
 * while would expect.
 */
export function usePreviewFeed() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (url: string) => callApi(postFeedsPreview(url)),
  });
}

export function useAddFeed() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { url: string; tag_ids?: string[] }) =>
      callApi(postFeeds(input)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.feeds });
    },
  });
}

export function useUpdateFeed() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string;
      changes: {
        priority?: number;
        title_override?: string;
        note?: string;
        tag_ids?: string[];
        article_window?: number;
      };
    }) => callApi(patchFeedsById(id, changes)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.feeds });
    },
  });
}

export function useRemoveFeed() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteFeedsById(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.feeds });
    },
  });
}

/** Builds a subscription list from the feeds that were ticked. */
/**
 * Turns a selection into a link.
 *
 * A mutation, not a query: it writes a row and hands back a token that exists exactly once
 * in the answer. A query that refetched on focus would mint links nobody asked for.
 */
export function useCreateShare() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (ids: string[]) => callApi(postShares(ids)),
  });
}

/** What a link holds. Opening one changes nothing. */
export function useSharedList(token: string) {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.share(token),
    queryFn: ({ signal }) => callApi(getSharesByToken(token), signal),
    // A link is a snapshot and expiry is checked on the server, so there is nothing here
    // that goes stale while somebody is looking at it.
    staleTime: Infinity,
    retry: false,
  });
}

export function useExportFeeds() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (ids: string[]) => callApi(postFeedsExport(ids)),
  });
}

/** Reads a pasted list and says what it would do. Changes nothing. */
export function usePreviewImport() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (opml: string) => callApi(postFeedsImportPreview(opml)),
  });
}

export function useImportFeeds() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (feeds: ImportSelection[]) => callApi(postFeedsImport(feeds)),
    onSuccess: () => {
      // An import creates tags as well as subscriptions, so both listings are stale.
      void client.invalidateQueries({ queryKey: qk.feeds });
      void client.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

export function useTags() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.tags,
    queryFn: ({ signal }) => callApi(getTags(), signal),
  });
}

export function useAddTag() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      parent_id?: string;
      priority?: number;
    }) => callApi(postTags(input)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

export function useUpdateTag() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string;
      changes: { name?: string; parent_id?: string; priority?: number };
    }) => callApi(patchTagsById(id, changes)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

export function useRemoveTag() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteTagsById(id)),
    onSuccess: () => {
      // Deleting a tag detaches it from every subscription that carried it, so the feed
      // listing is stale too.
      void client.invalidateQueries({ queryKey: qk.tags });
      void client.invalidateQueries({ queryKey: qk.feeds });
    },
  });
}

/**
 * Marks a feed's articles read, as far back as was asked for.
 *
 * Everything is invalidated afterwards rather than patched: this touches articles on every
 * page, the record behind Recently read, and the feed row itself, and working out which of
 * those changed would be re-deriving on the client what the server already decided.
 */
export function useMarkFeedRead() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, olderThan }: { id: string; olderThan: MarkSpan }) =>
      callApi(postFeedsByIdRead(id, olderThan)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.edition });
      void client.invalidateQueries({ queryKey: qk.read });
      void client.invalidateQueries({ queryKey: qk.feeds });
    },
  });
}

/**
 * Being done with a feed: everything from it marked read, and then unfollowed.
 *
 * Two requests in one gesture, in that order. The cards it already put on the live page stay
 * there — an edition is composed once and discarding a card would leave a hole in a layout
 * decided at generation time — so without the marking, being done with a feed leaves its
 * articles sitting on the page looking unread until the next page turn.
 *
 * The edition is deliberately **not** invalidated afterwards, and the marks are written into
 * the cache here instead. Unfollowing forgets what was read on that feed, by design — the
 * record exists to keep an article off future pages, and there are no future pages from a feed
 * nobody follows — so a refetch would bring those cards back undimmed, having done exactly
 * what was asked and then appearing not to.
 */
export function useDropFeed() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id }: { id: string; feedID: string }) => {
      // Everything, which is the empty span rather than a bound of zero.
      await callApi(postFeedsByIdRead(id, ""));
      await callApi(deleteFeedsById(id));
    },
    onSuccess: (_result, { feedID }) => {
      const now = Math.floor(Date.now() / 1000);
      client.setQueriesData<Edition>({ queryKey: qk.edition }, (current) =>
        current
          ? {
              ...current,
              items: current.items.map((article: Article) =>
                article.feed.id === feedID && article.read_at === null
                  ? { ...article, read_at: now }
                  : article,
              ),
            }
          : current,
      );
      void client.invalidateQueries({ queryKey: qk.feeds });
      void client.invalidateQueries({ queryKey: qk.read });
    },
  });
}

/** Forgets that anything from a feed was read. The inverse of {@link useMarkFeedRead}. */
export function useUnmarkFeedRead() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteFeedsByIdRead(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.edition });
      void client.invalidateQueries({ queryKey: qk.read });
      void client.invalidateQueries({ queryKey: qk.feeds });
    },
  });
}

/** Every page this person has, main first — the tab strip. */
export function usePages() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.pages,
    queryFn: ({ signal }) => callApi(getPages(), signal),
  });
}

export function useCreatePage() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (page: { name: string; slug: string }) =>
      callApi(postPage(page)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.pages });
    },
  });
}

/**
 * Puts the pages after the main one in a new order: every one of them, in the order of the tabs.
 *
 * Written into the strip before the server answers. The strip is what was dragged, and a tab
 * that springs back to where it was for the length of a round trip and then jumps to where it
 * was put reads as a drag that failed and then changed its mind. The answer is the pages in
 * their new order and replaces the guess; a refusal puts the old order back and asks again,
 * since the likeliest one is a strip changed in another tab.
 */
export function useArrangePages() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => callApi(putPagesOrder(ids)),
    onMutate: async (ids) => {
      // Stop an in-flight refetch from landing on top of the new order.
      await client.cancelQueries({ queryKey: qk.pages, exact: true });
      const previous = client.getQueryData<Page[]>(qk.pages);
      if (previous) {
        const byId = new Map(previous.map((page) => [page.id, page]));
        client.setQueryData<Page[]>(qk.pages, [
          ...previous.filter((page) => page.is_main),
          ...ids.flatMap((id) => byId.get(id) ?? []),
          ...previous.filter((page) => !page.is_main && !ids.includes(page.id)),
        ]);
      }
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) client.setQueryData(qk.pages, context.previous);
      void client.invalidateQueries({ queryKey: qk.pages, exact: true });
    },
    onSuccess: (pages) => {
      client.setQueryData(qk.pages, pages);
    },
  });
}

/**
 * Saves a page.
 *
 * One mutation for every control on a page, whether it came from the dialog's single save or
 * from a cadence button pressed on its own. The distinction that matters is in the body: a
 * field left out is left alone, so a button that changes the size sends only the size.
 */
export function useUpdatePage() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: PageChanges }) =>
      callApi(patchPage(id, changes)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.pages });
      // A page that draws from different things now shows different things, and its address
      // may have moved. Both make every held edition stale.
      void client.invalidateQueries({ queryKey: qk.edition });
    },
  });
}

export function useDeletePage() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deletePage(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.pages });
      void client.invalidateQueries({ queryKey: qk.edition });
    },
  });
}

export function useAccount() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.account,
    queryFn: ({ signal }) => callApi(getAccount(), signal),
  });
}

/** What a stranger may know about this instance: whether it mails recovery links, and takes passkeys. */
export function usePublicInstance() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.publicInstance,
    queryFn: ({ signal }) => callApi(getPublicInstance(), signal),
    retry: false,
  });
}

/** Your passkeys. Asked for only where passkeys are on, which is the caller's to know. */
export function usePasskeys(enabled: boolean) {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.passkeys,
    queryFn: ({ signal }) => callApi(getAccountPasskeys(), signal),
    enabled,
  });
}

/**
 * Adds a passkey: a challenge from the server, the device's prompt, and the answer back.
 *
 * Straight to the device with nothing asked first. The one thing a form could collect is a
 * name, and the server already calls a passkey after the authenticator that made it — a better
 * answer than anybody could give before knowing which one that would be.
 *
 * `discoverable` is false when the authenticator stored a passkey that cannot sign in with no
 * name typed, which is the only way this offers; the page says so rather than leave a passkey
 * that will never work looking like one that does.
 */
export function useAddPasskey() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { state, options } = await callApi(postAccountPasskeysBegin());
      const { credential, discoverable } = await createPasskey(options);
      const passkey = await callApi(
        postAccountPasskeysFinish(state, credential),
      );
      return { passkey, discoverable };
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.passkeys });
    },
  });
}

export function useRenamePasskey() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) =>
      callApi(patchAccountPasskey(id, label)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.passkeys });
    },
  });
}

export function useRemovePasskey() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteAccountPasskey(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.passkeys });
    },
  });
}

/**
 * Every device this account is signed in on.
 *
 * Fetched whenever the account page is open, now that the list is on it. Asking records
 * nothing the page has not already recorded: the session's last access moves on any request
 * it makes, `/api/me` included, and at most once an hour — see `slide` in internal/session.
 */
export function useSessions() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.sessions,
    queryFn: ({ signal }) => callApi(getAccountSessions(), signal),
  });
}

/**
 * Signs one session out.
 *
 * Nothing is invalidated when it was this session: the answer to revoking the one you are
 * reading from is a whole-document navigation, and refetching a list on the way out would
 * only produce a 401 for the boundary to catch.
 */
export function useRevokeSession() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (session: Session) =>
      callApi(deleteAccountSession(session.id)).then(() => session),
    onSuccess: (session) => {
      if (session.current) return;
      void client.invalidateQueries({ queryKey: qk.sessions });
    },
  });
}

/** Ends every sign-in but this one. */
export function useRevokeOtherSessions() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(deleteAccountSessions()),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.sessions });
    },
  });
}

/**
 * Asks for this account to be erased.
 *
 * Nothing is invalidated. Every session ended with the request — including this one — so
 * there is nothing left that could be refetched, and trying would only produce a 401 for the
 * boundary to catch on the way out.
 */
export function useDeleteAccount() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (password: string) => callApi(postAccountDeletion(password)),
  });
}

/** Sends a code. Nothing about the account changes until it comes back. */
export function useBeginRecovery() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (email: string) => callApi(postAccountRecovery(email)),
    onSuccess: () => {
      // Only the pending address moved, and the answer carries nothing, so this is the one
      // that has to go back and ask.
      void client.invalidateQueries({ queryKey: qk.account });
    },
  });
}

export function useConfirmRecovery() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => callApi(postAccountRecoveryConfirm(code)),
    onSuccess: (account) => {
      // The response is the account as stored, so it replaces the cache outright rather
      // than prompting a second request for what we were just handed.
      client.setQueryData(qk.account, account);
    },
  });
}

export function useForgetRecovery() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(deleteAccountRecovery()),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.account });
    },
  });
}

/**
 * Changes your password.
 *
 * Nothing is invalidated afterwards: this session survives on purpose, and none of what is
 * cached describes a password.
 */
export function useChangePassword() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (passwords: {
      current_password: string;
      new_password: string;
    }) => callApi(postAccountPassword(passwords)),
  });
}

export function useUsers() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminUsers,
    queryFn: ({ signal }) => callApi(getAdminUsers(), signal),
  });
}

export function useSetUserDisabled() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, disabled }: { id: string; disabled: boolean }) =>
      callApi(patchAdminUsersById(id, { disabled })),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminUsers });
    },
  });
}

export function useRemoveUser() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteAdminUsersById(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminUsers });
      // An account's invitation names who it became, so that listing changes too.
      void client.invalidateQueries({ queryKey: qk.adminInvites });
    },
  });
}

/**
 * Minting a way back into somebody's account.
 *
 * Nothing is invalidated afterwards, deliberately: issuing a link changes nothing anybody can
 * see. No session ends, no password moves, and the listing this was pressed from says exactly
 * what it said before.
 */
export function useCreateUserRecovery() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (id: string) => callApi(postAdminUsersByIdRecovery(id)),
  });
}

export function useInvites() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminInvites,
    queryFn: ({ signal }) => callApi(getAdminInvites(), signal),
  });
}

export function useCreateInvite() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      role,
      email,
      feeds,
    }: {
      role: Role;
      email?: string;
      feeds?: StarterFeed[];
    }) => callApi(postAdminInvites(role, email ?? "", feeds)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminInvites });
    },
  });
}

/** The basic set every new invitation starts from. */
export function useStarterFeeds() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminStarterFeeds,
    queryFn: ({ signal }) => callApi(getAdminStarterFeeds(), signal),
  });
}

/** Replaces the basic set. Invitations already made keep the list they were made with. */
export function useSetStarterFeeds() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (feeds: StarterFeed[]) => callApi(putAdminStarterFeeds(feeds)),
    onSuccess: (saved) => {
      client.setQueryData(qk.adminStarterFeeds, saved);
    },
  });
}

export function useRemoveInvite() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteAdminInvitesById(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminInvites });
    },
  });
}

export function useSmtp() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminSmtp,
    queryFn: ({ signal }) => callApi(getAdminSmtp(), signal),
  });
}

export function useSaveSmtp() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (config: SmtpForm) => callApi(putAdminSmtp(config)),
    onSuccess: (saved) => {
      // The response is the configuration as stored, so it replaces the cache outright
      // rather than prompting a second request for what we were just handed.
      client.setQueryData(qk.adminSmtp, saved);
    },
  });
}

export function useForgetSmtp() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(deleteAdminSmtp()),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminSmtp });
    },
  });
}

/**
 * Sends one real message.
 *
 * Deliberately not a query: it has an effect out in the world, and a query that retries or
 * refetches on focus would put mail in somebody's inbox for looking at a browser tab.
 */
export function useTestSmtp() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: ({ to, relay }: { to: string; relay?: SmtpForm }) =>
      callApi(postAdminSmtpTest(to, relay)),
  });
}

/**
 * The relays a publisher that blocks this instance can be reached through.
 *
 * Tokens are never in the answer: they are write-only, so a page that lists relays cannot
 * hand a credential back out again.
 */
export function useProxies() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminProxies,
    queryFn: ({ signal }) => callApi(getAdminProxies(), signal),
  });
}

export function useSaveProxy() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, form }: { id?: string; form: ProxyForm }) =>
      id === undefined
        ? callApi(postAdminProxies(form))
        : callApi(putAdminProxiesById(id, form)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminProxies });
    },
  });
}

export function useForgetProxy() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(deleteAdminProxiesById(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminProxies });
    },
  });
}

/** Forgets every publisher learned through one relay, leaving the relay in place. */
export function useResetProxy() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => callApi(postAdminProxyReset(id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: qk.adminProxies });
    },
  });
}

/**
 * Asks a relay to fetch something, for real.
 *
 * `proxy` tries settings that have not been saved, which is the only way to find out whether a
 * token works before it replaces one that already did.
 */
export function useTestProxy() {
  const callApi = useApiCall();
  return useMutation({
    mutationFn: (body: { id?: string; proxy?: ProxyForm; url?: string }) =>
      callApi(postAdminProxyTest(body)),
  });
}

/** How the pictures on this instance are getting on. Administrators only. */
export function useImages() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminImages,
    queryFn: ({ signal }) => callApi(getImages(), signal),
  });
}

/**
 * The pictures behind one of the counts on the images screen. Administrators only.
 *
 * `enabled` rather than a conditional hook, because this is asked for by a dialog: the
 * component is mounted with the reason it was opened on and the query runs then, not while the
 * row behind it is merely being looked at.
 */
export function useUnmeasuredImages(reason: string, enabled: boolean) {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminImagesUnmeasured(reason),
    queryFn: ({ signal }) => callApi(getImagesUnmeasured(reason), signal),
    enabled,
  });
}

/**
 * Offers unmeasured pictures back to the measuring queue — one, a category, or all of them.
 *
 * The count that comes back is a promise rather than a result: the queue takes them one every
 * few seconds, which is the politeness the whole thing is arranged around. So the tally is
 * invalidated to show the new state of play, and it will keep moving afterwards on its own.
 *
 * Every list under it is invalidated too, and by prefix rather than by the one reason that was
 * reset: a picture that has been offered again leaves the group it was in, so the group it was
 * in is not the only list that changed.
 */
export function useRetryImages() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (what: { reason?: string; url?: string }) =>
      callApi(postImagesRetry(what)),
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: qk.adminImages }),
  });
}

/**
 * Sets the name this account's published pages live under, or gives it up.
 *
 * The response is the account read fresh, so it is written straight into the cache rather than
 * invalidated and asked for again — the screen never has a moment where the write has landed
 * and the page still says otherwise.
 */
export function useSetPublicName() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => callApi(putAccountPublicName(name)),
    onSuccess: (account) => client.setQueryData(qk.account, account),
  });
}

/** What this instance serves to strangers. Administrators only. */
export function useInstance() {
  const callApi = useApiCall();
  return useQuery({
    queryKey: qk.adminInstance,
    queryFn: ({ signal }) => callApi(getInstance(), signal),
  });
}

export function useSetInstance() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (settings: InstanceSettings) => callApi(putInstance(settings)),
    onSuccess: (saved) => client.setQueryData(qk.adminInstance, saved),
  });
}

/**
 * Puts a page on the open web, or takes it down.
 *
 * One hook for both, because they are one decision with two answers and the screen shows one
 * button that changes its mind. The pages list is invalidated rather than patched: publishing
 * is the sort of thing somebody wants to see reflected everywhere at once.
 */
export function usePublishPage() {
  const callApi = useApiCall();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; slug?: string; indexable?: boolean }) =>
      input.slug === undefined
        ? callApi(deletePagePublish(input.id))
        : callApi(
            putPagePublish(input.id, input.slug, input.indexable ?? false),
          ),
    onSuccess: () => void client.invalidateQueries({ queryKey: qk.pages }),
  });
}
