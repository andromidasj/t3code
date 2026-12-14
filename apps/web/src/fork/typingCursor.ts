export function startTypingCursor() {
  const root = document.documentElement;
  let hidden: AbortController | undefined;

  const restore = () => {
    hidden?.abort();
    hidden = undefined;
    root.removeAttribute("data-hide-typing-cursor");
  };

  const onEdit = (event: InputEvent) => {
    if (hidden) return;
    switch (event.inputType) {
      case "insertText":
      case "insertCompositionText":
      case "insertLineBreak":
      case "insertParagraph":
      case "deleteContentBackward":
      case "deleteContentForward":
        break;
      default:
        return;
    }
    hidden = new AbortController();
    root.setAttribute("data-hide-typing-cursor", "");
    for (const type of ["pointermove", "pointerdown", "wheel", "blur"]) {
      window.addEventListener(type, restore, {
        capture: true,
        passive: true,
        signal: hidden.signal,
      });
    }
  };

  document.addEventListener("beforeinput", onEdit, true);
  return () => {
    document.removeEventListener("beforeinput", onEdit, true);
    restore();
  };
}
