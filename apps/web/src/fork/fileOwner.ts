import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createContext } from "react";

import type { FileSurfaceOwner } from "~/rightPanelStore";

/**
 * The machine and folder of a file opened from an ask or an artifact, and a thread there to load media through,
 * around its rendered Markdown: everything done with a file it links happens there too, in tabs of
 * the same owner, with board links still links (OwnedFileTab).
 */
export const FileOwnerContext = createContext<
  | { readonly owner: FileSurfaceOwner; readonly mediaThreadRef: ScopedThreadRef | undefined }
  | undefined
>(undefined);
