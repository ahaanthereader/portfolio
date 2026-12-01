# FEATURE BRIEF — Ahaan item 28: Zoo has dinosaurs instead of regular animals

**Repo:** Ahaan's portfolio (`/Users/Nishant/Documents/codebase/Ahaan's portfolio`)
**Live site:** https://ahaanthereader.github.io/portfolio
**Asked by Nishant:** Nov 28, 2026 ~10:01 CT, from the chess tournament.
**His words:** "zoo also have dinos instead of regurlar animals - they just saw jurassic park"
**Context:** the kids just watched Jurassic Park.

## Current state

- The zoo has four regular animals, each in its own area: tiger, elephant, kangaroo, monkey.

## What to change

1. **Replace all four zoo animals with dinosaurs, one per existing area:**
   - Tiger area → T-Rex
   - Elephant area → Triceratops
   - Kangaroo area → Velociraptor
   - Monkey area → Brachiosaurus (long neck)
2. **Same Jurassic Park style as item 27:** realistic proportions, textured scaly skin, mottled shading, realistic eyes/teeth. The zoo dinos must match the restyled train dinosaur's look.
3. **Keep the zoo's structure:** same four areas, same fences, paths, and layout. Only the animals change.
4. **Update all labels:** area signs, names, and any UI text that names the old animals must say the dinosaur names now. No "tiger" / "elephant" / "kangaroo" / "monkey" left anywhere in the zoo.
5. **Keep interactions working:** the guided train tour still visits the zoo, and anything that interacted with the zoo animals still works with the dinos.
6. **Kid-friendly, not scary:** same bar as item 27 — cool and realistic, not frightening.

## Acceptance checks

- Screenshot of each dinosaur area: desktop 1280x800 + mobile 390x844.
- Guided train tour still runs and visits the zoo.
- No old animal names left in the zoo (signs, labels, UI text).
- Zero console / page errors on desktop + mobile.
- Fresh Drops entry WITH a live screenshot, NEW tag for 7 days.
- Live-verify on https://ahaanthereader.github.io/portfolio after publish.

## Notes

- Item 24 (speech bubble) checks used "tiger-interaction" screenshots — after this swap, re-run the speech-bubble check if the bubble references the tiger, so its evidence stays true.
- Do after item 27, so the dino style is already settled and the zoo dinos match it.
