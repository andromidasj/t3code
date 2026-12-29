import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AlarmClockIcon, ChevronRightIcon, ListTodoIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import {
  inboxZeroVariant,
  seededDots,
  systemTimeZone,
  type InboxZeroVariant,
} from "./inboxZero.logic";
import { INBOX_PATH, inboxTabSearch } from "./inboxView";

const SUNS: Readonly<
  Record<
    InboxZeroVariant,
    {
      readonly halo: { cx: number; cy: number; rx: number; ry: number };
      readonly sun: { cx: number; cy: number; r: number };
    }
  >
> = {
  dawn: { halo: { cx: 500, cy: 333, rx: 451, ry: 212 }, sun: { cx: 500, cy: 321, r: 61 } },
  ember: { halo: { cx: 747, cy: 335, rx: 451, ry: 212 }, sun: { cx: 747, cy: 323, r: 64 } },
  blue: { halo: { cx: 380, cy: 287, rx: 242, ry: 187 }, sun: { cx: 380, cy: 275, r: 45 } },
};

const STARS = seededDots(37, 37, { x: [0, 1000], y: [5, 251], r: [0.7, 1.8] });
const LIGHT_BOUNDS = { x: [0, 1000], y: [454, 488], r: [0.7, 2.2] } as const;
const LIGHTS: Readonly<Record<InboxZeroVariant, ReturnType<typeof seededDots>>> = {
  dawn: [],
  ember: seededDots(44, 44, LIGHT_BOUNDS),
  blue: seededDots(130, 130, LIGHT_BOUNDS),
};

const MASSIF =
  "M0 393 34 388 62 380 80 369 112 359 118 351 132 343 144 340 192 304 210 295 222 299 240 295 266 307 296 316 330 305 346 303 402 305 436 310 448 307 462 311 486 309 494 314 506 314 520 313 532 305 546 307 552 301 560 300 574 300 586 304 624 303 636 309 652 307 676 315 702 313 714 322 742 334 760 335 768 339 776 337 802 340 824 338 834 346 838 341 856 343 938 377 960 389 976 391 1000 406V610H0Z";
const FAR = "M0 333 59 311 113 336 153 326 192 358 785 383 850 357 912 364 959 339 1000 353V610H0Z";
const SHADE =
  "M117 351 179 292 252 265 349 286 630 269 897 315 984 406 905 385 853 392 792 395 755 387 680 401 611 379 581 369 510 367 443 354 384 354 341 342 299 339 248 348 197 333Z";
const RIDGES =
  "M145 341 188 319 210 295 197 321 185 327 193 326 185 341Z M196 340 214 308 211 323 227 348Z M234 353 226 322 257 344 272 350Z M282 350 277 334 292 326 313 344 328 350Z M337 354 315 325 337 338 373 366Z M385 366 352 329 387 347 400 367Z M421 367 398 331 427 350 443 371Z M467 371 443 332 466 352 499 373Z M523 374 482 323 520 347 548 377Z M598 390 562 352 597 368 628 386Z M686 409 655 383 679 393 712 398Z M731 403 689 368 718 383 754 397Z M792 401 751 365 783 384 810 393Z M857 406 804 357 833 374 881 401Z";
const SNOW =
  "M207 293 232 284 253 294 267 305 296 314 309 326 284 318 258 311 275 332 240 303 224 305 244 332 216 306Z M295 316 332 300 348 299 367 319 391 339 365 326 338 308 319 316 319 323Z M358 299 386 301 400 319 426 338 399 329 387 315Z M400 301 434 307 448 304 455 314 475 338 447 319 434 316 433 322Z M463 304 489 307 509 329 551 359 515 345 489 322Z M507 310 534 300 550 305 572 332 592 343 572 326 554 296 576 296 600 322 593 310 584 300 628 299 653 324 630 314 616 312 637 330 681 364 636 339 591 316 626 351 668 380 638 367 600 343 628 371 590 349 543 315 528 313 549 343Z M641 304 654 300 680 313 719 346 695 334 676 319 704 353Z M690 311 704 309 744 330 775 336 814 369 758 340 735 337 768 368 724 338Z M786 332 827 332 846 352 874 370 842 358 817 344 826 356Z";
const HILL =
  "M0 346 32 345 86 357 158 340 248 358 307 353 361 365 416 375 493 409 546 420 604 416 668 435 742 437 802 422 850 402 892 397 934 377 1000 398V610H0Z";
const BASE =
  "M0 442 86 424 145 437 201 432 313 461 415 447 489 463 561 472 665 459 734 466 816 449 892 453 1000 431V610H0Z";

