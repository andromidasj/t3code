import { useNavigate } from "@tanstack/react-router";

/** Opens a thread as a plain chat. */
export function useOpenThread() {
  const navigate = useNavigate();
  return (ref: { readonly environmentId: string; readonly threadId: string }) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
}
