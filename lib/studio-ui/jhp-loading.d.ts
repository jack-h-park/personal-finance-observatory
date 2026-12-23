// Types for jhp-loading.js (guidelines D28). Copy both files together.
// loading-kit-version: 2
export type LoadingCopy = { loading: string; loadingName: string; slow: string };
export type LoadingOptions = {
  /** The app renders its links itself and calls settleLoading(). */
  router?: boolean;
  /** Replaces the built-in words. `loadingName` holds "{name}". */
  copy?: { en?: Partial<LoadingCopy>; ko?: Partial<LoadingCopy> };
};
export const LOADING_TIMES: { show: number; announce: number; slow: number; limit: number; minimum: number };
export function pendingLink(event: MouseEvent, options?: { router?: boolean }): HTMLAnchorElement | null;
export function pendingSubmit(event: SubmitEvent): boolean;
export function initLoadingFeedback(options?: LoadingOptions): () => void;
export function startLoading(options?: { item?: Element | null; name?: string }): void;
export function settleLoading(): void;
export function finishLoading(): void;
