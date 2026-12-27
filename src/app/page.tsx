import { Chat } from "@/components/chat/chat";
import { getDomain } from "@/domains/registry";

export default function Home() {
  const { examples } = getDomain("sec-10k");
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pt-10">
      <h1 className="text-3xl font-semibold tracking-tight">Muninn RAG</h1>
      <p className="mt-2 text-zinc-600 dark:text-zinc-400">
        Ask about the FY2024 and FY2025 10-K filings of Alphabet, Meta, Amazon and Tesla. Each question is answered on
        its own, so name the company and year.
      </p>
      <Chat examples={examples} />
    </main>
  );
}
