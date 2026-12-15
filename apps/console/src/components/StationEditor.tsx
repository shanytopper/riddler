import { useId, useState } from "react";
import type { EditStation } from "../model.ts";
import { RADIUS_DEFAULT, RADIUS_MAX, RADIUS_MIN, clampRadius, hasGps, setGps } from "../model.ts";
import { validLocation } from "../walk/location.ts";
import { ChallengeEditor } from "./ChallengeEditor.tsx";
import { FieldNote } from "./FieldNote.tsx";
import { LocalizedField } from "./LocalizedField.tsx";
import { StationMap, type ContextPin } from "./StationMap.tsx";
import "./StationEditor.css";

const sections = {
  riddle: "Riddle",
  location: "Location",
  story: "Story & clues",
} as const;
type Section = keyof typeof sections;

interface Props {
  initialSection?: Section;
  station: EditStation;
  index: number;
  count: number;
  languages: readonly string[];
  /** The other stations, for orientation on this station's map. */
  context: ContextPin[];
  /** A fallback position (the leg's centre) for a station that has no location yet. */
  center: { lat: number; lng: number };
  update: (fn: (station: EditStation) => void) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

export function StationEditor({
  station,
  index,
  count,
  languages,
  context,
  center,
  update,
  onMove,
  onRemove,
  initialSection = "riddle",
}: Props) {
  const [section, setSection] = useState<Section>(initialSection);
  const fields = { station, languages, update };
  return (
    <div className="station-focus card">
      <LocalizedField
        label="Station title"
        value={station.title}
        languages={languages}
        onChange={(lang, text) => update((s) => void (s.title[lang] = text))}
      />
      <FieldNote
        value={station.authoringNotes}
        onChange={(value) =>
          update((s) => {
            if (value) s.authoringNotes = value;
            else delete s.authoringNotes;
          })
        }
      />

      <div className="station-sections" role="group" aria-label="Station sections">
        {(Object.keys(sections) as Section[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={section === key}
            onClick={() => setSection(key)}
          >
            {sections[key]}
          </button>
        ))}
      </div>

      <section aria-label={sections[section]}>
        {section === "riddle" && <RiddleEditor {...fields} />}
        {section === "location" && (
          <LocationEditor
            station={station}
            update={update}
            index={index}
            center={center}
            context={context}
          />
        )}
        {section === "story" && <StoryEditor {...fields} />}
      </section>

      <div className="station-manage" role="group" aria-label="Manage station">
        <button type="button" disabled={index === 0} onClick={() => onMove(-1)}>
          <span aria-hidden="true">↑ </span>Move earlier
        </button>
        <button type="button" disabled={index === count - 1} onClick={() => onMove(1)}>
          <span aria-hidden="true">↓ </span>Move later
        </button>
        <button
          type="button"
          className="ghost"
          disabled={count === 1}
          title={count === 1 ? "A trail needs at least one station" : undefined}
          onClick={onRemove}
        >
          Remove station
        </button>
      </div>
    </div>
  );
}

type StationFields = Pick<Props, "station" | "languages" | "update">;

function RiddleEditor({ station, languages, update }: StationFields) {
  const id = useId();
  const totalCost = station.hints.reduce((sum, hint) => sum + hint.cost, 0);
  return (
    <>
      <ChallengeEditor
        challenge={station.challenge}
        languages={languages}
        update={(fn) => update((s) => s.challenge && fn(s.challenge))}
        setChallenge={(next) =>
          update((s) => {
            s.challenge = next;
            if (next === null) {
              s.points = 0;
              s.hints = [];
            }
          })
        }
      />
      {station.challenge && (
        <>
          <h2>Points &amp; hints</h2>
          <div className="station-number field">
            <label htmlFor={id}>Points</label>
            <input
              id={id}
              type="number"
              min={0}
              max={1000}
              inputMode="numeric"
              value={station.points}
              onChange={(e) => {
                const points = toPoints(e.target.valueAsNumber);
                update((s) => void (s.points = points));
              }}
            />
          </div>
          <p className="small muted">
            Players spend points to reveal hints in order. With no hints, they can give up
            immediately.
          </p>
          {station.hints.map((hint, i) => (
            <div className="station-item" key={i}>
              <LocalizedField
                label={`Hint ${i + 1}`}
                value={hint.text}
                languages={languages}
                onChange={(lang, text) =>
                  update((s) => {
                    const target = s.hints[i];
                    if (target) target.text[lang] = text;
                  })
                }
              />
              <div className="station-item-bar">
                <label className="actions">
                  Cost
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    inputMode="numeric"
                    aria-label={`Hint ${i + 1} cost`}
                    value={hint.cost}
                    onChange={(e) => {
                      const cost = toPoints(e.target.valueAsNumber);
                      update((s) => {
                        const target = s.hints[i];
                        if (target) target.cost = cost;
                      });
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="small ghost"
                  aria-label={`Remove hint ${i + 1}`}
                  onClick={() => update((s) => void s.hints.splice(i, 1))}
                >
                  Remove hint
                </button>
              </div>
            </div>
          ))}
          {totalCost > station.points && (
            <p className="small banner warn">
              Hints cost {totalCost} points in total, more than this riddle awards.
            </p>
          )}
          {station.hints.length < 3 ? (
            <button
              type="button"
              className="small"
              onClick={() =>
                update((s) => void s.hints.push({ text: { he: "", en: "" }, cost: 20 }))
              }
            >
              Add hint
            </button>
          ) : (
            <span className="small muted">Up to three hints.</span>
          )}
        </>
      )}
    </>
  );
}

// Points and hint costs share the same integer bounds in the bundle schema.
function toPoints(value: number) {
  return Number.isFinite(value) ? Math.min(1000, Math.max(0, Math.round(value))) : 0;
}

function LocationEditor({
  station,
  index,
  context,
  center,
  update,
}: Pick<Props, "station" | "index" | "context" | "center" | "update">) {
  const id = useId();
  const loc = station.location ?? center;
  const radius = hasGps(station) ? (station.arrival.radiusMeters ?? RADIUS_DEFAULT) : null;
  function move(lat: number, lng: number) {
    if (validLocation(lat, lng)) update((s) => void (s.location = { lat, lng }));
  }
  return (
    <>
      <div className="row">
        <div className="field">
          <label htmlFor={id + "-lat"}>Latitude</label>
          <input
            id={id + "-lat"}
            type="number"
            step="any"
            min={-90}
            max={90}
            value={loc.lat}
            onChange={(e) => move(e.target.valueAsNumber, loc.lng)}
          />
        </div>
        <div className="field">
          <label htmlFor={id + "-lng"}>Longitude</label>
          <input
            id={id + "-lng"}
            type="number"
            min={-180}
            max={180}
            step="any"
            value={loc.lng}
            onChange={(e) => move(loc.lat, e.target.valueAsNumber)}
          />
        </div>
      </div>
      <StationMap
        label={String(index + 1)}
        location={loc}
        context={context}
        radiusMeters={radius}
        onMove={move}
      />
      <p className="muted small">
        Drag the pin, tap the map or enter coordinates to move the station.
      </p>
      <h2>Arrival</h2>
      <ArrivalEditor station={station} update={update} />
    </>
  );
}

function StoryEditor({ station, languages, update }: StationFields) {
  return (
    <>
      <h2>Story on arrival</h2>
      <p className="small muted">Players read these paragraphs before the riddle.</p>
      {station.intro?.map(
        (block, i) =>
          block.type === "paragraph" && (
            <div key={i} className="station-item">
              <LocalizedField
                label={`Paragraph ${i + 1}`}
                value={block.text}
                languages={languages}
                multiline
                onChange={(lang, text) =>
                  update((s) => {
                    const p = s.intro?.[i];
                    if (p?.type === "paragraph") (p.text ??= {})[lang] = text;
                  })
                }
              />
              <button
                type="button"
                className="small ghost"
                aria-label={`Remove paragraph ${i + 1}`}
                onClick={() => update((s) => void s.intro?.splice(i, 1))}
              >
                Remove paragraph
              </button>
            </div>
          ),
      )}
      <button
        type="button"
        className="small"
        onClick={() =>
          update((s) => void (s.intro ??= []).push({ type: "paragraph", text: { he: "", en: "" } }))
        }
      >
        Add paragraph
      </button>
      <h2>Finding this station</h2>
      <RevealEditor station={station} languages={languages} update={update} />
    </>
  );
}

function ArrivalEditor({ station, update }: Pick<Props, "station" | "update">) {
  const id = useId();
  const gps = hasGps(station);
  const radius = station.arrival.radiusMeters ?? RADIUS_DEFAULT;
  // What the operator is typing, while the field has focus. Clamping every keystroke would turn
  // "150" into 500 (the "1" becomes 10, then "105", then "1050"), so an out-of-range partial value
  // stays on screen and is clamped into the model on blur; in-range values apply as typed.
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <div>
      <label className="actions">
        <input
          type="checkbox"
          checked={gps}
          onChange={(e) => {
            const checked = e.target.checked;
            update((s) => setGps(s, checked));
          }}
        />
        Verify arrival by GPS
      </label>
      {gps ? (
        <div className="field" style={{ maxWidth: 160, marginTop: 8 }}>
          <label htmlFor={id}>Radius (m)</label>
          <input
            id={id}
            type="number"
            min={RADIUS_MIN}
            max={RADIUS_MAX}
            step={1}
            value={draft ?? radius}
            onChange={(e) => {
              setDraft(e.target.value);
              const r = e.target.valueAsNumber;
              if (Number.isFinite(r) && r >= RADIUS_MIN && r <= RADIUS_MAX)
                update((s) => void (s.arrival.radiusMeters = clampRadius(r)));
            }}
            onBlur={(e) => {
              setDraft(null);
              const r = e.target.valueAsNumber;
              // Only write a real change — a plain focus/blur must not dirty the draft or clear
              // a validation report.
              if (Number.isFinite(r) && clampRadius(r) !== radius)
                update((s) => void (s.arrival.radiusMeters = clampRadius(r)));
            }}
          />
        </div>
      ) : null}
      <p className="muted small">
        {gps
          ? "Players get an arrival prompt inside the radius. Try 30 m for a courtyard or 100–500 m for a large area."
          : null}{" "}
        Players can always check in manually.
      </p>
    </div>
  );
}

function RevealEditor({ station, languages, update }: StationFields) {
  const id = useId();
  return (
    <div>
      <div className="row">
        <div className="field">
          <label htmlFor={id}>Show this station as</label>
          <select
            id={id}
            value={station.reveal.as}
            onChange={(e) => {
              const as = e.target.value as EditStation["reveal"]["as"];
              update((s) => void (s.reveal.as = as));
            }}
          >
            <option value="pin">Pin on the map</option>
            <option value="clue">Clue text</option>
            <option value="both">Both</option>
          </select>
        </div>
        <label className="actions" style={{ alignSelf: "end", marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={station.reveal.distanceFeedback ?? false}
            onChange={(e) => {
              const checked = e.target.checked;
              update((s) => void (s.reveal.distanceFeedback = checked));
            }}
          />
          Show distance while approaching
        </label>
      </div>
      {station.reveal.as !== "pin" ? (
        <LocalizedField
          label="Clue"
          value={station.reveal.clue?.text}
          languages={languages}
          multiline
          onChange={(lang, text) =>
            update((s) => void ((s.reveal.clue ??= { text: {} }).text[lang] = text))
          }
        />
      ) : null}
      <p className="small muted">
        When stations unlock one by one, the first station always appears as a pin.
      </p>
    </div>
  );
}
