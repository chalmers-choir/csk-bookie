/** Split an Event body into its paragraphs. Blank lines separate paragraphs. */
export function bodyParagraphs(body: string) {
  return body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}
