import assert from "node:assert/strict";
import test from "node:test";
import { validateDocument } from "@riddles/bundle-schema";
import { blankChallenge } from "../src/model.ts";
import { prepareDraft } from "../src/overview/draft.ts";
import { addPoint, newWalk, toDraft } from "../src/walk/model.ts";

function draft() {
  const walk = { ...newWalk(), name: "Garden" };
  const first = addPoint(walk, "station", { lat: 32, lng: 34, accuracy: 8 });
  const content = toDraft(addPoint(first, "station", { lat: 32.001, lng: 34, accuracy: 8 }));
  return { content, station: content.legs[0].stations[1]! };
}

test("a one-language text riddle saves as a draft and reports missing translations before publish", () => {
  const { content, station } = draft();
  const challenge = (station.challenge = blankChallenge("text"));
  assert.equal(challenge.type, "text");
  challenge.prompt.en = "  How many trees?  ";
  challenge.accepted.en = ["3", "", "   ", "three"];
  challenge.placeholder = { en: "", he: " " };
  station.authoringNotes = "  Check in spring ";
  const original = structuredClone(content);
  const ready = prepareDraft(content);
  const saved = ready.legs[0].stations[1]!;
  assert.equal(saved.authoringNotes, station.authoringNotes);
  assert.equal(saved.challenge?.type, "text");
  assert.deepEqual(saved.challenge.prompt, { en: challenge.prompt.en });
  assert.deepEqual(saved.challenge.accepted, { en: ["3", "three"] });
  assert.ok(!("placeholder" in saved.challenge));
  const report = validateDocument("content", ready);
  assert.deepEqual(report.schema, []);
  assert.deepEqual(
    report.errors,
    ["prompt", "accepted"].map((field) => ({
      path: `/legs/0/stations/1/challenge/${field}`,
      message: "missing language: he",
    })),
  );
  assert.deepEqual(prepareDraft(ready), ready);
  assert.deepEqual(content, original);
});

test("only empty translations are omitted, including optional fields and other languages", () => {
  const { content, station } = draft();
  const leg = content.legs[0];
  leg.start = {
    location: leg.stations[0].location,
    note: { he: " ", en: "" },
    authoringNotes: "Meeting point",
  };
  leg.name = { he: "", en: "North", fr: "Nord" };
  content.description.en = "";
  station.intro = [{ type: "paragraph", text: { en: "Garden", he: "" } }];
  station.reveal = { as: "both", clue: { text: { en: "", he: "רמז" } } };
  station.hints = [{ text: { he: " ", en: "Count twice" }, cost: 0 }];
  const challenge = (station.challenge = blankChallenge("number"));
  assert.equal(challenge.type, "number");
  challenge.prompt.he = "כמה?";
  challenge.unit = { en: "" };
  const ready = prepareDraft(content);
  const savedLeg = ready.legs[0];
  const saved = savedLeg.stations[1]!;
  assert.deepEqual(validateDocument("content", ready).schema, []);
  assert.deepEqual(savedLeg.name, { en: "North", fr: "Nord" });
  assert.deepEqual(savedLeg.start, {
    location: leg.start.location,
    authoringNotes: "Meeting point",
  });
  assert.deepEqual(saved.intro, [{ type: "paragraph", text: { en: "Garden" } }]);
  assert.deepEqual(saved.reveal.clue?.text, { he: "רמז" });
  assert.deepEqual(saved.hints[0]?.text, { en: "Count twice" });
  assert.equal(saved.challenge?.type, "number");
  assert.equal(saved.challenge.answer, 0);
  assert.ok(!("unit" in saved.challenge));
});

test("fully blank required fields identify the station and preserve unsaved changes", () => {
  const { content, station } = draft();
  const challenge = (station.challenge = blankChallenge("text"));
  assert.equal(challenge.type, "text");
  challenge.prompt.en = "  ";
  assert.throws(() => prepareDraft(content), /Station 2 needs a question in at least one language/);
  assert.equal(challenge.prompt.en, "  ");
  challenge.prompt.he = "כמה?";
  assert.throws(() => prepareDraft(content), /Station 2 needs an accepted answer/);
  challenge.accepted.he = ["אחד"];
  station.hints = [{ text: {}, cost: 0 }];
  assert.throws(() => prepareDraft(content), /Station 2 needs text for hint 1/);
  station.hints = [];
  station.reveal = { as: "clue" };
  assert.throws(() => prepareDraft(content), /Station 2 needs a clue/);
});

test("choice options and their correct IDs survive partial translation", () => {
  const { content, station } = draft();
  const challenge = (station.challenge = blankChallenge("multi_choice"));
  assert.equal(challenge.type, "multi_choice");
  challenge.prompt.en = "Which trees?";
  challenge.options[0].text.en = "Elm";
  assert.throws(() => prepareDraft(content), /Station 2 needs text for option 2/);
  challenge.options[1].text.en = "Oak";
  const ready = prepareDraft(content);
  assert.deepEqual(validateDocument("content", ready).schema, []);
  const saved = ready.legs[0].stations[1]?.challenge;
  assert.equal(saved?.type, "multi_choice");
  assert.deepEqual(
    saved.options.map((o) => o.text),
    [{ en: "Elm" }, { en: "Oak" }],
  );
  assert.deepEqual(saved.correctOptionIds, challenge.correctOptionIds);
  challenge.correctOptionIds.pop();
  assert.throws(() => prepareDraft(content), /Station 2 needs at least one option marked correct/);
});
