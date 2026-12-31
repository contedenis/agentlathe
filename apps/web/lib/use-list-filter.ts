"use client";

import { useState } from "react";
import { matchesSearch } from "./search-text";

export function useListFilter<T>(items: T[], toText: (item: T) => string) {
  const [query, setQuery] = useState("");
  const filtered = query.trim()
    ? items.filter((item) => matchesSearch(toText(item), query))
    : items;
  return { query, setQuery, filtered };
}
