"use client";

// The trust counter beside the pricing offer: how many swaps really finished
// on this site in the last 7 days, read from the backend's own generations
// count (GET /api/_site/stats). It renders nothing until a real count above
// zero arrives — no placeholder, no zero shown as proof, no fabricated
// number (the owner's rule: never invent proof, user counts or results).
import { useEffect, useState } from "react";

type Props = { one: string; other: string };

export function ResultsCounter({ one, other }: Props) {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/_site/stats")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (alive && data && typeof data.results7d === "number" && data.results7d > 0) {
          setCount(data.results7d);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (count === null || count <= 0) return null;
  return (
    <p className="cs-results-count">
      {count === 1 ? one.replace("{n}", "1") : other.replace("{n}", String(count))}
    </p>
  );
}
