# 10. The relay cannot read

**Problem.** [Decision 8](0008-the-relay-can-read.md) let whoever runs the relay read every board. It
gave a reason: a relay that cannot read cannot combine changes, so it would have to keep all of them
forever and send all of them to every newcomer.

**What was wrong with that reason.** Combining does need the content, but knowing _what can be thrown
away_ does not. Every delta already says which version it builds on and which version it reaches, as
plain counters. If one delta builds on nothing and reaches at least as far as another, the other has
nothing left to add. That is a comparison of numbers.

**Decision.** People encrypt each delta before it leaves the browser and leave only those two version
vectors outside. The relay keeps a list of sealed writes.

- Somebody who arrives says what they have, and gets every write that goes further.
- A write that builds on something the relay does not have is refused, so the list never has a hole.
- When the list has grown as long as its last summary, the relay asks whoever just wrote for a
  _summary_: the whole board as one write that builds on nothing. It takes the place of everything it
  covers. A write that crossed it on the way is not covered, and stays.

A board therefore costs at most about twice its own size to keep and to open, and the relay spends
less time than when it merged: it no longer parses anything.

**The key.** The link to a board holds 128 random bits after the `#`, a part of the address that
browsers never send. HKDF makes two things from them: a name for the relay, and a key that stays in the
browser. Neither leads back to the link or to the other. Links look the same as before.

**The cipher.** XChaCha20-Poly1305 from [noble](https://github.com/paulmillr/noble-ciphers), which has
been audited. Writing a CRDT from scratch is a way to learn something. Writing a cipher from scratch is a
way to get hurt. The browser's own AES-GCM was the other candidate, but it only exists on HTTPS pages,
which would rule out a relay on a home network. Its nonces are also short enough that many copies
choosing at random could one day choose the same one. These are 24 bytes.

The version vectors are bound to the box they describe, so a relay that changes one makes a box that
does not open, not a copy that believes it has something it does not.

**Cost.**

- The relay still learns when people are there, how many, how much they write and from which addresses.
- It can withhold writes or throw them away. It cannot forge or change them.
- A board file holds the id of its board, so that it can merge when it is opened. Sending somebody the
  file therefore gives them the link as well.
- It cannot check what it is sent. Somebody with the link can fill the board with nonsense, which they
  could also do by drawing.
- If the relay also serves the page, whoever runs it could serve a page that leaks the key. Encryption
  in a web page protects from a relay that is curious, stolen or subpoenaed. It protects from one that
  is actively hostile only if the page comes from somewhere else.
