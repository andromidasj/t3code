import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { useFocusStore } from "./focusView";

/** Whether this mounted right after an answer, for an entrance that plays once. */
export function useFocusEntrance(): boolean {
  const [entering] = useState(() => useFocusStore.getState().reward !== null);
  return entering;
}

/**
 * The answer just picked, ticked where it was pressed while the next decision comes in under it.
 * It takes no clicks and holds nothing up.
 */
export function FocusAnswerFlash() {
  const reward = useFocusStore((state) => state.reward);
  if (reward === null || reward.press === null) return null;
  const { label, left, top, width, height } = reward.press;
  return (
    <div
      key={reward.id}
      aria-hidden
      data-focus-flash
      className="focus-flash pointer-events-none fixed z-20 flex items-center gap-2 rounded-lg px-3 font-medium text-sm"
      style={{ left, top, width, height }}
    >
      <CheckIcon strokeWidth={3} className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </div>
  );
}

const RAYS = Array.from({ length: 12 }, (_, index) => index * 30);

/** Around the heading that says today is clear, once, as the last answer brings it up. */
export function FocusBurst() {
  if (!useFocusEntrance()) return null;
  return (
    <svg
      aria-hidden
      data-focus-burst
      viewBox="-100 -100 200 200"
      className="focus-burst pointer-events-none absolute top-1/2 left-1/2 size-72 -translate-x-1/2 -translate-y-1/2"
    >
      <circle r="58" className="focus-burst-ring" />
      {RAYS.map((angle) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <line y1="-66" y2="-82" className="focus-burst-ray" />
        </g>
      ))}
    </svg>
  );
}
