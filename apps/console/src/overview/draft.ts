import type { ContentBlock, TrackContent } from "@riddles/bundle-schema";

type Localized = Record<string, string | string[] | undefined>;

/** Missing translations can wait until publication. Empty entries fail the draft schema. */
function cleanTranslations(field?: Localized): boolean {
  if (!field) return false;
  for (const [language, value] of Object.entries(field)) {
    if (Array.isArray(value)) {
      const answers = value.filter((answer) => answer.trim());
      if (answers.length) field[language] = answers;
      else delete field[language];
    } else if (!value?.trim()) delete field[language];
  }
  return Object.keys(field).length > 0;
}

function requireText(field: Localized | undefined, message: string) {
  if (!cleanTranslations(field)) throw new Error(`${message} in at least one language.`);
}

function prepareBlocks(blocks: ContentBlock[] | undefined, owner: string) {
  blocks?.forEach((block, index) => {
    if (block.type === "paragraph")
      requireText(block.text, `${owner} needs text for paragraph ${index + 1}`);
    else if (!cleanTranslations(block.caption)) delete block.caption;
  });
}

/** Prepare only the copy sent to the API. Leave the editor's incomplete fields intact. */
export function prepareDraft(content: TrackContent): TrackContent {
  const draft = structuredClone(content);
  requireText(draft.name, "The trail needs a name");
  requireText(draft.description, "The trail needs a description");
  requireText(draft.safetyNotes, "The trail needs safety notes");
  for (const media of draft.media) {
    if (!cleanTranslations(media.alt)) delete media.alt;
  }
  draft.legs.forEach((leg, li) => {
    const legName = `Leg ${li + 1}`;
    if (!cleanTranslations(leg.name)) delete leg.name;
    prepareBlocks(leg.intro, `${legName} introduction`);
    prepareBlocks(leg.outro, `${legName} conclusion`);
    for (const waypoint of [leg.start, leg.end]) {
      if (waypoint && !cleanTranslations(waypoint.note)) delete waypoint.note;
    }
    leg.stations.forEach((station, si) => {
      const name = `${draft.legs.length > 1 ? legName + ", " : ""}Station ${si + 1}`;
      requireText(station.title, `${name} needs a title`);
      prepareBlocks(station.intro, name);
      const { reveal, challenge } = station;
      if (reveal.as !== "pin" || reveal.clue?.mediaId)
        requireText(reveal.clue?.text, `${name} needs a clue`);
      else if (!cleanTranslations(reveal.clue?.text)) delete reveal.clue;
      station.hints.forEach((hint, hi) =>
        requireText(hint.text, `${name} needs text for hint ${hi + 1}`),
      );
      if (!challenge) return;
      requireText(challenge.prompt, `${name} needs a question`);
      if (challenge.type === "text") {
        requireText(challenge.accepted, `${name} needs an accepted answer`);
        if (!cleanTranslations(challenge.placeholder)) delete challenge.placeholder;
      } else if (challenge.type === "number") {
        if (!cleanTranslations(challenge.unit)) delete challenge.unit;
      } else {
        challenge.options.forEach((option, oi) =>
          requireText(option.text, `${name} needs text for option ${oi + 1}`),
        );
        if (challenge.type === "multi_choice" && !challenge.correctOptionIds.length)
          throw new Error(`${name} needs at least one option marked correct.`);
      }
    });
  });
  return draft;
}
