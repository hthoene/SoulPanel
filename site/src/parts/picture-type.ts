/** What kind of picture it is, by its first bytes and whatever anybody says. Others are not shown. */
export function typeOf(bytes: Uint8Array): string | undefined {
  const starts = (...signs: readonly number[]) => signs.every((sign, i) => bytes[i] === sign);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  return starts(0xff, 0xd8, 0xff) ? 'image/jpeg' : undefined;
}
