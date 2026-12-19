/* providers.tsx — client provider stack: React Query + Theme + active Repo. */
"use client";

import React from "react";
import {
  QueryClient,
  QueryClientProvider,
  QueryCache,
  MutationCache,
} from "@tanstack/react-query";
import { ThemeProvider } from "./theme";
import { RepoProvider } from "./repo-context";
import { ToastProvider, notify } from "./toast";
import { ApiError } from "./api";
import { CiAutoSync } from "@/components/ci-auto-sync";

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}

/** Queries/mutations that render their own (localized) error, or poll in the background, set
    `meta: { silent: true }` so the global toast skips them. */
const isSilent = (meta: Record<string, unknown> | undefined): boolean => meta?.silent === true;

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      },
    },
    // Global error surfacing (errors anywhere → toast). Mutations toast (they are user actions) unless
    // they render the error inline (`meta.silent`). Queries only toast on network/5xx — expected 4xx
    // like a 404 "no tour yet" stay silent for inline empty states; polled queries opt out via `meta.silent`.
    queryCache: new QueryCache({
      onError: (err, query) => {
        if (isSilent(query.meta)) return;
        const status = err instanceof ApiError ? err.status : 500;
        if (status === 0 || status >= 500) notify.error(errorMessage(err));
      },
    }),
    mutationCache: new MutationCache({
      onError: (err, _vars, _ctx, mutation) => {
        if (isSilent(mutation.meta)) return;
        notify.error(errorMessage(err));
      },
    }),
  });
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = React.useState(makeQueryClient);
  return (
    <QueryClientProvider client={qc}>
      <CiAutoSync />
      <ThemeProvider>
        <ToastProvider>
          <RepoProvider>{children}</RepoProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
