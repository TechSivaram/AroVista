import React from "react";

const CODE39: Record<string, string> = {
  "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn",
  "4": "nnnwwnnnw", "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw",
  "8": "wnnwnnwnn", "9": "nnwwnnwnn", A: "wnnnnwnnw", B: "nnwnnwnnw",
  C: "wnwnnwnnn", D: "nnnnwwnnw", E: "wnnnwwnnn", F: "nnwnwwnnn",
  G: "nnnnnwwnw", H: "wnnnnwwnn", I: "nnwnnwwnn", J: "nnnnwwwnn",
  K: "wnnnnnnww", L: "nnwnnnnww", M: "wnwnnnnwn", N: "nnnnwnnww",
  O: "wnnnwnnwn", P: "nnwnwnnwn", Q: "nnnnnnwww", R: "wnnnnnwwn",
  S: "nnwnnnwwn", T: "nnnnwnwwn", U: "wwnnnnnnw", V: "nwwnnnnnw",
  W: "wwwnnnnnn", X: "nwnnwnnnw", Y: "wwnnwnnnn", Z: "nwnnwwnnn",
  "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "$": "nwnwnwnnn",
  "/": "nwnwnnnwn", "+": "nwnnnwnwn", "%": "nnnwnwnwn", "*": "nwnnwnwnn",
};

/** A real Code 39 barcode. Unsupported identifier characters are omitted rather than mis-encoded. */
export default function Code39Barcode({ value, label }: { value: string; label: string }) {
  const encoded = value.toUpperCase();
  if (!encoded || [...encoded].some((character) => !CODE39[character])) return null;
  const sequence = `*${encoded}*`;
  const unit = 2;
  const quiet = 10;
  const gap = 1;
  const totalUnits = [...sequence].reduce((sum, character) => sum + [...CODE39[character]].reduce((width, item) => width + (item === "w" ? 3 : 1), 0) + gap, 0) - gap;
  const width = (totalUnits + quiet * 2) * unit;
  let cursor = quiet * unit;
  const bars: React.ReactNode[] = [];
  [...sequence].forEach((character, characterIndex) => {
    [...CODE39[character]].forEach((size, index) => {
      const barWidth = (size === "w" ? 3 : 1) * unit;
      if (index % 2 === 0) bars.push(<rect key={`${characterIndex}-${index}`} x={cursor} y="0" width={barWidth} height="42" fill="#111" />);
      cursor += barWidth;
    });
    if (characterIndex < sequence.length - 1) cursor += gap * unit;
  });
  return <div className="report-barcode"><span>{label}</span><svg role="img" aria-label={`${label}: ${value}`} viewBox={`0 0 ${width} 42`} preserveAspectRatio="none">{bars}</svg><strong>{value}</strong></div>;
}
