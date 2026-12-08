import { Mask, now, scene, Stage } from "@tongue-core/film";
import { chapel } from "../assets.ts";

// Photo and elevation share the exact crop, including the cross and stair nosings.
const outlines = [
  "M392 340L393 246L419 231L422 21L428 20L516 144L537 98L544 97L544 133L558 133L558 97L564 98L587 144L674 17L681 18L686 232L711 245L716 338Z",
  "M419 231L418 340M428 21L427 336M516 144L516 197L435 231L435 337M545 133L545 208L440 303L440 337M558 133L558 209L668 303L669 338M587 144L587 195L674 229L674 337M674 21L676 228",
  "M440 303L482 303L547 244L558 244L625 302L668 303M482 303V336H625V302M528 336V270H574V336M545 207L546 244M559 208L558 244M551 133V40M534 57H567",
  "M332 342L409 339L715 339M475 343L643 343L644 349H472ZM469 350H646L648 356H466ZM464 357H650L653 364H459ZM455 365H657L662 372H450Z",
  "M366 342L369 278M366 321Q345 308 359 227L371 164Q381 221 380 282Q380 306 366 321Z",
];
export default scene({
  name: "elevation",
  props: {},
  duration: 108,
  render: () => {
    const time = now();
    const reveal = time.progress(8, 49, "glide") - time.progress(74, 106, "glide");
    const x = -140 + 1360 * reveal;
    return (
      <Stage style={{ background: "#174467" }}>
        <svg viewBox="317 0 408 408" style={{ width: 1080, height: 1080 }}>
          {Array.from({ length: 22 }, (_, i) => (
            <path d={`M317 ${i * 20}H725 M${317 + i * 20} 0V408`} stroke="#3b6580" strokeWidth={0.36} />
          ))}
          {outlines.map((d) => (
            <path d={d} fill="none" stroke="#e1f1df" strokeWidth={1.3} strokeJoin="round" />
          ))}
          <path
            d="M391 342H725 M425 10V355 M680 10V355 M405 20H700 M370 385H715"
            fill="none"
            stroke="#83b2c2"
            strokeWidth={0.65}
          />
        </svg>
        <Mask
          by={
            <svg viewBox="0 0 1080 1080" style={{ width: 1080, height: 1080 }}>
              <path d={`M0 0 H${x + 105} L${x - 105} 1080 H0Z`} fill="#fff" />
            </svg>
          }
        >
          <img
            src={chapel}
            style={{
              position: "absolute",
              left: (-317 * 1080) / 408,
              top: 0,
              width: (725 * 1080) / 408,
              height: 1080,
            }}
          />
        </Mask>
      </Stage>
    );
  },
});
