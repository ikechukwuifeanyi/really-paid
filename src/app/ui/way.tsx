/** How far something has come: one ruled line, in as many parts as there are steps. */
export const Way = ({
  label,
  steps,
}: {
  label: string;
  /** What it is called, whether it is true, and what to call it while it is the next to do. */
  steps: [name: string, done: boolean, next?: string][];
}) => {
  const now = steps.findIndex(([, done]) => !done);
  return (
    <ol className="way" aria-label={label}>
      {steps.map(([name, done, next], i) => (
        <li
          key={name}
          className={done ? "done" : undefined}
          aria-current={i === now ? "step" : undefined}
        >
          {i === now ? (next ?? name) : name}
          <span className="unseen">{done ? ": done" : ": not yet"}</span>
        </li>
      ))}
    </ol>
  );
};
