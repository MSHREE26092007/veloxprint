import { useId } from "react";
import type { FulfillmentType } from "@/types/print";
import styles from "./PrintScene.module.css";

export type Stage = "placed" | "paid" | "printing" | "ready" | "complete";

const ink = "#262953";
const purple = "#6154ed";

function Tick({ x, y, delay = false }: { x: number; y: number; delay?: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={delay ? styles.arrival : styles.pop}>
        <circle r="22" fill="#098e76" stroke="white" strokeWidth="4" />
        <path d="m-9 0 6 6 12-13" stroke="white" strokeWidth="5" fill="none" />
        <path d="m-27-7-7-3m12-9-5-6m53 16 7-4m-11-7 4-7" stroke="#009e84" strokeWidth="3" />
      </g>
    </g>
  );
}

/** The input and output sit behind separate slots so paper can travel through the rollers. */
export function PrintMachine({ stage }: { stage: Stage }) {
  const slotId = useId();
  const printing = stage === "printing";
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <defs><clipPath id={slotId}><path d="M55 135h150v66H55z" /></clipPath></defs>
      <ellipse cx="128" cy="169" rx="107" ry="10" fill="#48559c" opacity=".22" />
      <g stroke={ink} strokeWidth="3">
        <rect x="65" y="56" width="130" height="44" rx="7" fill="#595a96" />
        <path d="M79 76V42h102v34" fill="#c4c7f9" />
        <g className={printing ? styles.feed : stage === "placed" ? styles.load : undefined}>
          <path d="M87 91V26h68l17 17v48Z" fill="#fff" />
          <path d="M155 26v17h17" fill="#cdcfff" />
          <path d="M101 41h31" stroke={purple} strokeWidth="5" />
          <path d="M101 52h55m-55 9h39" stroke="#afb5df" />
        </g>
        <rect x="58" y="139" width="142" height="31" rx="6" fill={ink} />
        <rect x="36" y="76" width="186" height="86" rx="16" fill="#b2b4f4" />
        <rect x="36" y="76" width="167" height="86" rx="16" fill="#edf0ff" />
        <path d="M38 96V91q0-13 14-13h136q13 0 13 14v4" fill="#fff" stroke="none" />
        <path d="M37 113h184M211 129h4m-4 6h4m-4 6h4" stroke="#7174ad" strokeWidth="2" />
        <rect x="51" y="87" width="51" height="17" rx="5" fill={ink} />
        <path d="M59 96h22" stroke="#5eead4" strokeWidth="4" />
        <circle cx="92" cy="96" r="2" fill="#fff" stroke="none" className={printing ? styles.light : undefined} />
        <circle cx="181" cy="95" r="7" fill="#40d9b7" />
        <path d="M150 96h10" strokeWidth="5" />
        <rect x="65" y="125" width="116" height="31" rx="6" fill={ink} />
        <path d="M75 134h96" stroke="#7877bb" strokeWidth="4" />
        <path d="M76 148h94l12 27H64Z" fill="#696ba4" />
      </g>
      {(printing || stage === "ready") && (
        <g clipPath={`url(#${slotId})`}>
          <g className={printing ? styles.print : styles.wrap}>
            <path d="M82 124h82v23l11 42H71l11-42Z" fill="white" stroke={ink} strokeWidth="2.5" />
            <path d="M88 147h37m-39 9h32" stroke="#acb3db" strokeWidth="3" />
            <path d="M83 178v-13h11v13zm15 0v-8h11v8zm15 0v-17h11v17z" fill={purple} />
            <circle cx="145" cy="163" r="14" fill="#5ed8dd" />
            <path d="M145 163v-14a14 14 0 0 1 14 14Z" fill="#ff7766" />
            <path d="m145 163 14 0a14 14 0 0 1-6 11Z" fill="#ffc455" />
          </g>
        </g>
      )}
      {stage === "placed" && <Tick x={184} y={52} />}
      {stage === "paid" && (
        <g transform="translate(190 47)">
          <g className={styles.pop}>
            <circle r="25" fill="#ffae37" stroke={ink} strokeWidth="3" />
            <circle r="20" fill="#ffdf71" stroke="#fff1be" strokeWidth="3" />
            <path d="M-8-10H8m-16 6H8m-11-6c11 0 10 12-2 12h-2l11 10" fill="none" stroke={ink} strokeWidth="3" />
          </g>
        </g>
      )}
    </g>
  );
}

