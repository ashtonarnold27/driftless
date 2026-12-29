# 4. Merge text as a Fugue tree

**Problem.** Two people add to the same sentence while apart. Many text CRDTs promise only that both
copies agree, and may agree on the two sentences shuffled together letter by letter.

**Decision.** Use Fugue, from Weidner and Kleppmann's _The Art of the Fugue_ (2023), in its tree form.
Each character hangs from the left or right of one that was next to it when it was typed. The text is
the tree, read left to right. Two people typing in the same place grow separate branches, so one
sentence comes whole after the other. The paper proves that this holds going forwards and backwards.

Characters are Unicode code points, and never half of one. An emoji can therefore not be split by a
merge.

**Alternatives.** RGA is simpler and interleaves when text is typed backwards. One register for the
whole text would throw away one person's sentence.

**Cost.** One object for each character ever typed, which is the reason for the slower column in
[the comparison](../performance.md). Runs of typing are joined together when stored or sent.
