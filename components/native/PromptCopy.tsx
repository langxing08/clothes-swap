"use client";

// One card action on the prompts page: copies the card's prompt line to the
// clipboard and says so. Falls back to a hidden textarea when the async
// clipboard API is missing (plain-http contexts), and never throws — if the
// copy is refused the button keeps its rest label and the line stays
// selectable by hand.
import { useRef, useState } from "react";

export function PromptCopy({ text, label, copied }: { text: string; label: string; copied: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } catch {
        // Copy refused: the visitor can still select the line by hand.
      }
      area.remove();
    }
    setDone(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), 1600);
  };

  return (
    <button type="button" className="cs-copy-btn" onClick={() => { void copy(); }}>
      {done ? copied : label}
    </button>
  );
}