function Town() {
  return (
    <>
      <circle cx="393" cy="61" r="41" fill="#fff4b8" opacity=".55" />
      <circle cx="393" cy="61" r="32" fill="#ffcf69" />
      <g fill="#fff" opacity=".9" className={styles.clouds}>
        <path d="M220 49q0-13 15-12 13-30 37-4 16-6 22 9 9 0 11 7Z" />
        <path d="M355 79q2-9 13-9 15-27 34-5 14-4 24 14Z" />
        <path d="M-9 55q9-19 24-12 17-32 40-5 13-2 20 17Z" />
        <path d="M534 36q2-9 15-10 13-20 30-4 13-7 24 14Z" />
      </g>
      <path d="M0 104Q77 77 134 112T268 108Q355 64 470 109T640 92v74H0Z" fill="#bfcaf6" />
      <g fill="#a6b7ef">
        {[42, 64, 34, 57, 32, 72, 55, 36, 62, 46, 80, 42].map((h, i) => (
          <g key={i} transform={`translate(${188 + i * 25} ${151 - h})`}>
            <rect width="24" height={h} rx="2" />
            <path d="M5 9h3m6 0h3M5 17h3m6 0h3" stroke="#dfe5ff" strokeWidth="3" />
          </g>
        ))}
      </g>
      <path d="M0 122q58-39 161-2t182 8q57-27 120-10t177-6v58H0Z" fill="#8ed7c8" />
      <path d="M0 126q99-16 195 7t218-3q141-17 227 6v40H0Z" fill="#60b5ab" />
      {[23, 248, 414, 611].map((x, i) => (
        <g key={x} transform={`translate(${x} 156) scale(${i === 1 ? .64 : 1})`}>
          <rect x="-17" y="-76" width="34" height="60" rx="17" fill="#249791" />
          <path d="M0-75a17 17 0 0 0-17 17v25q0 13 17 17Z" fill="#47c1a7" />
          <path d="M0 0v-51m0 24-9-10m9-3 8-8" fill="none" stroke="#296275" strokeWidth="3" />
        </g>
      ))}
      <path d="M0 155h640v55H0Z" fill="#dfe4fc" />
      <path d="M0 155h640" stroke="#fff" strokeWidth="5" />
      <path d="M0 181h640" stroke="#fff" strokeDasharray="26 18" strokeWidth="4" />
    </>
  );
}

function Destination({ delivery }: { delivery: boolean }) {
  return (
    <g transform="translate(449 0)" stroke={ink} strokeWidth="3">
      <ellipse cx="69" cy="158" rx="90" ry="7" fill="#48559c" opacity=".2" stroke="none" />
      {delivery ? (
        <>
          <path d="M104 83V49h17v53" fill="#ed8573" />
          <path d="M17 155V91l52-44 52 44v64Z" fill="#fff0ce" />
          <path d="M16 97 69 54l51 42v12L69 67l-53 42Z" fill="#edc8a8" stroke="none" />
          <path d="M4 91 69 38l65 53-8 10-57-46-57 46Z" fill="#ff7861" />
          <path d="M40 155v-43q0-8 8-8h19q8 0 8 8v43Z" fill={purple} />
          <circle cx="66" cy="131" r="2" fill="white" stroke="none" />
          <rect x="86" y="105" width="23" height="28" rx="3" fill="#94ddf4" />
          <path d="M97 105v28m-11-14h23" strokeWidth="2" />
          <circle cx="69" cy="82" r="8" fill="#94ddf4" />
          <path d="M32 155h51v6H32z" fill="#efb78b" />
        </>
      ) : (
        <>
          <rect x="6" y="58" width="125" height="98" rx="5" fill="#ffefcf" />
          <rect x="3" y="48" width="131" height="31" rx="6" fill="#4642b8" />
          <text x="68" y="69" textAnchor="middle" fill="white" stroke="none" fontSize="16" fontWeight="900" letterSpacing="2">VELOX</text>
          <path d="M18 100h62v36H18zM92 100h26v56H92z" fill="#acdcfa" />
          <path d="m25 130 22-23m-9 23 16-17" stroke="white" />
          <path d="M12 135h73v7H12Z" fill="#ff9978" />
          {Array.from({ length: 7 }, (_, i) => (
            <path key={i} d={`M${7 + i * 17.5} 78h17.5L${-5 + (i + 1) * 21} 95a10.5 10.5 0 0 1-21 0Z`}
              fill={i % 2 ? "#fff8eb" : "#ff806b"} strokeWidth="2" />
          ))}
        </>
      )}
      <path d="M104 157q-4-20 10-19 8-24 24-5 17-2 14 24Z" fill="#49c6a3" stroke="#267d80" strokeWidth="2" />
    </g>
  );
}

