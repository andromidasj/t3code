import { toastManager } from "~/components/ui/toast";

/** Says what was deleted, with the app's own toast and its Undo button. */
export function toastDeleted(input: {
  readonly title: string;
  readonly undoLabel: string;
  readonly undo: () => void;
}): void {
  const id = toastManager.add({
    type: "success",
    title: input.title,
    actionProps: {
      children: input.undoLabel,
      onClick: () => {
        toastManager.close(id);
        input.undo();
      },
    },
  });
}
