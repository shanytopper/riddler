import { useId } from "react";
import { isComplete, isRtl, languageName, type Loc } from "../model.ts";

interface Props {
  label: string;
  value: Loc | undefined;
  languages: readonly string[];
  onChange: (lang: string, text: string) => void;
  multiline?: boolean;
  placeholder?: string;
  /** The field may be left out entirely; blank in every language is then fine, not "incomplete". */
  optional?: boolean;
}

/** Give longer translations a full line on narrow screens. */
export function LocalizedField({
  label,
  value,
  languages,
  onChange,
  multiline,
  placeholder,
  optional,
}: Props) {
  const id = useId();
  const blank = languages.every((l) => (value?.[l] ?? "").trim().length === 0);
  const complete = (optional && blank) || isComplete(value, languages);
  return (
    <div className="field">
      <label htmlFor={`${id}-${languages[0]}`}>
        {label} {complete ? null : <span className="pill warn">incomplete</span>}
      </label>
      <div className={multiline ? "bilingual long-text" : "bilingual"}>
        {languages.map((lang) => {
          const field = {
            id: `${id}-${lang}`,
            "aria-label": `${label} · ${languageName(lang)}`,
            lang,
            dir: isRtl(lang) ? "rtl" : "ltr",
            value: value?.[lang] ?? "",
            placeholder,
          };
          return (
            <div key={lang}>
              <div className="lang">{languageName(lang)}</div>
              {multiline ? (
                <textarea {...field} onChange={(e) => onChange(lang, e.target.value)} />
              ) : (
                <input type="text" {...field} onChange={(e) => onChange(lang, e.target.value)} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
