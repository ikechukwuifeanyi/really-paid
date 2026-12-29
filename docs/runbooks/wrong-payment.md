# A payment is wrong

1. Open the payment and read its evidence. Don't delete anything.
2. **Counted twice:** undo the wrong join, and join the evidence to the right payment.
3. **Two payments shown as one:** undo one piece of evidence. It becomes its own payment.
4. **Matched to the wrong order:** open the order or the payment, press "Undo this match", and match it again.
5. **The amount differs from the source:** compare it with the original message. If we read it wrong, it is a bug in that connection. Report it.
6. Look for others with the same cause before closing.
7. Counting money twice is always a serious bug: add the case to the "same money, many sources" test first, then fix it.
