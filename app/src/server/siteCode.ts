// A site's code: 4 letters or digits that name it in web addresses and storage. People name their
// sites; the portal makes up the code.

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I

/**
 * A code for a site called `name` that isn't in `taken` (uppercase). It starts from the name
 * ("WIPP Site" is WIPP) and swaps its last characters until one is free.
 */
export function siteCodeFor(
  name: string,
  taken: ReadonlySet<string>,
  random: () => number = Math.random,
): string {
  const plain = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
  const any = () => CHARS[Math.floor(random() * CHARS.length)];
  if (plain.length >= 4 && !taken.has(plain.slice(0, 4))) return plain.slice(0, 4);
  // "Plant 6" when PLAN is gone: PLA6 keeps the number people know it by.
  const digit = /\d(?=\D*$)/.exec(name)?.[0];
  if (digit && plain.length >= 4 && !taken.has(plain.slice(0, 3) + digit))
    return plain.slice(0, 3) + digit;
  for (const keep of [3, 2, 1, 0])
    for (let i = 0; i < 200; i++) {
      let code = plain.slice(0, keep);
      while (code.length < 4) code += any();
      if (!taken.has(code)) return code;
    }
  throw new Error("Couldn't make up a code for this site. Try again.");
}
