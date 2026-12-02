const cp437High =
  "ÇüéâäàåçêëèïîìÄÅ" +
  "ÉæÆôöòûùÿÖÜ¢£¥₧ƒ" +
  "áíóúñÑªº¿⌐¬½¼¡«»" +
  "░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧" +
  "╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀" +
  "αßΓπΣσµτΦΘΩδ∞φε∩" +
  "≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
const cp437Bytes = new Map(Array.from(cp437High, (char, index) => [char, 0x80 + index]));
// Observed ZIP filenames use Greek mu in place of the CP437 micro sign.
cp437Bytes.set("μ", 0xe6);

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function repairMojibakeFilename(name: string): string {
  if (!/[^\x00-\x7f]/.test(name)) return name;
  return decodeFilename(name, (char) => cp437Bytes.get(char))
    ?? decodeFilename(name, (char) => {
      const code = char.charCodeAt(0);
      return code <= 0xff ? code : undefined;
    })
    ?? name;
}

function decodeFilename(name: string, highByte: (char: string) => number | undefined): string | undefined {
  const bytes = new Uint8Array(name.length);
  for (let index = 0; index < name.length; index++) {
    const code = name.charCodeAt(index);
    const byte = code < 0x80 ? code : highByte(name[index]);
    if (byte === undefined) return undefined;
    bytes[index] = byte;
  }
  try {
    const decoded = strictUtf8.decode(bytes);
    if (!/\p{Cc}/u.test(decoded) && /[\p{Script=Han}、。〈〉《》「」『』【】〔〕，．：；！？]/u.test(decoded)) {
      return decoded;
    }
  } catch {
    // Invalid UTF-8 cannot be a recoverable filename.
  }
  return undefined;
}
