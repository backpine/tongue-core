import { now, scene, Stage } from "@tongue-core/film";

// Three deliberately different ink plates share the orchid's center. Multiply makes
// purple from the overlapping pink and blue petals and orange from pink and yellow.
const petals = [
  "M542 563 C436 531 214 480 196 334 C182 235 320 207 421 279 C508 339 534 440 542 563Z",
  "M535 552 C545 428 555 287 656 219 C740 162 837 222 814 324 C798 439 671 524 535 552Z",
  "M537 548 C656 481 817 412 892 482 C964 581 778 668 670 642 C617 634 573 590 537 548Z",
  "M537 552 C610 620 683 732 656 802 C629 878 518 861 484 766 C453 693 482 586 537 552Z",
  "M535 543 C447 604 322 679 224 639 C123 597 153 499 259 479 C383 455 476 500 535 543Z",
];
export default scene({
  name: "plates",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const loose = 1 - time.progress(12, 43, "glide") + time.progress(77, 103, "glide");
    return (
      <Stage style={{ background: "#fbedd1" }}>
        <svg
          viewBox="0 0 1080 1080"
          style={{
            position: "absolute",
            width: 1080,
            height: 1080,
            left: 84 * loose,
            top: 48 * loose,
            blend: "multiply",
          }}
        >
          {petals.map((d) => (
            <path d={d} fill="#ffc943" />
          ))}
          <path d="M535 552C530 704 611 827 814 916" fill="none" stroke="#ffc943" strokeWidth={20} />
        </svg>
        <svg
          viewBox="0 0 1080 1080"
          style={{
            position: "absolute",
            width: 1080,
            height: 1080,
            left: -86 * loose,
            top: 24 * loose,
            blend: "multiply",
          }}
        >
          {petals.map((d) => (
            <path d={d} fill="#fa5283" />
          ))}
          <path d="M516 554Q560 457 608 523Q641 581 558 642Q486 607 516 554Z" fill="#d73674" />
        </svg>
        <svg
          viewBox="0 0 1080 1080"
          style={{
            position: "absolute",
            width: 1080,
            height: 1080,
            left: 18 * loose,
            top: -80 * loose,
            blend: "multiply",
          }}
        >
          <path
            d="M538 550C464 492 276 419 226 291C286 356 433 401 538 550Z M542 548C583 437 682 326 763 262C699 362 651 468 542 548Z M547 552C691 551 808 524 877 510C780 585 632 596 547 552Z M538 559C578 641 624 733 616 806C556 719 515 646 538 559Z M527 551C404 552 281 588 191 581C281 530 411 516 527 551Z"
            fill="#63b8cc"
          />
          <path d="M526 545Q550 502 581 538Q593 568 550 586Q517 575 526 545Z" fill="#327d9a" />
          <path d="M535 552C530 704 611 827 814 916" fill="none" stroke="#62b2ad" strokeWidth={12} />
        </svg>
      </Stage>
    );
  },
});
