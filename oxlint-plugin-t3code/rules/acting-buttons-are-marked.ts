import { defineRule, type ESTree } from "@oxlint/plugins";

const BUTTON = /^button$|(?:Button|Item|Action|Control)$/u;
const ACTING =
  /^(?:Allow|Always allow|Approve|Archive|Auto-merge|Comment$|Compact$|Confirm|Decline|Delete|Deny|Disconnect|Discard|Dismiss|Fix in|Commit|Deregister|Force|Forget|Grant|Interrupt|Log out|Merge|Move thread|Ready for review|Rebase|Reject|Remove|Reopen|Reply$|Resolve|Resume|Revert|Revoke|Run|Send|Settle|Sign out|Skip|Snooze|Stop|Submit|Terminate|Un-settle|Unlink|Wake)(?!\p{L})/u;

/** What a button's `onClick` calls: `onRemove`, `approve()`, `inlineConfirm.props("merge", …)`. */
const ACTING_CALL =
  /^(?:on|handle|request|confirm|do)?(?:allow|approve|archive|answer|confirm|decline|delete|discard|dismiss|interrupt|merge|reject|remove|respond|resume|revert|revoke|send|settle|skip|snooze|steer|stop|submit|unlink|unsettle|unsnooze|wake|withdraw)(?!\p{Ll})/iu;

type Element = ESTree.JSXOpeningElement;
type Find = (identifier: ESTree.IdentifierReference) => unknown;

const attribute = (element: Element, name: string) =>
  element.attributes.find(
    (candidate) =>
      candidate.type === "JSXAttribute" &&
      candidate.name.type === "JSXIdentifier" &&
      candidate.name.name === name,
  );

const isPressed = (element: Element) =>
  attribute(element, "onClick") !== undefined ||
  element.attributes.some(
    (candidate) =>
      candidate.type === "JSXSpreadAttribute" ||
      (candidate.name.name === "type" &&
        candidate.value?.type === "Literal" &&
        candidate.value.value === "submit"),
  );

/** The words a button is named by, whichever branch of its code they are in. */
function collectWords(node: unknown, find: Find, out: string[], depth = 0) {
  if (Array.isArray(node)) {
    for (const child of node) collectWords(child, find, out, depth);
    return;
  }
  if (typeof node !== "object" || node === null || !("type" in node)) return;
  const current = node as ESTree.Node;
  if (current.type === "JSXOpeningElement") return;
  if (current.type === "JSXText") out.push(current.value.trim());
  if (current.type === "Literal" && typeof current.value === "string") out.push(current.value);
  if (current.type === "TemplateLiteral") {
    out.push(current.quasis[0]?.value.cooked ?? "");
    return;
  }
  if (current.type === "Identifier" && depth < 3) {
    collectWords(find(current as ESTree.IdentifierReference), find, out, depth + 1);
    return;
  }
  for (const [key, value] of Object.entries(current)) {
    if (key !== "parent") collectWords(value, find, out, depth);
  }
}

/** The names a press calls. */
function collectCalls(node: unknown, out: string[]) {
  if (Array.isArray(node)) {
    for (const child of node) collectCalls(child, out);
    return;
  }
  if (typeof node !== "object" || node === null || !("type" in node)) return;
  const current = node as ESTree.Node;
  if (current.type === "Identifier") out.push(current.name);
  for (const [key, value] of Object.entries(current)) {
    if (key !== "parent") collectCalls(value, out);
  }
}

const isMarked = (element: Element) => {
  for (let node: ESTree.Node | null = element; node !== null; node = node.parent) {
    if (node.type === "JSXOpeningElement" && attribute(node, "data-acts")) return true;
    if (node.type === "JSXElement" && attribute(node.openingElement, "data-acts")) return true;
  }
  return false;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Mark each button that answers, approves, sends or removes, so one double-click or held key presses it once.",
    },
  },
  create(context) {
    const find: Find = (identifier) => {
      let scope = context.sourceCode.getScope(identifier);
      while (true) {
        const variable = scope.set.get(identifier.name);
        if (variable !== undefined) {
          const declared = variable.defs[0]?.node;
          return declared?.type === "VariableDeclarator" && declared.id.type === "Identifier"
            ? declared.init
            : null;
        }
        if (scope.upper === null) return null;
        scope = scope.upper;
      }
    };
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !BUTTON.test(node.name.name)) return;
        if (!isPressed(node)) return;
        const words: string[] = [];
        for (const name of ["aria-label", "label"])
          collectWords(attribute(node, name), find, words);
        if (node.parent.type === "JSXElement") collectWords(node.parent.children, find, words);
        const calls: string[] = [];
        collectCalls(attribute(node, "onClick"), calls);
        for (const spread of node.attributes) {
          if (spread.type === "JSXSpreadAttribute") collectCalls(spread.argument, calls);
        }
        const acts =
          words.find((text) => ACTING.test(text)) ?? calls.find((name) => ACTING_CALL.test(name));
        if (acts === undefined || isMarked(node)) return;
        context.report({
          node,
          message: `"${acts}" answers, approves, sends or removes something. Add data-acts to the button, so the second click of a double-click or a held key never presses it (apps/web/src/fork/pressOnce.ts).`,
        });
      },
    };
  },
});
