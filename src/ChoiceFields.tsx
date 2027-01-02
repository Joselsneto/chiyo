import { backend } from "./backend";
import type { Chosen } from "./domain/types";

/** What can be chosen for a new session, such as its model. */
export function ChoiceFields(props: {
  chosen: Chosen;
  disabled?: boolean;
  onChange: (chosen: Chosen) => void;
}) {
  const { chosen, disabled, onChange } = props;
  const choose = (id: string, value: string) => {
    const { [id]: _, ...others } = chosen;
    onChange(value ? { ...others, [id]: value } : others);
  };
  return (
    <div className="choices">
      {backend.newSessionChoices.map(({ id, label, options }) => (
        <label key={id}>
          {label}
          <select
            value={chosen[id] ?? ""}
            disabled={disabled}
            onChange={(event) => choose(id, event.target.value)}
          >
            <option value="">Default</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}
