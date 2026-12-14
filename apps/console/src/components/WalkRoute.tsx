import type { RouteType } from "../walk/model.ts";

const choices = [
  { route: "loop", name: "Loop", detail: "Return to the starting point." },
  { route: "point-to-point", name: "Point to point", detail: "Finish somewhere else." },
] as const;

/** The same two shapes appear on the opening cards and on the switch during a walk. */
export function RouteSketch({ loop }: { loop: boolean }) {
  return (
    <svg viewBox="0 0 108 88" fill="none" aria-hidden="true">
      <path
        d="M-3 23Q14 4 39 13T83 8T122 10M-5 32Q15 12 39 21T86 16T121 19M-6 77Q18 62 41 74T86 67T118 63M-5 86Q19 71 41 83T88 75T117 73"
        stroke="#ccdfce"
        strokeWidth="1.6"
      />
      <path
        d={
          loop
            ? "M23 62C-2 38 43 6 62 22S103 38 84 61S42 81 23 62Z"
            : "M18 65C42 70 25 31 53 44S75 71 90 25"
        }
        stroke="#1f5e3b"
        strokeWidth="3.5"
        strokeDasharray="4 6"
        strokeLinecap="round"
      />
      {loop ? (
        <>
          <path
            d="M53 13L63 22L50 26"
            stroke="#1f5e3b"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="84" cy="61" r="5" fill="white" stroke="#1f5e3b" strokeWidth="3" />
        </>
      ) : (
        <>
          <circle cx="18" cy="65" r="7" fill="#1f5e3b" stroke="white" strokeWidth="3" />
          <circle cx="53" cy="44" r="5" fill="white" stroke="#1f5e3b" strokeWidth="3" />
        </>
      )}
      <g transform={loop ? "translate(23 61)" : "translate(90 30)"}>
        <path
          d="M0 2C-4-4-13-12-13-19a13 13 0 0 1 26 0C13-12 4-4 0 2Z"
          fill="#b35d10"
          stroke="white"
          strokeWidth="2.5"
        />
        <circle cy="-19" r="4.5" fill="white" />
      </g>
    </svg>
  );
}

interface Props {
  route?: RouteType;
  onChoose: (route: RouteType) => void;
  disabled: boolean;
}

export function WalkRoute({ route, onChoose, disabled }: Props) {
  return (
    <div className={route ? "walk-switch" : "walk-choices"} role="group" aria-label="Trail shape">
      {choices.map((choice) => (
        <button
          type="button"
          key={choice.route}
          disabled={disabled}
          aria-pressed={route && route === choice.route}
          onClick={() => onChoose(choice.route)}
        >
          {route ? (
            <svg
              width="23"
              height="22"
              viewBox="0 0 24 22"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {choice.route === "loop" ? (
                <path d="M5 14a8 8 0 1 1 4 4.5M4 9v6h6" />
              ) : (
                <>
                  <circle cx="4" cy="16" r="2.5" />
                  <path d="M7 16h8a2.5 2.5 0 0 0 0-5H9a3 3 0 0 1 0-6h12m-3-3 3 3-3 3" />
                </>
              )}
            </svg>
          ) : (
            <RouteSketch loop={choice.route === "loop"} />
          )}
          <span>
            {choice.name}
            {!route && <small>{choice.detail}</small>}
          </span>
          {!route && <span aria-hidden="true">›</span>}
        </button>
      ))}
    </div>
  );
}
