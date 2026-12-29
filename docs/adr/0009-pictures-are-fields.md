# 9. Pictures are fields, and are redrawn first

**Problem.** A photo is several megabytes and everything else on a board is a few bytes. It also holds
things its owner has forgotten about, such as where it was taken.

**Decision.** The bytes are one field of the shape. Moving or resizing a picture writes other fields,
so it is sent once. Before it is stored, a picture is always drawn again on a canvas, at most 1,600
pixels on a side and under 700 KB. That drops everything that is not pixels.

A long message is split into parts of 256 KB. Without that a cursor would freeze for everyone while
somebody's photo was on its way, and the relay would have to accept huge messages. While parts are
arriving, a copy does not send its regular "this is what I have", which would restart the transfer.

The type is recognised from the first bytes. SVG is refused, because it is a document that can hold
scripts and links.

**Alternatives.** Storing pictures apart, under a hash of their contents, would let copies share the
bytes. It would also need a second way of syncing and a way to know when nobody uses one.

**Cost.** Duplicating a picture stores it twice. The relay stops accepting changes to a board above
32 MB, which is about fifty large pictures.