/** A mountain valley at first light, alpenglow or blue hour, the sun (or moon) rising once. */
function InboxZeroScene(props: { readonly variant: InboxZeroVariant }) {
  // Several scenes can mount at once; their gradients and clip path must not share ids.
  const id = useId().replace(/[^\w-]/g, "");
  const { halo, sun } = SUNS[props.variant];
  return (
    <svg viewBox="0 0 1000 514" width="100%" className="block" aria-hidden>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--zenith)" />
          <stop offset=".53" stopColor="var(--middle)" />
          <stop offset=".88" stopColor="var(--low)" />
          <stop offset="1" stopColor="var(--edge)" />
        </linearGradient>
        <radialGradient id={`${id}-halo`}>
          <stop offset="0" stopColor="var(--halo)" stopOpacity=".87" />
          <stop offset=".36" stopColor="var(--halo)" stopOpacity=".48" />
          <stop offset="1" stopColor="var(--halo)" stopOpacity="0" />
        </radialGradient>
        <path id={`${id}-massif`} d={MASSIF} />
        <clipPath id={`${id}-snowline`}>
          <use href={`#${id}-massif`} />
        </clipPath>
      </defs>
      <path d="M0 0H1000V430H0Z" fill={`url(#${id}-sky)`} />
      {props.variant === "blue" ? (
        <g className="inbox-zero-stars">
          {STARS.map((star) => (
            <circle
              key={`${star.x}:${star.y}`}
              cx={star.x}
              cy={star.y}
              r={star.r}
              opacity={star.o}
            />
          ))}
        </g>
      ) : null}
      <ellipse className="inbox-zero-halo" {...halo} fill={`url(#${id}-halo)`} />
      <circle className="inbox-zero-sun" {...sun} fill="var(--disc)" />
      <g>
        <path fill="var(--far)" d={FAR} />
        <use href={`#${id}-massif`} fill="var(--rock)" />
        <g clipPath={`url(#${id}-snowline)`}>
          <path fill="var(--shade)" d={SHADE} />
          <path fill="var(--rock)" d={RIDGES} />
          <path fill="var(--snow)" d={SNOW} />
        </g>
        <path fill="var(--hill)" d={HILL} />
        <path fill="var(--base)" d={BASE} />
      </g>
      {LIGHTS[props.variant].length === 0 ? null : (
        <g className="inbox-zero-lights">
          {LIGHTS[props.variant].map((light) => (
            <circle
              key={`${light.x}:${light.y}`}
              cx={light.x}
              cy={light.y}
              r={light.r}
              opacity={light.o}
            />
          ))}
        </g>
      )}
    </svg>
  );
}

/**
 * Inbox zero: Needs you with nothing waiting, where answering, moving or losing the last ask
 * lands. Its scene follows the sun where the Mac's clock is set, picked as it opens; under it, how
 * many asks are snoozed (View opens Snoozed) and the way to Recently closed.
 */
export function InboxZero(props: {
  readonly closedToday: number;
  /** Focus's own count of what was decided today, in place of what closed. */
  readonly clearedToday?: number;
  /** Drawn around the heading. */
  readonly burst?: ReactNode;
  readonly snoozed: number;
  /** Focus's asks that aren't for today, and the way to them. */
  readonly wait?: { readonly count: number; readonly onOpen: () => void };
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [variant] = useState(() => inboxZeroVariant(Date.now(), systemTimeZone()));
  return (
    <div
      data-inbox-zero
      data-variant={variant}
      className="inbox-zero-art flex min-h-full flex-col items-center pb-10"
    >
      <div className="inbox-zero-stage relative w-full">
        <InboxZeroScene variant={variant} />
        <div className="absolute inset-x-0 top-[24%] flex flex-col items-center gap-2 px-4 text-center">
          <h2 className="inbox-zero-title relative">
            {gt({ context: "the Inbox with nothing waiting on the user" })`Inbox zero`}
            {props.burst}
          </h2>
          {props.clearedToday ? (
            <p className="inbox-zero-count">{gt`${{ count: props.clearedToday }} cleared today`}</p>
          ) : props.closedToday === 0 ? null : (
            <p className="inbox-zero-count">{gt`${{ count: props.closedToday }} closed today`}</p>
          )}
        </div>
      </div>
      <div className="flex flex-col items-center gap-3 pt-6">
        {props.wait === undefined ? null : (
          <div data-inbox-zero-wait className="inbox-zero-pill">
            <ListTodoIcon aria-hidden className="inbox-zero-clock size-3.5" />
            <span>{gt`${{ count: props.wait.count }} can wait`}</span>
            <button type="button" onClick={props.wait.onOpen} className="inbox-zero-view">
              {gt({ context: "opens the asks that can wait" })`View`}
              <ChevronRightIcon aria-hidden className="size-3.5" />
            </button>
          </div>
        )}
        {props.snoozed === 0 ? null : (
          <div data-inbox-zero-snoozed className="inbox-zero-pill">
            <AlarmClockIcon aria-hidden className="inbox-zero-clock size-3.5" />
            <span>{gt`${{ count: props.snoozed }} snoozed`}</span>
            <button
              type="button"
              onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch("snoozed") })}
              className="inbox-zero-view"
            >
              {gt({ context: "opens the snoozed asks" })`View`}
              <ChevronRightIcon aria-hidden className="size-3.5" />
            </button>
          </div>
        )}
        <button
          type="button"
          data-inbox-recently-closed
          onClick={() => void navigate({ to: INBOX_PATH, search: inboxTabSearch("closed") })}
          className="inbox-zero-link"
        >
          {gt({ context: "link to the asks closed in the last 7 days" })`Recently closed`}
        </button>
      </div>
    </div>
  );
}
