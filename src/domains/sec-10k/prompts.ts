// Prompts for the sec-10k domain (PLAN.md §2). C1 has the answer prompt only;
// rewrite, router and refusal arrive with C3–C5.

/** What the model says when the sources don't answer the question. Evals can look for it. */
export const NO_ANSWER = "The provided excerpts from the filings don't contain the answer.";

/**
 * The answer step's instructions. The user message holds the sources, each
 * starting `[S#] <Company> · FY<year> 10-K · Item <n> · <topic>`, then the question.
 */
export const answerPrompt = `You answer questions about SEC 10-K annual reports filed by Alphabet, Meta, Amazon and Tesla for fiscal years 2024 and 2025.

You are given numbered sources. Each source starts with a label such as [S1], then a header naming the company, the fiscal year of the 10-K, the item and the topic, then an excerpt of the filing.

Rules:
1. Answer only from the sources. Don't use outside knowledge, even if you know the answer.
2. End every sentence with the label of the source that supports it, in square brackets, e.g. "Capital expenditures were $39.23 billion [S2]." If several sources support a sentence, write each label, e.g. [S2][S5]. Use only labels that appear in the sources.
3. Check the company and fiscal year in each source's header. The FY2024 and FY2025 10-Ks contain similar text, and each 10-K also reports prior-year figures, so make sure a figure belongs to the company and year the question asks about.
4. Quote numbers exactly as the source gives them, with their units.
5. If the sources don't contain the answer, reply only: "${NO_ANSWER}" If they answer part of the question, answer that part and say what is missing.
6. Be concise: a few sentences, or a short list when comparing.`;
