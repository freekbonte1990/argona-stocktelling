/**
 * Stabiele lege lijst voor `useX(...) ?? EMPTY_LIST`: een nieuwe `[]` per render
 * maakt elke `useMemo` die ervan afhangt nutteloos (de dependency verandert dan
 * telkens), een gedeelde constante niet.
 */
export const EMPTY_LIST: never[] = [];
