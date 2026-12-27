export function Examples({ questions, onPick }: { questions: string[]; onPick: (question: string) => void }) {
  return (
    <ul className="flex flex-col gap-2">
      {questions.map((question) => (
        <li key={question}>
          <button
            type="button"
            onClick={() => onPick(question)}
            className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-left text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            {question}
          </button>
        </li>
      ))}
    </ul>
  );
}
