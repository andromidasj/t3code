import { createContext, use } from "react";

/**
 * The Space the sidebar's page shows, which runs ahead of the active one while a swipe brings the
 * next Space in; null outside the page, where the active Space is the shown one.
 */
export const SidebarSpaceContext = createContext<string | null>(null);

export const useSidebarSpaceId = (): string | null => use(SidebarSpaceContext);
