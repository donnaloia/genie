/** Chat fallback for providers without structured questions. Only a final, explicit
 * decision block counts; ordinary questions and numbered implementation plans do not. */
export function questionnaireChoices(text: string): string[] {
  const marker = "**Decision needed:**";
  const tail = text.slice(-2048).trimEnd();
  const start = tail.lastIndexOf(marker);
  if (start < 0 || (start > 0 && tail[start - 1] !== "\n")) return [];
  const [question, ...lines] = tail.slice(start + marker.length).split(/\r?\n/);
  const choices = lines.map((line) => line.trim()).filter(Boolean);
  if (!question?.trim() || choices.length < 2 || choices.length > 6) return [];
  if (
    choices.some((choice, index) => !choice.startsWith(`${index + 1}. `) || choice.length > 130)
  ) {
    return [];
  }
  return choices;
}
