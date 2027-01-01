import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";
import { useId } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";

import {
  inboxZeroVariant,
  seededDots,
  systemTimeZone,
  type InboxZeroVariant,
} from "./inboxZero.logic";

const SUNS: Readonly<
  Record<InboxZeroVariant, { readonly cx: number; readonly cy: number; readonly r: number }>
> = {
  dawn: { cx: 430, cy: 306, r: 44 },
  ember: { cx: 478, cy: 308, r: 46 },
  blue: { cx: 306, cy: 214, r: 27 },
};

const STARS = seededDots(37, 46, { x: [0, 300], y: [20, 290], r: [0.35, 1] });
const LIGHT_BOUNDS = { x: [150, 590], y: [456, 492], r: [0.8, 2.1] } as const;
const LIGHTS: Readonly<Record<InboxZeroVariant, ReturnType<typeof seededDots>>> = {
  dawn: [],
  ember: seededDots(44, 26, LIGHT_BOUNDS),
  blue: seededDots(130, 80, LIGHT_BOUNDS),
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

function Dots(props: { readonly dots: ReturnType<typeof seededDots> }) {
  return props.dots.map((dot) => (
    <circle key={`${dot.x}:${dot.y}`} cx={dot.x} cy={dot.y} r={dot.r} opacity={dot.o} />
  ));
}

/** Timpanogos at first light, alpenglow or blue hour, its sun (or moon) rising once. */
function Scene(props: { readonly variant: InboxZeroVariant }) {
  // Several Spaces can show a scene at once; their gradients and clip paths must not share ids.
  const id = useId().replace(/[^\w-]/g, "");
  const sun = SUNS[props.variant];
  return (
    <div aria-hidden className="inbox-zero-scene">
      <div className="inbox-zero-sky" />
      {props.variant === "blue" ? (
        <svg
          className="inbox-zero-stars"
          viewBox="0 0 300 300"
          preserveAspectRatio="xMidYMin slice"
        >
          <Dots dots={STARS} />
        </svg>
      ) : null}
      <svg
        className="inbox-zero-land"
        viewBox="150 150 440 440"
        preserveAspectRatio="xMidYMax slice"
      >
        <defs>
          <radialGradient id={`${id}-halo`}>
            <stop offset="0" stopColor="var(--halo)" stopOpacity=".87" />
            <stop offset=".36" stopColor="var(--halo)" stopOpacity=".48" />
            <stop offset="1" stopColor="var(--halo)" stopOpacity="0" />
          </radialGradient>
          <clipPath id={`${id}-snowline`}>
            <path d={MASSIF} />
          </clipPath>
        </defs>
        <ellipse
          className="inbox-zero-halo"
          cx={sun.cx}
          cy={sun.cy + 12}
          rx={300}
          ry={215}
          fill={`url(#${id}-halo)`}
        />
        <circle className="inbox-zero-sun" {...sun} fill="var(--disc)" />
        <path fill="var(--far)" d={FAR} />
        <path fill="var(--rock)" d={MASSIF} />
        <g clipPath={`url(#${id}-snowline)`}>
          <path fill="var(--shade)" d={SHADE} />
          <path fill="var(--rock)" d={RIDGES} />
          <path fill="var(--snow)" d={SNOW} />
        </g>
        <path fill="var(--hill)" d={HILL} />
        <path fill="var(--base)" d={BASE} />
        <g className="inbox-zero-lights">
          <Dots dots={LIGHTS[props.variant]} />
        </g>
      </svg>
    </div>
  );
}

/**
 * Fills the list's place when every thread sits in a shelf, which stay at the bottom. Its scene
 * follows the sun where the Mac's clock is set; under the title, how many threads settled today.
 */
export function SidebarInboxZero(props: {
  readonly settledThreads: readonly Pick<EnvironmentThreadShell, "settledAt">[];
}) {
  const gt = useGT();
  const now = new Date(`${useNowMinute()}:00.000Z`);
  const variant = inboxZeroVariant(now.getTime(), systemTimeZone());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const settledToday = props.settledThreads.filter(
    (thread) => thread.settledAt !== null && Date.parse(thread.settledAt) >= today,
  ).length;
  return (
    <div
      data-testid="sidebar-inbox-zero"
      className="relative -mx-(--sidebar-content-inset) min-h-60 flex-1"
    >
      {/* Its own box: Chromium can size a flexed container's queries by its height before it grew. */}
      <div data-variant={variant} className="inbox-zero-art">
        <Scene key={variant} variant={variant} />
        <div className="inbox-zero-text">
          <p className="inbox-zero-title">
            {gt({ context: "the Inbox with nothing waiting on the user" })`Inbox zero`}
          </p>
          {settledToday === 0 ? null : (
            <p className="inbox-zero-count">{gt`${{ count: settledToday }} settled today`}</p>
          )}
        </div>
      </div>
    </div>
  );
}