function Parcel() {
  return (
    <g stroke={ink} strokeWidth="3">
      <rect width="48" height="36" rx="4" fill="#ffbc64" />
      <path d="M2 26h44v8H2Z" fill="#ec8d48" stroke="none" />
      <path d="M18 1h12v15l-6-4-6 4Z" fill="#fff3c2" stroke="none" />
      <path d="M8 27h8" strokeWidth="2" />
    </g>
  );
}

function Scooter({ arrived, moving }: { arrived: boolean; moving: boolean }) {
  return (
    <g transform={`translate(${arrived ? 386 : 242} 186)`}>
      <g className={moving ? styles.ride : undefined}>
        <ellipse cx="63" cy="1" rx="82" ry="6" fill="#8994cc" opacity=".45" />
        <g stroke={ink} strokeWidth="3.5">
          {[21, 112].map(x => (
            <g key={x} transform={`translate(${x} -15)`}>
              <circle r="16" fill={ink} /><circle r="11" fill="#dbdbfa" />
              <path d="M0-9V9M-9 0H9" className={moving ? styles.spin : undefined} />
            </g>
          ))}
          <path d="M0-20q1-30 28-30h22q9 1 11 13l4 10h16q14-3 8-25l-5-10h13l14 29q-9 3-17 17H54q-8-8-17-8H8Z" fill="#ff7258" />
          <path d="M92-25q12-24 37-7l3 8q-20-6-40 2Z" fill="#ff9272" />
          <path d="M87-59h17v-13H84Z" fill="#fff1b0" />
          <path d="M11-49h47" strokeWidth="9" />
          <g transform="translate(-9 -84) scale(.9)"><g className={arrived ? undefined : styles.loadBike}><Parcel /></g></g>
          <path d="M50-56q3-23 15-33l12 6-5 32Z" fill={purple} />
          <path d="M60-70q2 17 29 4" strokeWidth="11" fill="none" />
          <path d="M61-70q3 15 24 4" stroke="#847afe" strokeWidth="5" fill="none" />
          <path d="M54-51h19q8 0 3 10l-5 12h7" strokeWidth="11" fill="none" />
          <path d="M63-96v-10h24v11q0 11-9 11H66Z" fill="#ffba86" />
          <path d="M61-91q-12-20 6-26 17-5 23 13H77v13Z" fill="#ffb637" />
          <path d="M62-105q2-6 9-6" stroke="white" strokeWidth="2" />
          <path d="M13-36h17" stroke="white" />
        </g>
      </g>
    </g>
  );
}

export function PrintScene({ method, stage, preview }: { method: FulfillmentType; stage: Stage; preview: boolean }) {
  const sky = useId();
  const delivery = method === "delivery";
  const complete = stage === "complete";
  const packed = stage === "ready" || complete;
  // A moving rider illustrates the tour only. The shop reports readiness and handover, not GPS.
  const riding = preview && delivery && complete;
  return (
    <svg viewBox="0 0 640 204" className="block w-full" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={sky} x2="0" y2="1">
          <stop stopColor="#c4d9ff" /><stop offset="1" stopColor="#fdf5ff" />
        </linearGradient>
      </defs>
      <path d="M0 0h640v204H0Z" fill={`url(#${sky})`} />
      <Town />
      <path d="M202 64Q320-19 459 50" fill="none" stroke="#695ed6" strokeWidth="3" strokeDasharray="5 9" className={styles.route} />
      <Destination delivery={delivery} />
      <PrintMachine stage={stage} />
      {packed && delivery && preview && <Scooter arrived={complete} moving={riding} />}
      {packed && (!delivery || !preview) && (
        <g transform={`translate(${delivery && !complete ? 262 : 436} 129) scale(1.4)`}>
          <g className={complete ? undefined : delivery ? styles.pack : styles.counter}><Parcel /></g>
        </g>
      )}
      {complete ? <Tick x={513} y={46} delay={riding} /> : (
        <g transform="translate(455 42)">
          <path d="M0 20C-4 15-16 5-16-4a16 16 0 0 1 32 0C16 5 4 15 0 20Z" fill={purple} stroke="white" strokeWidth="3" />
          <circle cy="-3" r="6" fill="white" />
        </g>
      )}
    </svg>
  );
}
