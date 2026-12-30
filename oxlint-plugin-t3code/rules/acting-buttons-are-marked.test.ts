import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/acting-buttons-are-marked", {
  filename: "fixture.tsx",
});

describe("t3code/acting-buttons-are-marked", () => {
  rule.valid(
    "allows a marked button, one in a marked place, and one that only shows or closes something",
    `const el = <>
      <Button data-acts onClick={remove}>Remove</Button>
      <div data-acts><Button aria-label={gt\`Dismiss \${{ name }}\`} onClick={dismiss} /></div>
      <Button onClick={close}>Close</Button>
      <Button aria-label="Runner settings" onClick={open} />
    </>;`,
  );

  rule.invalid(
    "reports an unmarked button by either of its names",
    `const el = <Button onClick={stop}>{busy ? <Spinner /> : gt\`Stop \${{ name }}\`}</Button>;`,
    (output) => {
      assert.match(output, /"Stop " answers, approves, sends or removes something/);
    },
  );

  rule.invalid(
    "reports a button named by a variable, or only by what it calls",
    `const Approve = () => {
      const label = armed ? gt\`Confirm approve?\` : gt\`Approve\`;
      return <Button {...confirm.props("review", run)} aria-label={label} />;
    };
    const Yes = () => <Button onClick={() => void handleSubmit(form)}>{text}</Button>;`,
    (output) => {
      assert.match(output, /"Confirm approve\?" answers/);
      assert.match(output, /"handleSubmit" answers/);
    },
  );
});
