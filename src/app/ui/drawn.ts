/** A page reads what it shows just before it is drawn, and never takes this long for it. */
const READING = 1500;

/** From when on a page may have missed a change. Better one look too many than one too few. */
export const drawnAt = () => Date.now() - READING;
