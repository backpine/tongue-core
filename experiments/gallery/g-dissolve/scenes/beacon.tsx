import { now, scene, Stage, t } from "@tongue-core/film";
export default scene({
  name: "beacon",
  props: { night: t.boolean(), length: t.number() },
  duration: ({ length }) => length,
  render: ({ night }) => {
    const sky = night ? "#152e48" : "#f0ba8f";
    const sea = night ? "#24475d" : "#739d9e";
    const roof = night ? "#402f39" : "#a95140";
    const dark = night ? "#122d39" : "#3e5b53";
    return (
      <Stage style={{ background: sky }}>
        <svg viewBox="0 0 1080 1080" style={{ width: 1080, height: 1080 }}>
          <path
            d={
              night
                ? "M813 169 a65 65 0 1 0 62 78 Q808 269 813 169Z"
                : "M280 262a81 81 0 1 0 162 0a81 81 0 1 0 -162 0Z"
            }
            fill={night ? "#f6df9f" : "#f8dc94"}
          />
          {night
            ? Array.from({ length: 36 }, (_, i) => {
                const x = (i * 239 + 81) % 1070,
                  y = (i * i * 19 + 47) % 475;
                return <path d={`M${x} ${y - 3}l2 3l-2 4l-2 -4Z`} fill="#e7d8af" />;
              })
            : null}
          <path
            d="M0 662 Q205 614 380 652 T710 633 Q901 605 1080 648 V1080H0Z"
            fill={night ? "#334d60" : "#a4ada1"}
          />
          <path d="M0 684 Q367 675 729 686 T1080 680 V1080H0Z" fill={sea} />
          {Array.from({ length: 7 }, (_, i) => (
            <path
              d={`M${70 + i * 84} ${744 + i * 33}q57 -8 122 0t103 0`}
              stroke={night ? "#39596c" : "#a9c6b9"}
              strokeWidth={4}
              fill="none"
            />
          ))}
          <path d="M0 863Q227 815 404 801L524 733L676 723L784 751L913 766L1080 836V1080H0Z" fill={dark} />
          <path d="M545 741L580 401H659L697 742Q624 756 545 741Z" fill={night ? "#a7aa96" : "#fff2cc"} />
          <path d="M564 556L572 482L666 483L675 556Z" fill={roof} />
          <path d="M554 665L562 601L680 599L688 665Z" fill={roof} />
          <path
            d="M575 404V348H663V404Z"
            fill={night ? "#ffd77d" : "#9cbbaf"}
            stroke={dark}
            strokeWidth={8}
          />
          {night ? (
            <path d={`M619 377 L0 ${260 + now().frame / 4}V490Z`} fill="rgba(255,213,128,0.34)" />
          ) : null}
          <path d="M567 348L617 309L671 348Z" fill={roof} stroke={dark} strokeWidth={6} />
          <path d="M567 405H672 M618 352V400 M617 306V289" stroke={dark} strokeWidth={7} />
          <path d="M600 741V704Q616 681 633 704V745Z" fill={dark} />
        </svg>
      </Stage>
    );
  },
});
