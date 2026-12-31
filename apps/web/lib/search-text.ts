export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function matchesSearch(text: string, query: string): boolean {
  return foldText(text).includes(foldText(query.trim()));
}
