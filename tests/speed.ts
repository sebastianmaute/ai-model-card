/**
 * A limit in milliseconds for tests of speed. Computers that GitHub lends are slower and vary, so they get three times as long.
 * What these tests look for takes far longer than that.
 */
export const withinLimit = (milliseconds: number): number => milliseconds * (process.env.CI ? 3 : 1);
