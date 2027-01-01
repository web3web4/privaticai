import {
  FIELDS,
  LABELS,
  choiceLabel,
  choicesFor,
  type Answers,
  type Field,
} from '../lib/domain';
import { THIS_COMPUTER } from '../lib/market';

/** What the agent understood, with the customer's words as evidence. */
export function Facts({
  answers,
  onChange,
  disabled,
}: Readonly<{
  answers: Answers;
  onChange?: (field: Field, value: string) => void;
  disabled?: boolean;
}>) {
  const purchase = answers.purchase?.value;
  const buying = purchase !== undefined && purchase !== THIS_COMPUTER;

  return (
    <dl>
      {FIELDS.filter((field) => field !== 'market' || buying).map((field) => {
        const answer = answers[field];
        return (
          <div
            className="fact"
            key={field}
          >
            <dt>{LABELS[field]}</dt>
            <dd>
              {onChange && answer ? (
                <select
                  aria-label={LABELS[field]}
                  value={answer.value}
                  disabled={disabled}
                  onChange={(event) => onChange(field, event.target.value)}
                >
                  {choicesFor(field, answers).map(([value, label]) => (
                    <option
                      key={value}
                      value={value}
                    >
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                choiceLabel(field, answer?.value)
              )}
              {answer && (
                <small className="muted">
                  {answer.source === 'model'
                    ? `The local model read this from: “${answer.quote}”`
                    : 'Chosen with a button'}
                </small>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
