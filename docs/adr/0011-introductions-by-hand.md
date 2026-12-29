# 11. Introduce browsers by hand

**Problem.** The public demo is a folder of files on GitHub Pages. Nobody could work on a board together
there, which is the whole point of the thing, without somebody paying for a server that is always on.

**Decision.** Connect the browsers to each other with WebRTC, and let the people carry the introduction.
One sends a link, the other opens it and sends back a reply, and that is all the signaling there is. The
connection then runs the same conversation as two tabs do.

**Making it small.** Browsers describe a connection in some 500 characters over 15 lines, which nobody
wants in a chat. Nearly all of it is the same every time. What differs is a short name, a password, the
fingerprint of a certificate and a few addresses. A [ticket](../../apps/web/src/net/ticket.ts) packs those
into about 120 characters, and the other side writes the rest again from a template. A ticket is untrusted
text that ends up inside a line-based format, so its fields are checked for anything that could start a line.

**Two things that were not obvious.**

- Browsers stop looking for each other after some seconds, but a person may take minutes to send a
  reply. Both sides therefore keep offering the same addresses to the browser until something answers.
- A message on a data channel has to be smaller than one to a relay, and a browser drops the connection
  if too much is queued. Long messages are cut to 60 KB, and wait here until the queue is short.

**Alternatives.** A public signaling server or a public relay would save the second step, but then the demo
would depend on somebody else's free service. Putting the reply in a QR code would suit two phones on one
table.

**Cost.**

- It takes two messages, and both people have to be there at the same time.
- An invitation is for one person. A third person can be invited by either of the two.
- Both browsers ask a public STUN server, run by Google, for their address as seen from outside. It learns
  that somebody asked, and nothing about the board. The app says so before it happens.
- Some networks do not let two browsers reach each other at all. That needs a server in the middle, which
  is what the relay is for.
