import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { ACTING_COMMANDS } from "./actingCommands";
import { checkActingPress } from "./pressOnce";

const [command] = ACTING_COMMANDS;

it("lets a double-click and a held key press a marked button once, and an ordinary one as ever", async () => {
  const pressed: string[] = [];
  const press = (name: string) => () => pressed.push(name);
  await using _screen = await render(
    <>
      <button type="button" data-acts onClick={press("send")}>
        Send
      </button>
      <button type="button" onClick={press("step")}>
        Step
      </button>
    </>,
  );

  await userEvent.dblClick(page.getByText("Send"));
  await userEvent.dblClick(page.getByText("Step"));
  expect(pressed).toEqual(["send", "step", "step"]);

  pressed.length = 0;
  await userEvent.keyboard("{Enter>3/}");
  page.getByText("Send").element().focus();
  await userEvent.keyboard("{Enter>3/}");
  expect(pressed).toEqual(["step", "step", "step", "send"]);
});

it("sends only what the button said as the press on it began", async () => {
  const sent: string[] = [];
  let say: (sends: string) => void = () => {};
  const Send = () => {
    const [sends, setSends] = useState("answer");
    say = (next) => flushSync(() => setSends(next));
    return (
      <button type="button" data-acts data-sends={sends} onClick={() => sent.push(sends)}>
        Send
      </button>
    );
  };
  await using _screen = await render(<Send />);
  const button = page.getByText("Send").element() as HTMLElement;

  const down = () => button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  const click = () => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  down();
  say("message");
  click();
  expect(sent).toEqual([]);
  down();
  click();
  expect(sent).toEqual(["message"]);

  // Space presses as it comes up.
  button.focus();
  await userEvent.keyboard("{ >}");
  say("answer");
  await userEvent.keyboard("{/ }");
  expect(sent).toEqual(["message"]);
  await userEvent.keyboard(" ");
  expect(sent).toEqual(["message", "answer"]);
});

it("ends a held key's repeats where the press moved the focus", async () => {
  let ran = 0;
  const Menu = () => {
    const [open, setOpen] = useState(false);
    return open ? (
      <button key="item" ref={(item) => item?.focus()} type="button" onClick={() => (ran += 1)}>
        Item
      </button>
    ) : (
      <button key="menu" type="button" onClick={() => setOpen(true)}>
        Menu
      </button>
    );
  };
  await using _screen = await render(<Menu />);

  page.getByText("Menu").element().focus();
  await userEvent.keyboard("{Enter>4/}");
  expect(document.activeElement?.textContent).toBe("Item");
  expect(ran).toBe(0);
  await userEvent.keyboard("{Enter}");
  expect(ran).toBe(1);
});

it("drops the second click on whatever the first one put under the pointer", async () => {
  let deleted = 0;
  const Swapping = () => {
    const [open, setOpen] = useState(false);
    return open ? (
      <button key="delete" type="button" data-acts onClick={() => (deleted += 1)}>
        Delete
      </button>
    ) : (
      <button key="open" type="button" onClick={() => setOpen(true)}>
        Manage
      </button>
    );
  };
  await using _screen = await render(<Swapping />);

  await userEvent.dblClick(page.getByText("Manage"));
  await expect.element(page.getByText("Delete")).toBeVisible();
  expect(deleted).toBe(0);
  await userEvent.click(page.getByText("Delete"));
  expect(deleted).toBe(1);
});

it("fails where a button without the mark runs a command that acts", async () => {
  const results: string[] = [];
  const run = (name: string) => () => {
    try {
      checkActingPress(command!);
      results.push(`${name} ran`);
    } catch {
      results.push(`${name} failed`);
    }
  };
  await using _screen = await render(
    <>
      <button type="button" data-acts onClick={run("marked")}>
        Marked
      </button>
      <button type="button" onClick={run("bare")}>
        Bare
      </button>
    </>,
  );
  await userEvent.click(page.getByText("Marked"));
  await userEvent.click(page.getByText("Bare"));
  expect(results).toEqual(["marked ran", "bare failed"]);
});
