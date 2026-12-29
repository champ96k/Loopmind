import React, { useRef } from "react";
import s from "./scene3d.module.css";

const PLATES = [
  { name: "RECORD", z: -111 },
  { name: "VERIFY", z: -37 },
  { name: "REMEMBER", z: 37 },
  { name: "RECALL", z: 111 },
];

const nodes = [[22, 30], [60, 18], [78, 52], [40, 66], [16, 78]];
const edges = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 3]];

function PlateBody({ i }) {
  if (i === 0) {
    return (
      <div className={s.dots}>
        {Array.from({ length: 25 }).map((_, n) => (
          <i key={n} style={{ animationDelay: `${(n % 7) * 0.23 + Math.floor(n / 5) * 0.11}s` }} />
        ))}
      </div>
    );
  }
  if (i === 1) {
    return (
      <div className={s.checks}>
        {[0, 1, 2].map((n) => (
          <div key={n} className={s.checkRow} style={{ animationDelay: `${n * 0.6}s` }}>
            <b />
            <span />
          </div>
        ))}
      </div>
    );
  }
  if (i === 2) {
    return (
      <div className={s.graph}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {edges.map(([a, b], n) => (
            <line key={n} x1={nodes[a][0]} y1={nodes[a][1]} x2={nodes[b][0]} y2={nodes[b][1]} />
          ))}
        </svg>
        {nodes.map(([x, y], n) => (
          <i key={n} style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${n * 0.35}s` }} />
        ))}
      </div>
    );
  }
  return (
    <div className={s.note}>
      <span style={{ width: "86%" }} />
      <span style={{ width: "62%" }} />
      <span style={{ width: "74%" }} />
      <em>AGENTS.md</em>
    </div>
  );
}

export default function Scene3D() {
  const ref = useRef(null);
  const move = (e) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--tz", `${px * 26}deg`);
    el.style.setProperty("--tx", `${py * -14}deg`);
  };
  const leave = () => {
    ref.current?.style.setProperty("--tz", "0deg");
    ref.current?.style.setProperty("--tx", "0deg");
  };
  return (
    <div className={s.stage} ref={ref} onMouseMove={move} onMouseLeave={leave} aria-hidden="true">
      <div className={s.world}>
        <div className={s.spin}>
          <div className={s.floor} />
          {[[-140, -140], [140, -140], [140, 140], [-140, 140]].map(([x, y], n) => (
            <div key={n} className={s.post} style={{ left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)` }} />
          ))}
          <div className={s.ring} />
          <div className={s.ring2} />
          {PLATES.map((p, i) => (
            <div key={p.name} className={s.plate} style={{ transform: `translateZ(${p.z}px)` }}>
              <PlateBody i={i} />
              <span className={s.tag}>{`0${i + 1} ${p.name}`}</span>
            </div>
          ))}
          <div className={s.packet}>
            <i />
          </div>
        </div>
      </div>
    </div>
  );
}
