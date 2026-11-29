// Run: bun src/composer/session.fuzz.ts [seed]
// Random speech, revisions, clicks, deletions and typing; after every step the
// live pieces must rebuild the recognized text exactly (no lost or doubled words).
import {
  beginSegment,
  draftOf,
  initialState,
  moveSpeech,
  onLiveText,
  onUserInput,
  type ComposerState,
} from "./session";
let seed = Number(process.argv[2] ?? 1);
const rnd = () =>
  (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
const WORDS = [
  "eu",
  "abri",
  "a",
  "porta",
  "pela",
  "manhã",
  "fechei",
  "depois",
  "saí",
  "casa",
];
function check(s: ComposerState, log: string[]) {
  const ps = s.parts;
  for (let i = 1; i < ps.length; i++)
    if (ps[i].pos < ps[i - 1].pos + ps[i - 1].len)
      throw new Error("overlap\n" + log.join("\n"));
  for (const p of ps)
    if (p.pos + p.len > s.doc.base.length)
      throw new Error("out of base\n" + log.join("\n"));
  const ws = (t: string) => t.replace(/\s+/g, "");
  const joined = [...ps]
    .sort((x, y) => x.from - y.from || x.seq - y.seq)
    .map((p) => s.doc.base.slice(p.pos, p.pos + p.len))
    .join("");
  if (ws(joined) !== ws(s.liveText))
    throw new Error(
      `parts ${JSON.stringify(joined)} != live ${JSON.stringify(s.liveText)}\n` +
        log.join("\n"),
    );
}
for (let run = 0; run < 1500; run++) {
  let s = beginSegment(initialState(), 1);
  let spoken: string[] = [];
  const log: string[] = [];
  try {
    for (let step = 0; step < 25; step++) {
      const r = rnd();
      const d = draftOf(s);
      if (r < 0.45) {
        if (rnd() < 0.6 || !spoken.length) spoken.push(pick(WORDS));
        else spoken[Math.floor(rnd() * spoken.length)] = pick(WORDS); // revision
        let t = spoken.join(" ");
        if (rnd() < 0.4) t += pick([".", ",", ""]);
        if (rnd() < 0.3) t = t[0].toUpperCase() + t.slice(1);
        s = onLiveText(s, 1, t);
        log.push(`live ${JSON.stringify(t)} -> ${JSON.stringify(draftOf(s))}`);
      } else if (r < 0.65) {
        const c = Math.floor(rnd() * (d.length + 1));
        s = moveSpeech(s, c);
        log.push(
          `click ${c} -> parts ${JSON.stringify(s.parts.map((p) => [p.from, p.pos, p.len]))}`,
        );
      } else if (r < 0.85 && d.length) {
        const a = Math.floor(rnd() * d.length),
          b = Math.min(d.length, a + 1 + Math.floor(rnd() * 5));
        const nd = d.slice(0, a) + d.slice(b);
        s = onUserInput(s, nd, a, step * 2000);
        s = moveSpeech(s, a, true);
        log.push(`delete ${a},${b} -> ${JSON.stringify(draftOf(s))}`);
      } else {
        const c = Math.floor(rnd() * (d.length + 1));
        const ins = pick(["\n", "x", " ok"]);
        s = onUserInput(
          s,
          d.slice(0, c) + ins + d.slice(c),
          c + ins.length,
          step * 2000,
        );
        s = moveSpeech(s, c + ins.length, true);
        log.push(
          `type ${JSON.stringify(ins)}@${c} -> ${JSON.stringify(draftOf(s))}`,
        );
      }
      check(s, log);
    }
  } catch (e) {
    console.log(
      `run ${run}:`,
      (e as Error).message.split("\n").slice(-8).join("\n"),
    );
    process.exit(1);
  }
}
console.log("composer fuzz: 1500 sessions ok");
