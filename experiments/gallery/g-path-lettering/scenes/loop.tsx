import { now, scene, Stage } from "@tongue-core/film";

// The pen never lifts between the ascender, the two bowls and the descending p.
const word =
  "M67 647 C168 650 338 354 290 307 C246 264 166 414 154 540 C144 642 185 675 236 625 L285 565 C317 526 358 506 379 524 C410 555 349 651 307 644 C260 639 283 560 329 536 C351 521 368 527 375 541 C395 573 427 566 460 542 C493 519 527 503 548 521 C581 552 525 649 480 645 C435 642 450 563 500 535 C519 524 541 520 550 539 C568 574 611 558 653 517 L591 749 C573 815 548 825 555 769 C566 706 636 524 699 505 C755 485 750 565 707 622 C682 654 651 650 646 629 C665 664 717 650 756 619 C799 584 817 567 855 570 Q909 569 988 596";

export default scene({
  name: "loop",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const head = 0.035 + 0.965 * time.progress(0, 75, "linear");
    const tail = 0.967 * time.progress(86, 107, "glide");
    return (
      <Stage style={{ background: "#382054" }}>
        <svg viewBox="0 0 1080 1080" style={{ width: 1080, height: 1080 }}>
          <path
            d={word}
            trim={[tail, head]}
            fill="none"
            stroke="#ffb689"
            strokeWidth={30}
            strokeCap="round"
            strokeJoin="round"
          />
        </svg>
      </Stage>
    );
  },
});
