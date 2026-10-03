export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-32 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">Muninn RAG</h1>
      <p className="max-w-md text-lg text-zinc-600 dark:text-zinc-400">
        Ask questions about SEC 10-K filings and see why each answer is right or
        wrong. Coming soon.
      </p>
    </main>
  );
}
